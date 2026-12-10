import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { parseIsoDay } from "@/lib/domain/dates";
import { api, HttpError, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { getDb, schema } from "@/lib/server/db";
import { refresh } from "@/lib/server/mutations";

const opt = (max: number) => z.string().trim().max(max).nullable().optional();
const Body = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  influencer: opt(200),
  broker: opt(200),
  referralLink: opt(1000),
  referralCode: opt(100),
  template: opt(2000),
  incentive: opt(300),
  status: z.enum(["active", "paused", "completed", "draft"]).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

export const PATCH = api<{ id: string }>("campaign:edit", async (req, { user, dataset }, { id }) => {
  const body = Body.parse(await req.json().catch(() => ({})));
  const db = await getDb();
  const [c] = await db
    .select({ id: schema.campaigns.id })
    .from(schema.campaigns)
    .where(and(eq(schema.campaigns.id, id), eq(schema.campaigns.dataset, dataset)))
    .limit(1);
  if (!c) throw new HttpError(404, "Campaign not found.");
  const set: Partial<typeof schema.campaigns.$inferInsert> = { updatedAt: new Date() };
  for (const k of ["name", "influencer", "broker", "referralLink", "referralCode", "template", "incentive", "status"] as const) {
    if (body[k] !== undefined) (set as Record<string, unknown>)[k] = body[k] === "" ? null : body[k];
  }
  if (body.startDate !== undefined || body.endDate !== undefined) {
    set.datesManual = Boolean(body.startDate || body.endDate);
    if (body.startDate !== undefined) set.startDate = parseIsoDay(body.startDate);
    if (body.endDate !== undefined) set.endDate = parseIsoDay(body.endDate);
  }
  await db.update(schema.campaigns).set(set).where(eq(schema.campaigns.id, id));
  await audit(user, "campaign.update", { type: "campaign", id }, { fields: Object.keys(body) });
  // referral codes / brokers affect attribution
  await refresh(dataset);
  return json({ ok: true });
});
