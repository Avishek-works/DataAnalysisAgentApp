import "server-only";
import crypto from "node:crypto";
import path from "node:path";
import { and, desc, eq, lt, sql, isNull } from "drizzle-orm";
import { REPORT_TYPES, type Dataset, type ReportType } from "@/lib/shared/constants";
import { FIELDS, type Mapping } from "@/lib/domain/fields";
import { detectReportType, proposeMapping, type FieldMatch } from "@/lib/domain/mapping";
import { HttpError } from "../api";
import { getDb, schema } from "../db";
import { recompute } from "../engine/recompute";
import { withLock } from "../lock";
import { getSettings } from "../settings";
import { deleteUpload, MAX_UPLOAD_BYTES, readUpload, sniffFileType, storeUpload, ALLOWED_EXTENSIONS } from "../storage";
import { writeImport, previewImport, type PreviewResult } from "./importer";
import { parseWorkbook, toTable, type RawSheet, type SheetTable } from "./parse";

export interface SheetInfo {
  name: string;
  headerRow: number;
  columns: string[];
  rowCount: number;
}

export interface UploadAnalysis {
  importId: string;
  fileName: string;
  sheets: SheetInfo[];
  sheet: string;
  reportType: ReportType;
  typeConfident: boolean;
  typeScores: Record<ReportType, number>;
  mapping: Mapping;
  matches: FieldMatch[];
  duplicateOf: { id: string; fileName: string; createdAt: Date } | null;
  preview: PreviewResult;
}

// Small in-process cache so re-mapping does not re-parse large workbooks.
const g = globalThis as typeof globalThis & { __iaParseCache?: Map<string, { at: number; sheets: RawSheet[] }> };
const cache = (g.__iaParseCache ??= new Map());

async function loadSheets(importId: string, storedPath: string, fileName: string): Promise<RawSheet[]> {
  const hit = cache.get(importId);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.sheets;
  const buf = await readUpload(storedPath);
  const kind = sniffFileType(buf, path.extname(fileName).toLowerCase());
  if (!kind) throw new HttpError(422, "File content does not match its extension.");
  const sheets = await parseWorkbook(buf, kind);
  cache.set(importId, { at: Date.now(), sheets });
  for (const [k, v] of cache) if (Date.now() - v.at > 15 * 60_000) cache.delete(k);
  while (cache.size > 6) cache.delete(cache.keys().next().value as string);
  return sheets;
}

function sheetInfo(t: SheetTable): SheetInfo {
  return { name: t.name, headerRow: t.headerRow, columns: t.columns, rowCount: t.records.length };
}

export async function analyzeUpload(
  dataset: Dataset,
  userId: string,
  fileName: string,
  data: Buffer,
): Promise<UploadAnalysis> {
  const safeName = path.basename(fileName).replace(/[^\w.\- ()]+/g, "_").slice(0, 160) || "upload";
  const ext = path.extname(safeName).toLowerCase();
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) throw new HttpError(415, "Only .xlsx, .xls and .csv files are accepted.");
  if (data.length === 0) throw new HttpError(422, "The file is empty.");
  if (data.length > MAX_UPLOAD_BYTES) throw new HttpError(413, `File is larger than ${Math.round(MAX_UPLOAD_BYTES / 1048576)} MB.`);
  const kind = sniffFileType(data, ext);
  if (!kind) throw new HttpError(415, "File content does not look like a spreadsheet or CSV file.");

  const sheets = await parseWorkbook(data, kind);
  const tables = sheets.map((s) => toTable(s));
  const db = await getDb();
  const hash = crypto.createHash("sha256").update(data).digest("hex");
  const [dup] = await db
    .select({ id: schema.imports.id, fileName: schema.imports.fileName, createdAt: schema.imports.createdAt })
    .from(schema.imports)
    .where(and(eq(schema.imports.dataset, dataset), eq(schema.imports.fileHash, hash), eq(schema.imports.status, "completed")))
    .orderBy(desc(schema.imports.createdAt))
    .limit(1);

  // Pick the sheet that looks most like a report.
  let best = tables[0];
  let bestDet = detectReportType(best.columns, safeName);
  for (const t of tables.slice(1)) {
    const det = detectReportType(t.columns, safeName);
    if (Math.max(...Object.values(det.scores)) > Math.max(...Object.values(bestDet.scores)) && t.records.length) {
      best = t;
      bestDet = det;
    }
  }
  const proposal = proposeMapping(bestDet.type, best.columns);

  const [rec] = await db
    .insert(schema.imports)
    .values({
      dataset,
      fileName: safeName,
      fileHash: hash,
      fileSize: data.length,
      reportType: bestDet.type,
      sheetName: best.name,
      headerRow: best.headerRow,
      sheets: tables.map(sheetInfo),
      mapping: proposal.mapping,
      status: "uploaded",
      uploadedBy: userId,
    })
    .returning({ id: schema.imports.id });
  const stored = await storeUpload(rec.id, ext, data);
  await db.update(schema.imports).set({ storedPath: stored }).where(eq(schema.imports.id, rec.id));
  cache.set(rec.id, { at: Date.now(), sheets });

  const settings = await getSettings();
  const preview = await previewImport(dataset, bestDet.type, best, proposal.mapping, settings.dateOrder);
  return {
    importId: rec.id,
    fileName: safeName,
    sheets: tables.map(sheetInfo),
    sheet: best.name,
    reportType: bestDet.type,
    typeConfident: bestDet.confident,
    typeScores: bestDet.scores,
    mapping: proposal.mapping,
    matches: proposal.matches,
    duplicateOf: dup ?? null,
    preview,
  };
}

