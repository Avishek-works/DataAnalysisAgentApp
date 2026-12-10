import { api, HttpError } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { downloadHeaders } from "@/lib/server/export/tabular";
import { getReport, reportXlsx } from "@/lib/server/reports/service";

export const GET = api<{ id: string }>(null, async (_req, { user, dataset }, { id }) => {
  const r = await getReport(dataset, id);
  if (!r) throw new HttpError(404, "Report not found.");
  const buf = await reportXlsx(r.content);
  await audit(user, "report.download_xlsx", { type: "report", id });
  return new Response(new Uint8Array(buf), { headers: downloadHeaders(`weekly-report-${r.content.periodStart}-to-${r.content.periodEnd}.xlsx`, "xlsx") });
});
