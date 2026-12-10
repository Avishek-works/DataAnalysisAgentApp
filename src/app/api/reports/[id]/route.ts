import { and, eq } from "drizzle-orm";
import { api, HttpError, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { getDb, schema } from "@/lib/server/db";

export const DELETE = api<{ id: string }>("report:generate", async (_req, { user, dataset }, { id }) => {
  const db = await getDb();
  const res = await db
    .delete(schema.reports)
    .where(and(eq(schema.reports.id, id), eq(schema.reports.dataset, dataset)))
    .returning({ id: schema.reports.id });
  if (!res.length) throw new HttpError(404, "Report not found.");
  await audit(user, "report.delete", { type: "report", id });
  return json({ ok: true });
});