async function getPendingImport(dataset: Dataset, importId: string) {
  const db = await getDb();
  const [rec] = await db
    .select()
    .from(schema.imports)
    .where(and(eq(schema.imports.id, importId), eq(schema.imports.dataset, dataset)))
    .limit(1);
  if (!rec) throw new HttpError(404, "Import not found.");
  if (!rec.storedPath) throw new HttpError(410, "The uploaded file is no longer available. Please upload it again.");
  return rec;
}

function sanitizeMapping(type: ReportType, columns: string[], mapping: Mapping): Mapping {
  const out: Mapping = {};
  for (const f of FIELDS[type]) {
    const col = mapping[f.key];
    out[f.key] = col && columns.includes(col) ? col : null;
  }
  return out;
}

export interface MappingInput {
  sheet: string;
  headerRow?: number;
  reportType: ReportType;
  mapping: Mapping;
}

async function resolveTable(dataset: Dataset, importId: string, input: MappingInput) {
  if (!(REPORT_TYPES as readonly string[]).includes(input.reportType)) throw new HttpError(400, "Unknown report type.");
  const rec = await getPendingImport(dataset, importId);
  const sheets = await loadSheets(rec.id, rec.storedPath!, rec.fileName);
  const raw = sheets.find((s) => s.name === input.sheet) ?? sheets[0];
  const table = toTable(raw, input.headerRow);
  const mapping = sanitizeMapping(input.reportType, table.columns, input.mapping);
  return { rec, table, mapping };
}

/** Re-propose a mapping when the user switches sheet / header row / report type. */
export async function remap(dataset: Dataset, importId: string, input: Omit<MappingInput, "mapping">) {
  const rec = await getPendingImport(dataset, importId);
  const sheets = await loadSheets(rec.id, rec.storedPath!, rec.fileName);
  const raw = sheets.find((s) => s.name === input.sheet) ?? sheets[0];
  const table = toTable(raw, input.headerRow);
  const proposal = proposeMapping(input.reportType, table.columns);
  const settings = await getSettings();
  return {
    sheet: sheetInfo(table),
    mapping: proposal.mapping,
    matches: proposal.matches,
    preview: await previewImport(dataset, input.reportType, table, proposal.mapping, settings.dateOrder),
  };
}

export async function preview(dataset: Dataset, importId: string, input: MappingInput) {
  const { table, mapping } = await resolveTable(dataset, importId, input);
  const settings = await getSettings();
  return previewImport(dataset, input.reportType, table, mapping, settings.dateOrder);
}

/** Validate the mapping, mark the import as processing and run it in the background. */
export async function commit(dataset: Dataset, importId: string, input: MappingInput): Promise<void> {
  const { rec, table, mapping } = await resolveTable(dataset, importId, input);
  if (rec.status !== "uploaded" && rec.status !== "failed") throw new HttpError(409, "This file has already been imported.");
  for (const f of FIELDS[input.reportType]) {
    if (f.required && !mapping[f.key]) throw new HttpError(400, `Map a column to "${f.label}" before importing.`);
  }
  const db = await getDb();
  await db
    .update(schema.imports)
    .set({
      status: "processing",
      reportType: input.reportType,
      sheetName: table.name,
      headerRow: table.headerRow,
      mapping,
      startedAt: new Date(),
      error: null,
    })
    .where(eq(schema.imports.id, rec.id));

  // Background processing: the request returns immediately and the UI polls.
  void processImport(dataset, rec.id, rec.fileName, input.reportType, table, mapping);
}

async function processImport(
  dataset: Dataset,
  importId: string,
  fileName: string,
  type: ReportType,
  table: SheetTable,
  mapping: Mapping,
) {
  const db = await getDb();
  try {
    const settings = await getSettings();
    await withLock(`dataset:${dataset}`, async () => {
      const summary = await writeImport(dataset, importId, fileName, type, table, mapping, settings.dateOrder);
      await recompute(dataset);
      await db
        .update(schema.imports)
        .set({
          status: "completed",
          completedAt: new Date(),
          totalRows: summary.total,
          importedRows: summary.imported,
          updatedRows: summary.updated,
          duplicateRows: summary.duplicate,
          invalidRows: summary.invalid,
          reviewRows: summary.review,
          blankRows: summary.blank,
        })
        .where(eq(schema.imports.id, importId));
    });
    cache.delete(importId);
    await purgeExpired().catch(() => undefined);
  } catch (err) {
    console.error("[import] failed", importId, err);
    await db
      .update(schema.imports)
      .set({
        status: "failed",
        completedAt: new Date(),
        error: err instanceof HttpError ? err.message : "Processing failed. No records from this file were saved.",
      })
      .where(eq(schema.imports.id, importId));
  }
}

