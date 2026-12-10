import "server-only";
import crypto from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { generateDemoData, type DemoTable } from "@/lib/demo/generate";
import { DAY_MS } from "@/lib/domain/dates";
import { proposeMapping } from "@/lib/domain/mapping";
import { normalizePhone } from "@/lib/domain/phone";
import type { ReportType } from "@/lib/shared/constants";
import { getDb, schema } from "./db";
import { recompute } from "./engine/recompute";
import { writeImport } from "./ingest/importer";
import type { SheetTable } from "./ingest/parse";
import { withLock } from "./lock";

const DEMO = "demo" as const;

export async function clearDemo(): Promise<void> {
  const db = await getDb();
  await db.transaction(async (tx) => {
    // children first; import_rows cascade from imports
    for (const t of ["review_items", "call_logs", "contact_notes", "engagement_events", "messages", "registrations", "contacts", "campaigns", "reports", "imports"]) {
      await tx.execute(sql`DELETE FROM ${sql.raw(t)} WHERE dataset = ${DEMO}`);
    }
  });
}

function toSheet(t: DemoTable): SheetTable {
  return {
    name: "Sheet1",
    headerRow: 0,
    columns: t.columns,
    records: t.rows.map((values, i) => ({ rowNumber: i + 2, values })),
    blankRows: 0,
  };
}

async function importTable(t: DemoTable, type: ReportType, userId: string, completedAt: Date) {
  const db = await getDb();
  const sheet = toSheet(t);
  const reportType = type;
  const mapping = proposeMapping(reportType, sheet.columns).mapping;
  const [rec] = await db
    .insert(schema.imports)
    .values({
      dataset: DEMO,
      fileName: t.fileName,
      fileHash: crypto.createHash("sha256").update(t.fileName).digest("hex"),
      fileSize: 0,
      reportType,
      sheetName: sheet.name,
      headerRow: 0,
      sheets: [{ name: sheet.name, headerRow: 0, columns: sheet.columns, rowCount: sheet.records.length }],
      mapping,
      status: "processing",
      uploadedBy: userId,
      startedAt: new Date(),
    })
    .returning({ id: schema.imports.id });
  const summary = await writeImport(DEMO, rec.id, t.fileName, reportType, sheet, mapping, "DMY");
  await db
    .update(schema.imports)
    .set({
      status: "completed",
      completedAt,
      createdAt: completedAt,
      totalRows: summary.total,
      importedRows: summary.imported,
      updatedRows: summary.updated,
      duplicateRows: summary.duplicate,
      invalidRows: summary.invalid,
      reviewRows: summary.review,
    })
    .where(eq(schema.imports.id, rec.id));
}

/** Rebuild the demo dataset from scratch through the real import pipeline. */
export async function seedDemo(userId: string): Promise<{ contacts: number }> {
  return withLock(`dataset:${DEMO}`, async () => {
    await clearDemo();
    const now = new Date();
    const data = generateDemoData(now);
    await importTable(data.sent, "message", userId, new Date(now.getTime() - 2 * DAY_MS));
    await importTable(data.delivery, "delivery", userId, new Date(now.getTime() - 2 * DAY_MS + 3600000));
    await importTable(data.registrations[0], "registration", userId, new Date(now.getTime() - 9 * DAY_MS));
    await importTable(data.registrations[1], "registration", userId, new Date(now.getTime() - 2 * DAY_MS));

    // campaign details the team would normally fill in
    const db = await getDb();
    const incentives: Record<string, string> = {
      "Diwali Demat Drive": "Free options-trading course",
      "Options Bootcamp Invite": "Free indicator pack",
      "New Year Investing Kickstart": "Monthly giveaway entry",
      "SIP Basics Webinar": "Free webinar seat",
      "Weekend Trading Masterclass": "Free masterclass",
    };
    for (const [name, incentive] of Object.entries(incentives)) {
      await db.execute(sql`UPDATE campaigns SET incentive = ${incentive},
        status = CASE WHEN ${name} IN ('Diwali Demat Drive') THEN 'completed' ELSE 'active' END
        WHERE dataset = ${DEMO} AND name = ${name}`);
    }

    // call history
    const phones = [...new Set(data.calls.map((c) => normalizePhone(c.phone).key!))];
    const contacts = phones.length
      ? await db.execute(
          sql`SELECT id, phone_key FROM contacts WHERE dataset = ${DEMO} AND phone_key IN (${sql.join(phones.map((p) => sql`${p}`), sql`, `)})`,
        )
      : { rows: [] };
    const idByPhone = new Map((contacts.rows as { id: string; phone_key: string }[]).map((c) => [c.phone_key, c.id]));
    for (const c of data.calls) {
      const contactId = idByPhone.get(normalizePhone(c.phone).key!);
      if (!contactId) continue;
      const calledAt = new Date(now.getTime() - c.daysAgo * DAY_MS - 3 * 3600000);
      const followUpAt = c.followUpInDays ? new Date(calledAt.getTime() + c.followUpInDays * DAY_MS) : null;
      await db.insert(schema.callLogs).values({ dataset: DEMO, contactId, userId, outcome: c.outcome, notes: c.notes, calledAt, followUpAt });
      await db
        .update(schema.contacts)
        .set({
          ...(followUpAt ? { nextFollowUpAt: followUpAt } : {}),
          ...(c.outcome === "do_not_contact" ? { optedOut: true, optedOutAt: calledAt, optOutSource: "Call outcome: do not contact" } : {}),
          assignedTo: userId,
        })
        .where(eq(schema.contacts.id, contactId));
    }
    await recompute(DEMO);
    const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM contacts WHERE dataset = ${DEMO}`)).rows as { n: number }[];
    return { contacts: Number(n) };
  });
}
