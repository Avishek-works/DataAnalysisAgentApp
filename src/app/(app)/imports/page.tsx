import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { Badge, Card, CardHeader, EmptyState, LinkButton, Notice, PageHeader, Table, Td, Th } from "@/components/ui";
import { can, REPORT_TYPE_LABELS, type ReportType } from "@/lib/shared/constants";
import { formatDateTime, formatNumber } from "@/lib/shared/format";
import { requirePageUser } from "@/lib/server/auth";
import { getDataset } from "@/lib/server/dataset";
import { getDb, schema } from "@/lib/server/db";

export const metadata = { title: "Data imports" };

const STATUS: Record<string, { label: string; tone: "good" | "info" | "neutral" | "accent" | "warn" }> = {
  completed: { label: "Completed", tone: "good" },
  processing: { label: "Processing", tone: "info" },
  uploaded: { label: "Not imported", tone: "neutral" },
  failed: { label: "Failed", tone: "accent" },
  deleted: { label: "Deleted", tone: "warn" },
};

function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, tone: "neutral" as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

function Count({ n, tone }: { n: number; tone?: "bad" | "warn" }) {
  if (!n) return <span className="text-subtle">0</span>;
  return <span className={tone === "bad" ? "text-accent" : tone === "warn" ? "text-[#8a5200]" : undefined}>{formatNumber(n)}</span>;
}

export default async function ImportsPage() {
  const user = await requirePageUser();
  const dataset = await getDataset();
  const db = await getDb();
  const rows = await db
    .select({
      id: schema.imports.id,
      fileName: schema.imports.fileName,
      sheetName: schema.imports.sheetName,
      reportType: schema.imports.reportType,
      status: schema.imports.status,
      totalRows: schema.imports.totalRows,
      importedRows: schema.imports.importedRows,
      updatedRows: schema.imports.updatedRows,
      duplicateRows: schema.imports.duplicateRows,
      invalidRows: schema.imports.invalidRows,
      reviewRows: schema.imports.reviewRows,
      createdAt: schema.imports.createdAt,
      completedAt: schema.imports.completedAt,
      uploadedBy: schema.users.name,
    })
    .from(schema.imports)
    .leftJoin(schema.users, eq(schema.users.id, schema.imports.uploadedBy))
    .where(eq(schema.imports.dataset, dataset))
    .orderBy(desc(schema.imports.createdAt))
    .limit(200);

  const canImport = can(user.role, "import:write") && dataset === "live";

  return (
    <>
      <PageHeader
        title="Data imports"
        description="Upload WhatsApp and broker reports. Every upload is kept in this history with its row-level results for auditing."
        actions={canImport ? <LinkButton href="/imports/new" variant="primary">Import a report</LinkButton> : null}
      />

      {dataset === "demo" ? (
        <Notice tone="warn" className="mb-4">
          Importing is disabled in demo mode – the demo dataset is generated synthetically and never mixed with real records. Switch to “Live data” at the
          top of the page to import real reports.
        </Notice>
      ) : null}

      <div className="mb-6 grid gap-3 md:grid-cols-3">
        {[
          {
            title: REPORT_TYPE_LABELS.message,
            body: "One row per message sent: mobile number, campaign, template, referral link, sent time and message ID.",
          },
          {
            title: REPORT_TYPE_LABELS.delivery,
            body: "Delivery outcome per message – delivered, read or failed with the reason. Matched to sent messages by message ID, or by mobile number and time.",
          },
          {
            title: REPORT_TYPE_LABELS.registration,
            body: "The broker's weekly registrations export: mobile number, client ID, registration date, account status, referral code. Cumulative exports are fine.",
          },
        ].map((c) => (
          <Card key={c.title} className="px-4 py-3">
            <div className="text-sm font-semibold">{c.title}</div>
            <p className="mt-1 text-xs leading-relaxed text-muted">{c.body}</p>
          </Card>
        ))}
      </div>
      <p className="mb-6 text-xs text-muted">
        Re-uploading a report never double counts: rows are matched on message ID, client ID or a stable row fingerprint. Rows already imported are reported
        as duplicates, and changed statuses (for example KYC pending → account opened) are applied as updates.
      </p>

      <Card>
        <CardHeader title="Upload history" subtitle={rows.length ? `${formatNumber(rows.length)} most recent uploads${rows.length === 200 ? " (latest 200 shown)" : ""}` : undefined} />
        {!rows.length ? (
          <EmptyState
            title="No reports imported yet"
            description={
              dataset === "demo"
                ? "Generate the demo dataset from Settings to see example imports."
                : "Start with the WhatsApp message report, then add delivery and broker registration reports."
            }
            action={canImport ? <LinkButton href="/imports/new" variant="primary">Import a report</LinkButton> : null}
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>File</Th>
                <Th>Report type</Th>
                <Th>Status</Th>
                <Th align="right">Rows</Th>
                <Th align="right">Imported</Th>
                <Th align="right">Updated</Th>
                <Th align="right">Duplicates</Th>
                <Th align="right">Invalid</Th>
                <Th align="right">Review</Th>
                <Th>Uploaded by</Th>
                <Th>Date</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-[#fafafa]">
                  <Td className="max-w-[280px]">
                    <Link href={`/imports/${r.id}`} className="block truncate font-medium hover:underline" title={r.fileName}>
                      {r.fileName}
                    </Link>
                    {r.sheetName ? <div className="truncate text-xs text-muted">Sheet: {r.sheetName}</div> : null}
                  </Td>
                  <Td className="text-xs text-muted">{r.reportType ? REPORT_TYPE_LABELS[r.reportType as ReportType] ?? r.reportType : "—"}</Td>
                  <Td>
                    <StatusBadge status={r.status} />
                  </Td>
                  <Td align="right">{formatNumber(r.totalRows)}</Td>
                  <Td align="right">
                    <Count n={r.importedRows} />
                  </Td>
                  <Td align="right">
                    <Count n={r.updatedRows} />
                  </Td>
                  <Td align="right">
                    <Count n={r.duplicateRows} />
                  </Td>
                  <Td align="right">
                    <Count n={r.invalidRows} tone="bad" />
                  </Td>
                  <Td align="right">
                    <Count n={r.reviewRows} tone="warn" />
                  </Td>
                  <Td className="text-xs text-muted">{r.uploadedBy ?? "—"}</Td>
                  <Td className="whitespace-nowrap text-xs text-muted">
                    {formatDateTime(r.createdAt)}
                    {r.completedAt && r.status === "completed" ? <div className="text-subtle">done {formatDateTime(r.completedAt)}</div> : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
