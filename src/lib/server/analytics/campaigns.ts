import "server-only";
import { sql } from "drizzle-orm";
import type { CampaignPerf } from "@/lib/domain/insights";
import type { AppSettings } from "@/lib/domain/settings";
import type { Dataset } from "@/lib/shared/constants";
import { getDb } from "../db";
import { deliveredCond, idList, type Filters } from "./filters";

export interface CampaignRow extends CampaignPerf {
  code: string;
  status: string;
  startDate: Date | null;
  endDate: Date | null;
  incentive: string | null;
  referralLink: string | null;
  referralCode: string | null;
}

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);

/**
 * Per-campaign performance. Contacts are counted once per campaign context
 * (a contact messaged by two campaigns appears in both), while registrations
 * are credited only when attribution is confirmed or probable.
 */
export async function getCampaignPerf(dataset: Dataset, f: Filters, s: AppSettings): Promise<CampaignRow[]> {
  const db = await getDb();
  const dateM = sql.join(
    [
      f.from ? sql`AND m.sent_at >= ${f.from}` : sql``,
      f.toExclusive ? sql`AND m.sent_at < ${f.toExclusive}` : sql``,
    ],
    sql` `,
  );
  const dateR = sql.join(
    [
      f.from ? sql`AND r.registration_date >= ${f.from}` : sql``,
      f.toExclusive ? sql`AND r.registration_date < ${f.toExclusive}` : sql``,
    ],
    sql` `,
  );
  const campaignFilter = f.campaignIds ? sql`AND k.id IN ${idList(f.campaignIds)}` : sql``;
  const segFilter = f.segment ? sql`AND c.segment = ${f.segment}` : sql``;
  const del = deliveredCond(s, "m");

  const res = await db.execute(sql`
    WITH mm AS (
      SELECT m.campaign_id, m.contact_id, m.status, ${del} AS delivered, c.segment
      FROM messages m JOIN contacts c ON c.id = m.contact_id
      WHERE m.dataset = ${dataset} AND m.campaign_id IS NOT NULL ${dateM} ${segFilter}
    ),
    agg AS (
      SELECT campaign_id,
        count(*)::int AS messages,
        count(*) FILTER (WHERE delivered)::int AS delivered,
        count(*) FILTER (WHERE status = 'failed')::int AS failed,
        count(DISTINCT contact_id)::int AS targeted,
        count(DISTINCT contact_id) FILTER (WHERE delivered)::int AS reached,
        count(DISTINCT contact_id) FILTER (WHERE segment = 'high_priority')::int AS high_priority,
        count(DISTINCT contact_id) FILTER (WHERE segment = 'potential')::int AS potential,
        count(DISTINCT contact_id) FILTER (WHERE segment = 'engaged')::int AS engaged
      FROM mm GROUP BY campaign_id
    ),
    regs AS (
      SELECT r.attributed_campaign_id AS campaign_id,
        count(*) FILTER (WHERE r.attribution_type IN ('confirmed','probable'))::int AS registrations,
        count(*) FILTER (WHERE r.attribution_type = 'confirmed')::int AS confirmed,
        count(*) FILTER (WHERE r.attribution_type = 'probable')::int AS probable
      FROM registrations r LEFT JOIN contacts c ON c.id = r.contact_id
      WHERE r.dataset = ${dataset} AND r.attributed_campaign_id IS NOT NULL ${dateR} ${segFilter}
      GROUP BY r.attributed_campaign_id
    ),
    amb AS (
      SELECT x.cid::uuid AS campaign_id, count(*)::int AS ambiguous
      FROM registrations r LEFT JOIN contacts c ON c.id = r.contact_id,
        LATERAL jsonb_array_elements_text(r.candidate_campaign_ids) AS x(cid)
      WHERE r.dataset = ${dataset} AND r.attribution_type = 'ambiguous' ${dateR} ${segFilter}
      GROUP BY x.cid
    )
    SELECT k.id, k.code, k.name, k.influencer, k.broker, k.template, k.status, k.start_date, k.end_date,
      k.incentive, k.referral_link, k.referral_code,
      coalesce(a.messages,0) AS messages, coalesce(a.delivered,0) AS delivered, coalesce(a.failed,0) AS failed,
      coalesce(a.targeted,0) AS targeted, coalesce(a.reached,0) AS reached,
      coalesce(a.high_priority,0) AS high_priority, coalesce(a.potential,0) AS potential, coalesce(a.engaged,0) AS engaged,
      coalesce(g.registrations,0) AS registrations, coalesce(g.confirmed,0) AS confirmed, coalesce(g.probable,0) AS probable,
      coalesce(b.ambiguous,0) AS ambiguous
    FROM campaigns k
      LEFT JOIN agg a ON a.campaign_id = k.id
      LEFT JOIN regs g ON g.campaign_id = k.id
      LEFT JOIN amb b ON b.campaign_id = k.id
    WHERE k.dataset = ${dataset} ${campaignFilter}
    ORDER BY k.name
  `);
  return (res.rows as Row[]).map((r) => ({
    id: String(r.id),
    code: String(r.code),
    name: String(r.name),
    influencer: (r.influencer as string) ?? null,
    broker: (r.broker as string) ?? null,
    template: (r.template as string) ?? null,
    status: String(r.status),
    startDate: r.start_date ? new Date(r.start_date as string) : null,
    endDate: r.end_date ? new Date(r.end_date as string) : null,
    incentive: (r.incentive as string) ?? null,
    referralLink: (r.referral_link as string) ?? null,
    referralCode: (r.referral_code as string) ?? null,
    messages: n(r.messages),
    delivered: n(r.delivered),
    failed: n(r.failed),
    targeted: n(r.targeted),
    reached: n(r.reached),
    highPriority: n(r.high_priority),
    potential: n(r.potential),
    engaged: n(r.engaged),
    registrations: n(r.registrations),
    confirmed: n(r.confirmed),
    probable: n(r.probable),
    ambiguous: n(r.ambiguous),
  }));
}

