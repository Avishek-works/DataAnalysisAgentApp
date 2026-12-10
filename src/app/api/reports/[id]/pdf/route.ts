import { api, HttpError } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { downloadHeaders } from "@/lib/server/export/tabular";
import { renderReportPdf } from "@/lib/server/reports/pdf";
import { getReport } from "@/lib/server/reports/service";

export const GET = api<{ id: string }>(null, async (_req, { user, dataset }, { id }) => {
  const r = await getReport(dataset, id);
  if (!r) throw new HttpError(404, "Report not found.");
  const pdf = await renderReportPdf(r.content, dataset);
  await audit(user, "report.download_pdf", { type: "report", id });
  return new Response(new Uint8Array(pdf), { headers: downloadHeaders(`weekly-report-${r.content.periodStart}-to-${r.content.periodEnd}.pdf`, "pdf") });
});
