import { ImportWizard } from "@/components/import-wizard";
import { Card, CardHeader, LinkButton, Notice, PageHeader } from "@/components/ui";
import { requirePageUser } from "@/lib/server/auth";
import { getDataset } from "@/lib/server/dataset";
import { getSettings } from "@/lib/server/settings";
import { MAX_UPLOAD_BYTES } from "@/lib/server/storage";

export const metadata = { title: "Import a report" };

export default async function NewImportPage() {
  await requirePageUser("import:write");
  const dataset = await getDataset();
  const back = (
    <LinkButton href="/imports" size="sm" variant="ghost">
      Import history
    </LinkButton>
  );

  if (dataset === "demo") {
    return (
      <>
        <PageHeader title="Import a report" actions={back} />
        <Notice tone="warn">
          Importing is disabled in demo mode so real records are never mixed with the synthetic demo dataset. Switch to “Live data” at the top of the page,
          then come back here.
        </Notice>
      </>
    );
  }

  const s = await getSettings();
  const maxMb = Math.max(1, Math.round(MAX_UPLOAD_BYTES / (1024 * 1024)));

  return (
    <>
      <PageHeader
        title="Import a report"
        description="Upload a file, confirm how its columns map to the system's fields, review the validation results, then import."
        actions={back}
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <ImportWizard maxUploadMb={maxMb} />
        <aside className="space-y-4">
          <Card>
            <CardHeader title="Supported files" />
            <ul className="space-y-2 px-5 py-4 text-xs leading-relaxed text-muted">
              <li>
                <span className="font-medium text-ink">Excel .xlsx</span> – every sheet is read; the most report-like sheet is pre-selected. Title rows above the
                header are detected automatically.
              </li>
              <li>
                <span className="font-medium text-ink">CSV</span> – comma or semicolon separated, UTF-8 or UTF-16.
              </li>
              <li>
                <span className="font-medium text-ink">Legacy .xls</span> – not read directly; open it in Excel or Google Sheets and save as .xlsx or CSV.
              </li>
              <li>
                Maximum size <span className="font-medium text-ink">{maxMb} MB</span>.
              </li>
            </ul>
          </Card>
          <Card>
            <CardHeader title="What happens to the data" />
            <ul className="list-disc space-y-2 py-4 pl-9 pr-5 text-xs leading-relaxed text-muted">
              <li>Nothing is imported until you confirm the mapping.</li>
              <li>Mobile numbers are normalised to +91 format; dates are read as Indian Standard Time (day-first unless changed in Settings).</li>
              <li>Duplicate rows – within the file or from earlier uploads – are detected and never double counted.</li>
              <li>Invalid rows are kept in a downloadable issues report; they are never silently discarded.</li>
              <li>
                The original file is stored privately on the server for {s.uploadRetentionDays} days for audit, then deleted automatically.
              </li>
              <li>Segments, attribution and calling priorities are recalculated after every import. Every upload is recorded in the audit log.</li>
            </ul>
          </Card>
        </aside>
      </div>
    </>
  );
}
