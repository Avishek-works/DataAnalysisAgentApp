import { z } from "zod";
import { api, json, requireLive } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { commit } from "@/lib/server/ingest/service";

const Body = z.object({
  sheet: z.string().max(200),
  headerRow: z.number().int().min(0).max(50).optional(),
  reportType: z.enum(["message", "delivery", "registration"]),
  mapping: z.record(z.string(), z.string().max(300).nullable()),
});

export const POST = api<{ id: string }>("import:write", async (req, { user, dataset }, { id }) => {
  requireLive(dataset, "Importing files");
  const body = Body.parse(await req.json().catch(() => ({})));
  await commit(dataset, id, body);
  await audit(user, "import.commit", { type: "import", id }, { reportType: body.reportType, sheet: body.sheet });
  return json({ ok: true, status: "processing" }, { status: 202 });
});
