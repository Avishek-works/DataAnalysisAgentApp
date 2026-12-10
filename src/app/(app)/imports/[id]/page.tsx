import { and, asc, eq, ne, sql } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionButton } from "@/components/controls";
import { Badge, buttonClass, Card, CardHeader, DefList, LinkButton, Notice, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { FIELDS, type Mapping } from "@/lib/domain/fields";
import { can, REPORT_TYPE_LABELS, REPORT_TYPES, type ReportType } from "@/lib/shared/constants";
import { formatDateTime, formatNumber } from "@/lib/shared/format";
import { requirePageUser } from "@/lib/server/auth";
import { getDataset } from "@/lib/server/dataset";
import { getDb, schema } from "@/lib/server/db";

export const metadata = { title: "Import details" };

const STATUS: Record<string, { label: string; tone: "good" | "info" | "neutral" | "accent" | "warn" }> = {
  completed: { label: "Completed", tone: "good" },
  processing: { label: "Processing", tone: "info" },
  uploaded: { label: "Not imported", tone: "neutral" },
  failed: { label: "Failed", tone: "accent" },
  deleted: { label: "Deleted", tone: "warn" },
};

const RESULT: Record<string, { label: string; tone: "good" | "info" | "neutral" | "accent" | "warn"; help: string }> = {
  imported: { label: "Imported", tone: "good", help: "New records created" },
  updated: { label: "Updated", tone: "info", help: "Matched an existing record and updated it (e.g. a newer delivery or account status)" },
  duplicate: { label: "Duplicate", tone: "neutral", help: "Already present – nothing changed and nothing double counted" },
  invalid: { label: "Invalid", tone: "accent", help: "Not imported – required data missing or unreadable" },
  review: { label: "Needs review", tone: "warn", help: "Imported, but flagged for manual review (e.g. invalid or missing mobile number)" },
};

function fileSize(bytes: number): string {
  if (!bytes) return "—";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Mask anything that looks like a mobile number (10–13 digits); dates and short IDs are left alone. */
function maskPhones(s: string): string {
  return s.replace(/\+?\d[\d\s()-]{8,16}\d/g, (m) => {
    const digits = m.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 13 || /^\d{4}-\d{2}-\d{2}/.test(m)) return m;
    return `••••${digits.slice(-3)}`;
  });
}

function compactRaw(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") return null;
  const parts = Object.entries(raw as Record<string, unknown>)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .map(([k, v]) => `${k}: ${maskPhones(String(v))}`);
  const s = parts.join(" · ");
  return s.length > 240 ? `${s.slice(0, 239)}…` : s;
}

export default async function ImportDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const dataset = await getDataset();
  const db = await getDb();
  const [rec] = await db
    .select({ imp: schema.imports, uploader: schema.users.name })
    .from(schema.imports)
    .leftJoin(schema.users, eq(schema.users.id, schema.imports.uploadedBy))
    .where(and(eq(schema.imports.id, id), eq(schema.imports.dataset, dataset)))
    .limit(1);
  if (!rec) notFound();
  const imp = rec.imp;
  const type = (REPORT_TYPES as readonly string[]).includes(imp.reportType ?? "") ? (imp.reportType as ReportType) : null;
  const mapping = (imp.mapping ?? {}) as Mapping;
  const canImport = can(user.role, "import:write");
  const canDelete = can(user.role, "data:delete") && imp.status !== "processing" && imp.status !== "deleted";

  const [byStatus, topIssues, rows] = await Promise.all([
    db.execute(sql`SELECT status, count(*)::int AS n FROM import_rows WHERE import_id = ${id}::uuid GROUP BY status`),
    db.execute(sql`
      SELECT t.issue, count(*)::int AS n
      FROM import_rows r, jsonb_array_elements_text(r.issues) AS t(issue)
      WHERE r.import_id = ${id}::uuid
      GROUP BY t.issue ORDER BY n DESC LIMIT 10`),
    canImport
      ? db
          .select({
            rowNumber: schema.importRows.rowNumber,
            status: schema.importRows.status,
            issues: schema.importRows.issues,
            raw: schema.importRows.raw,
          })
          .from(schema.importRows)
          .where(and(eq(schema.importRows.importId, id), ne(schema.importRows.status, "imported")))
          .orderBy(asc(schema.importRows.rowNumber))
          .limit(50)
      : Promise.resolve([]),
  ]);
  const statusCounts = new Map((byStatus.rows as { status: string; n: number }[]).map((r) => [String(r.status), Number(r.n)]));
  const issues = (topIssues.rows as { issue: string; n: number }[]).map((r) => ({ issue: String(r.issue), n: Number(r.n) }));
  const notClean = imp.invalidRows + imp.reviewRows + imp.duplicateRows + imp.updatedRows;
  const st = STATUS[imp.status] ?? { label: imp.status, tone: "neutral" as const };

  return (
    <>
      {imp.status === "processing" ? <meta httpEquiv="refresh" content="4" /> : null}
      <PageHeader
        title={imp.fileName}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={st.tone}>{st.label}</Badge>
            <span>{type ? REPORT_TYPE_LABELS[type] : "Report type not set"}</span>
            {dataset === "demo" ? <Badge tone="warn">demo data</Badge> : null}
          </span>
        }
        actions={
          <>
            <LinkButton href="/imports" size="sm" variant="ghost">
              All imports
            </LinkButton>
            {canImport && imp.status === "completed" && notClean > 0 ? (
              <>
                {/* Plain anchors: file downloads must never be prefetched by next/link. */}
                <a href={`/api/imports/${id}/errors?format=xlsx`} className={buttonClass("secondary", "sm")}>
                  Download issues (Excel)
                </a>
                <a href={`/api/imports/${id}/errors?format=csv`} className={buttonClass("ghost", "sm")}>
                  CSV
                </a>
              </>
            ) : null}
            {canDelete ? (
              <ActionButton
                url={`/api/imports/${id}`}
                method="DELETE"
                variant="danger"
                size="sm"
                successMessage="Import deleted."
                confirm={
                  "Delete this import?\n\nMessages, registrations and engagement events created by this file will be removed, contacts left without any record are deleted, and segments are recalculated.\n\nDelivery-status updates this file applied to messages from other imports are NOT reverted.\n\nThe import summary stays in the history for audit."
                }
              >
                Delete import
              </ActionButton>
            ) : null}
          </>
        }
      />

      {imp.status === "processing" ? (
        <Notice className="mb-4">This import is being processed. The page refreshes automatically.</Notice>
      ) : imp.status === "uploaded" ? (
        <Notice className="mb-4">
          This file was uploaded but never imported – the mapping step was not completed, so none of its rows are in the database.
          {canImport && dataset === "live" ? (
            <>
              {" "}
              <Link href="/imports/new" className="font-medium underline">
                Upload it again
              </Link>{" "}
              to continue.
            </>
          ) : null}
        </Notice>
      ) : imp.status === "failed" ? (
        <Notice tone="accent" className="mb-4">
          <div className="font-medium">The import failed – no records from this file were saved.</div>
          {imp.error ? <div className="mt-1">{imp.error}</div> : null}
        </Notice>
      ) : imp.status === "deleted" ? (
        <Notice tone="warn" className="mb-4">
          This import was deleted. Records it created were removed; the summary below is kept for audit purposes.
        </Notice>
      ) : null}

      <section className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7" aria-label="Import results">
        <Stat label="Rows processed" value={formatNumber(imp.totalRows)} />
        <Stat label="Imported" value={formatNumber(imp.importedRows)} hint="new records" />
        <Stat label="Updated" value={formatNumber(imp.updatedRows)} hint="existing records changed" />
        <Stat label="Duplicates" value={formatNumber(imp.duplicateRows)} hint="not double counted" />
        <Stat label="Invalid" value={formatNumber(imp.invalidRows)} hint="not imported" emphasis={imp.invalidRows > 0} />
        <Stat label="Needs review" value={formatNumber(imp.reviewRows)} hint="imported, flagged" />
        <Stat label="Blank rows" value={formatNumber(imp.blankRows)} hint="skipped" />
      </section>

      <div className="mb-6 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Upload details" />
          <div className="px-5 py-4">
            <DefList
              items={[
                ["File", <span key="f" className="break-all">{imp.fileName}</span>],
                ["Report type", type ? REPORT_TYPE_LABELS[type] : "—"],
                ["Sheet", imp.sheetName ?? "—"],
                ["Header row", imp.headerRow !== null && imp.headerRow !== undefined ? `Row ${imp.headerRow + 1}` : "—"],
                ["File size", fileSize(imp.fileSize)],
                ["Uploaded by", rec.uploader ?? "—"],
                ["Uploaded", formatDateTime(imp.createdAt)],
                ["Processing started", formatDateTime(imp.startedAt)],
                ["Completed", formatDateTime(imp.completedAt)],
                [
                  "Source file",
                  imp.storedPath ? "Stored privately for audit (deleted automatically per the retention setting)" : imp.filePurgedAt ? `Deleted ${formatDateTime(imp.filePurgedAt)}` : "Not stored",
                ],
                ...(imp.error ? ([["Error", <span key="e" className="text-accent">{imp.error}</span>]] as [React.ReactNode, React.ReactNode][]) : []),
              ]}
            />
          </div>
        </Card>

        <Card>
          <CardHeader title="Column mapping used" subtitle="System field ← column in the uploaded file" />
          {type ? (
            <ul className="divide-y divide-line text-sm">
              {FIELDS[type].map((f) => (
                <li key={f.key} className="flex items-center justify-between gap-4 px-5 py-2">
                  <span className="text-muted">
                    {f.label}
                    {f.required ? <span className="ml-0.5 text-accent">*</span> : null}
                  </span>
                  {mapping[f.key] ? <span className="truncate font-medium" title={mapping[f.key] ?? ""}>{mapping[f.key]}</span> : <span className="text-xs text-subtle">not mapped</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-4 text-sm text-muted">No mapping recorded.</p>
          )}
        </Card>
      </div>

      <div className="mb-6 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Rows by result" subtitle="From the preserved row-level import log" />
          {statusCounts.size ? (
            <ul className="divide-y divide-line text-sm">
              {Object.entries(RESULT).map(([key, r]) => (
                <li key={key} className="flex items-start justify-between gap-4 px-5 py-2.5">
                  <span>
                    <Badge tone={r.tone}>{r.label}</Badge>
                    <span className="ml-2 text-xs text-muted">{r.help}</span>
                  </span>
                  <span className="tabular font-medium">{formatNumber(statusCounts.get(key) ?? 0)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-4 text-sm text-muted">
              {imp.status === "deleted" ? "The row-level log was removed when the import was deleted." : "No rows have been processed for this upload."}
            </p>
          )}
        </Card>

        <Card>
          <CardHeader title="Most common issues" />
          {issues.length ? (
            <ul className="divide-y divide-line text-sm">
              {issues.map((i) => (
                <li key={i.issue} className="flex items-start justify-between gap-4 px-5 py-2.5">
                  <span>{i.issue}</span>
                  <span className="tabular shrink-0 text-muted">{formatNumber(i.n)} rows</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 py-4 text-sm text-muted">No issues recorded.</p>
          )}
        </Card>
      </div>

      {canImport && rows.length ? (
        <Card>
          <CardHeader
            title="Rows needing attention"
            subtitle={`First ${formatNumber(rows.length)} rows that were not cleanly imported. Mobile numbers are masked here – download the issues report for full values.`}
          />
          <Table>
            <thead>
              <tr>
                <Th>Row</Th>
                <Th>Result</Th>
                <Th>Issues</Th>
                <Th>Source values</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const res = RESULT[r.status] ?? { label: r.status, tone: "neutral" as const };
                const raw = compactRaw(r.raw);
                return (
                  <tr key={r.rowNumber} className="hover:bg-[#fafafa]">
                    <Td className="tabular text-xs text-muted">{r.rowNumber}</Td>
                    <Td>
                      <Badge tone={res.tone}>{res.label}</Badge>
                    </Td>
                    <Td className="min-w-[220px] text-xs">
                      {(r.issues ?? []).length ? (r.issues ?? []).map((i, k) => <div key={k}>{i}</div>) : <span className="text-subtle">—</span>}
                    </Td>
                    <Td className="max-w-[520px] text-xs text-muted">
                      {raw ?? <span className="italic text-subtle">Source values removed by the data-retention policy</span>}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Card>
      ) : null}
    </>
  );
}