/** Remove an import and the records it created, then recompute. */
export async function deleteImport(dataset: Dataset, importId: string): Promise<{ removed: Record<string, number> }> {
  const db = await getDb();
  const [rec] = await db
    .select()
    .from(schema.imports)
    .where(and(eq(schema.imports.id, importId), eq(schema.imports.dataset, dataset)))
    .limit(1);
  if (!rec) throw new HttpError(404, "Import not found.");
  if (rec.status === "processing") throw new HttpError(409, "Wait for the import to finish before deleting it.");

  return withLock(`dataset:${dataset}`, async () => {
    // Refuse when other imports depend on rows this import changed (cannot be reverted cleanly).
    const deps = (
      await db.execute(sql`
        SELECT
          (SELECT count(*) FROM messages WHERE delivery_import_id = ${importId}::uuid AND source_import_id IS DISTINCT FROM ${importId}::uuid)::int AS delivery_updates,
          (SELECT count(*) FROM registrations WHERE source_import_id = ${importId}::uuid AND last_seen_import_id IS DISTINCT FROM ${importId}::uuid)::int AS later_reports,
          (SELECT count(*) FROM registrations WHERE last_seen_import_id = ${importId}::uuid AND source_import_id IS DISTINCT FROM ${importId}::uuid)::int AS updated_regs`)
    ).rows[0] as Record<string, unknown>;
    if (Number(deps.delivery_updates) || Number(deps.later_reports) || Number(deps.updated_regs)) {
      throw new HttpError(
        409,
        "This import updated records that belong to other imports (delivery statuses or cumulative broker rows), so deleting it cannot be reverted cleanly. Delete the later imports first, or contact an administrator.",
      );
    }
    const removed = await db.transaction(async (tx) => {
      const m = await tx.delete(schema.messages).where(eq(schema.messages.sourceImportId, importId)).returning({ id: schema.messages.id });
      await tx.delete(schema.engagementEvents).where(eq(schema.engagementEvents.sourceImportId, importId));
      const r = await tx
        .delete(schema.registrations)
        .where(eq(schema.registrations.sourceImportId, importId))
        .returning({ id: schema.registrations.id });
      // contacts left without any record (and never touched by the team)
      const c = await tx.execute(sql`
        DELETE FROM contacts c WHERE c.dataset = ${dataset}
          AND c.verified_converted = false
          AND c.opted_out = false
          AND c.assigned_to IS NULL
          AND c.next_follow_up_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM registrations r WHERE r.manual_contact_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.contact_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM call_logs l WHERE l.contact_id = c.id)
          AND NOT EXISTS (SELECT 1 FROM contact_notes n WHERE n.contact_id = c.id)
        RETURNING c.id`);
      await tx.execute(sql`
        DELETE FROM campaigns k WHERE k.dataset = ${dataset} AND k.source_import_id = ${importId}
          AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.campaign_id = k.id)`);
      await tx.delete(schema.importRows).where(eq(schema.importRows.importId, importId));
      await tx
        .update(schema.imports)
        .set({ status: "deleted", storedPath: null, filePurgedAt: new Date() })
        .where(eq(schema.imports.id, importId));
      return { messages: m.length, registrations: r.length, contacts: (c.rows ?? []).length };
    });
    await deleteUpload(rec.storedPath);
    cache.delete(importId);
    await recompute(dataset);
    return { removed };
  });
}

/** Retention: delete stored source files and raw row snapshots past their retention period. */
export async function purgeExpired(): Promise<{ files: number; rows: number }> {
  const db = await getDb();
  const s = await getSettings();
  const fileCutoff = new Date(Date.now() - s.uploadRetentionDays * 86400000);
  const old = await db
    .select({ id: schema.imports.id, storedPath: schema.imports.storedPath })
    .from(schema.imports)
    .where(and(lt(schema.imports.createdAt, fileCutoff), isNull(schema.imports.filePurgedAt)));
  for (const o of old) {
    if (o.storedPath) await deleteUpload(o.storedPath);
    await db.update(schema.imports).set({ storedPath: null, filePurgedAt: new Date() }).where(eq(schema.imports.id, o.id));
  }
  const rowCutoff = new Date(Date.now() - s.rawRowRetentionDays * 86400000);
  const res = await db.execute(sql`
    UPDATE import_rows r SET raw = NULL
    FROM imports i WHERE r.import_id = i.id AND i.created_at < ${rowCutoff} AND r.raw IS NOT NULL
    RETURNING r.id`);
  return { files: old.length, rows: (res.rows ?? []).length };
}
