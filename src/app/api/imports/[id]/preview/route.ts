import { z } from "zod";
import { api, json } from "@/lib/server/api";
import { preview } from "@/lib/server/ingest/service";

const MappingBody = z.object({
  sheet: z.string().max(200),
  headerRow: z.number().int().min(0).max(50).optional(),
  reportType: z.enum(["message", "delivery", "registration"]),
  mapping: z.record(z.string(), z.string().max(300).nullable()),
});

export const POST = api<{ id: string }>("import:write", async (req, { dataset }, { id }) => {
  const body = MappingBody.parse(await req.json().catch(() => ({})));
  return json(await preview(dataset, id, body));
});
