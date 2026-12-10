import { z } from "zod";
import { api, json } from "@/lib/server/api";
import { remap } from "@/lib/server/ingest/service";

const Body = z.object({
  sheet: z.string().max(200),
  headerRow: z.number().int().min(0).max(50).optional(),
  reportType: z.enum(["message", "delivery", "registration"]),
});

export const POST = api<{ id: string }>("import:write", async (req, { dataset }, { id }) => {
  const body = Body.parse(await req.json().catch(() => ({})));
  return json(await remap(dataset, id, body));
});