export interface GroupPerf {
  key: string;
  campaigns: number;
  reached: number;
  messages: number;
  failed: number;
  registrations: number;
}

export function groupPerf(rows: CampaignRow[], by: "influencer" | "broker"): GroupPerf[] {
  const m = new Map<string, GroupPerf>();
  for (const r of rows) {
    const key = r[by] ?? "Not specified";
    const g = m.get(key) ?? { key, campaigns: 0, reached: 0, messages: 0, failed: 0, registrations: 0 };
    g.campaigns++;
    g.reached += r.reached;
    g.messages += r.messages;
    g.failed += r.failed;
    g.registrations += r.registrations;
    m.set(key, g);
  }
  return [...m.values()].sort((a, b) => b.registrations - a.registrations || b.reached - a.reached);
}

/**
 * Influencer / broker roll-up with contacts de-duplicated across campaigns
 * (one person messaged by three campaigns of the same influencer counts once).
 * Registrations are summed: each is attributed to at most one campaign.
 */
export async function getGroupPerf(dataset: Dataset, f: Filters, s: AppSettings, by: "influencer" | "broker"): Promise<GroupPerf[]> {
  const rows = await getCampaignPerf(dataset, f, s);
  const db = await getDb();
  const col = sql.raw(by === "influencer" ? "k.influencer" : "k.broker");
  const res = await db.execute(sql`
    SELECT coalesce(${col}, 'Not specified') AS key,
      count(DISTINCT m.contact_id) FILTER (WHERE ${deliveredCond(s, "m")})::int AS reached
    FROM messages m JOIN campaigns k ON k.id = m.campaign_id JOIN contacts c ON c.id = m.contact_id
    WHERE m.dataset = ${dataset}
      ${f.from ? sql`AND m.sent_at >= ${f.from}` : sql``}
      ${f.toExclusive ? sql`AND m.sent_at < ${f.toExclusive}` : sql``}
      ${f.campaignIds ? sql`AND m.campaign_id IN ${idList(f.campaignIds)}` : sql``}
      ${f.segment ? sql`AND c.segment = ${f.segment}` : sql``}
    GROUP BY 1`);
  const reached = new Map((res.rows as Record<string, unknown>[]).map((r) => [String(r.key).toLowerCase(), n(r.reached)]));
  return groupPerf(rows.filter((r) => r.messages > 0 || r.registrations > 0), by).map((g) => ({
    ...g,
    reached: reached.get(g.key.toLowerCase()) ?? 0,
  }));
}
