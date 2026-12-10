import { z } from "zod";
import { api, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { generateReport } from "@/lib/server/reports/service";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Body = z
  .object({
    from: Day,
    to: Day,
    campaign: z.string().uuid().nullable().optional(),
    influencer: z.string().max(200).nullable().optional(),
    broker: z.string().max(200).nullable().optional(),
    useAi: z.boolean().optional().default(false),
  })
  .refine((b) => b.from <= b.to, { message: "Start date must be before end date", path: ["from"] });

export const POST = api("report:generate", async (req, { user, dataset }) => {
  const body = Body.parse(await req.json().catch(() => ({})));
  const id = await generateReport(dataset, body, user.id, body.useAi);
  await audit(user, "report.generate", { type: "report", id }, { from: body.from, to: body.to, ai: body.useAi });
  return json({ id });
});
