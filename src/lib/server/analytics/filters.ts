import "server-only";
import { and, eq, ilike, sql, type SQL } from "drizzle-orm";
import { DAY_MS, istDayKey, parseIsoDay } from "@/lib/domain/dates";
import type { AppSettings } from "@/lib/domain/settings";
import { isSegment, type Dataset, type SegmentKey } from "@/lib/shared/constants";
import { getDb, schema } from "../db";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SearchParams = Record<string, string | string[] | undefined>;

export function sp(params: SearchParams, key: string): string | undefined {
  const v = params[key];
  return Array.isArray(v) ? v[0] : v || undefined;
}

export interface Filters {
  preset: string;
  from: Date | null;
  toExclusive: Date | null;
  fromKey: string | null;
  toKey: string | null;
  campaign: string | null;
  influencer: string | null;
  broker: string | null;
  segment: SegmentKey | null;
  /** Campaign IDs implied by campaign/influencer/broker filters (null = no campaign restriction). */
  campaignIds: string[] | null;
}

export const PRESETS: Record<string, { label: string; days: number | null }> = {
  "7d": { label: "Last 7 days", days: 7 },
  "30d": { label: "Last 30 days", days: 30 },
  "90d": { label: "Last 90 days", days: 90 },
  all: { label: "All time", days: null },
};

export async function parseFilters(dataset: Dataset, params: SearchParams, now = new Date()): Promise<Filters> {
  let preset = sp(params, "range") ?? "all";
  let fromKey = sp(params, "from") ?? null;
  let toKey = sp(params, "to") ?? null;
  if (fromKey || toKey) preset = "custom";
  else if (PRESETS[preset]?.days) {
    const days = PRESETS[preset].days!;
    toKey = istDayKey(now);
    fromKey = istDayKey(new Date(now.getTime() - (days - 1) * DAY_MS));
  } else preset = "all";

  const from = parseIsoDay(fromKey);
  const to = parseIsoDay(toKey);
  const campaign = sp(params, "campaign") ?? null;
  const influencer = sp(params, "influencer") ?? null;
  const broker = sp(params, "broker") ?? null;
  const seg = sp(params, "segment");

  let campaignIds: string[] | null = null;
  // The broker filter on registrations uses the registration's own broker column (see registrationWhere);
  // for messages it narrows to that broker's campaigns.
  if (campaign || influencer || broker) {
    const db = await getDb();
    const conds: SQL[] = [eq(schema.campaigns.dataset, dataset)];
    // a non-UUID id can never match; avoid a DB cast error and just return no campaigns
    if (campaign) conds.push(UUID_RE.test(campaign) ? eq(schema.campaigns.id, campaign) : sql`false`);
    if (influencer) conds.push(ilike(schema.campaigns.influencer, influencer));
    if (broker) conds.push(ilike(schema.campaigns.broker, broker));
    const rows = await db
      .select({ id: schema.campaigns.id })
      .from(schema.campaigns)
      .where(and(...conds));
    campaignIds = rows.map((r) => r.id);
  }

  return {
    preset,
    from,
    toExclusive: to ? new Date(to.getTime() + DAY_MS) : null,
    fromKey,
    toKey,
    campaign,
    influencer,
    broker,
    segment: isSegment(seg) ? seg : null,
    campaignIds,
  };
}

export function hasCampaignFilter(f: Filters) {
  return f.campaignIds !== null;
}

/** IN-list that is never empty (an empty filter result must match nothing). */
export function idList(ids: string[]): SQL {
  if (!ids.length) return sql`(NULL::uuid)`;
  return sql`(${sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )})`;
}

export function deliveredCond(s: AppSettings, alias = "m"): SQL {
  const statuses = s.countSentAsDelivered ? "('delivered','read','sent')" : "('delivered','read')";
  return sql.raw(`${alias}.status IN ${statuses}`);
}

/** WHERE fragment for messages (alias m, joined contacts alias c). */
export function messageWhere(dataset: Dataset, f: Filters, alias = "m", contactAlias = "c"): SQL {
  const parts: SQL[] = [sql`${sql.raw(alias)}.dataset = ${dataset}`];
  if (f.from) parts.push(sql`${sql.raw(alias)}.sent_at >= ${f.from}`);
  if (f.toExclusive) parts.push(sql`${sql.raw(alias)}.sent_at < ${f.toExclusive}`);
  if (f.campaignIds) parts.push(sql`${sql.raw(alias)}.campaign_id IN ${idList(f.campaignIds)}`);
  if (f.segment) parts.push(sql`${sql.raw(contactAlias)}.segment = ${f.segment}`);
  return sql.join(parts, sql` AND `);
}

/** WHERE fragment for registrations (alias r, left-joined contacts alias c). */
export function registrationWhere(dataset: Dataset, f: Filters, alias = "r", contactAlias = "c"): SQL {
  const a = sql.raw(alias);
  const parts: SQL[] = [sql`${a}.dataset = ${dataset}`];
  if (f.from) parts.push(sql`${a}.registration_date >= ${f.from}`);
  if (f.toExclusive) parts.push(sql`${a}.registration_date < ${f.toExclusive}`);
  if (f.broker) parts.push(sql`${a}.broker ILIKE ${f.broker}`);
  if (f.campaign || f.influencer) {
    // campaign/influencer filters only credit registrations attributed to those campaigns
    parts.push(sql`(${a}.attributed_campaign_id IN ${idList(f.campaignIds ?? [])} AND ${a}.attribution_type IN ('confirmed','probable'))`);
  }
  if (f.segment) parts.push(sql`${sql.raw(contactAlias)}.segment = ${f.segment}`);
  return sql.join(parts, sql` AND `);
}

export function filtersToQuery(f: Filters, extra: Record<string, string | null | undefined> = {}): string {
  const q = new URLSearchParams();
  if (f.preset === "custom") {
    if (f.fromKey) q.set("from", f.fromKey);
    if (f.toKey) q.set("to", f.toKey);
  } else if (f.preset !== "all") q.set("range", f.preset);
  if (f.campaign) q.set("campaign", f.campaign);
  if (f.influencer) q.set("influencer", f.influencer);
  if (f.broker) q.set("broker", f.broker);
  if (f.segment) q.set("segment", f.segment);
  for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : "";
}

export interface FilterOptions {
  campaigns: { id: string; name: string }[];
  influencers: string[];
  brokers: string[];
}

export async function getFilterOptions(dataset: Dataset): Promise<FilterOptions> {
  const db = await getDb();
  const rows = await db
    .select({ id: schema.campaigns.id, name: schema.campaigns.name, influencer: schema.campaigns.influencer, broker: schema.campaigns.broker })
    .from(schema.campaigns)
    .where(eq(schema.campaigns.dataset, dataset))
    .orderBy(schema.campaigns.name);
  const regBrokers = await db
    .selectDistinct({ broker: schema.registrations.broker })
    .from(schema.registrations)
    .where(eq(schema.registrations.dataset, dataset));
  const uniq = (xs: (string | null)[]) =>
    [...new Map(xs.filter(Boolean).map((x) => [(x as string).toLowerCase(), x as string])).values()].sort((a, b) =>
      a.localeCompare(b),
    );
  return {
    campaigns: rows.map((r) => ({ id: r.id, name: r.name })),
    influencers: uniq(rows.map((r) => r.influencer)),
    brokers: uniq([...rows.map((r) => r.broker), ...regBrokers.map((r) => r.broker)]),
  };
}

