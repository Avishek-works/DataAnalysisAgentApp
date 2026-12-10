import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { DAY_MS, istDayKey, parseIsoDay } from "@/lib/domain/dates";
import { campaignInsights, rate, type Insight } from "@/lib/domain/insights";
import type { AppSettings } from "@/lib/domain/settings";
import { SEGMENTS, type Dataset, type SegmentKey } from "@/lib/shared/constants";
import { formatDate, formatNumber, formatPercent, maskPhone } from "@/lib/shared/format";
import { getCampaignPerf, getGroupPerf } from "../analytics/campaigns";
import { getKpis } from "../analytics/overview";
import { deliveredCond, idList, type Filters } from "../analytics/filters";
import { getDb, schema } from "../db";
import { buildNarrative } from "./narrative";

export interface PeriodMetrics {
  contactsReached: number;
  contactsTargeted: number;
  messages: number;
  delivered: number;
  failed: number;
  deliveryRate: number | null;
  registrations: number;
  registrationsMatched: number;
  convertedContacts: number;
  conversionRate: number | null;
  newHighPriority: number;
}

export interface ReportCampaign {
  name: string;
  influencer: string | null;
  broker: string | null;
  reached: number;
  messages: number;
  failed: number;
  registrations: number;
  conversionRate: number | null;
  failureRate: number | null;
  highPriority: number;
  lowSample: boolean;
}

export interface ReportContent {
  version: 1;
  title: string;
  periodLabel: string;
  periodStart: string;
  periodEnd: string;
  previousLabel: string;
  generatedAt: string;
  scope: string;
  dataNotes: string[];
  current: PeriodMetrics;
  previous: PeriodMetrics;
  campaigns: ReportCampaign[];
  influencers: { name: string; reached: number; registrations: number; conversionRate: number | null }[];
  segments: { segment: SegmentKey; count: number }[];
  unmatchedRegistrations: number;
  calling: {
    high: number;
    medium: number;
    low: number;
    dueFollowUps: number;
    top: { name: string; phone: string; tier: string; score: number; reason: string; nextAction: string; campaign: string | null }[];
  };
  insights: Insight[];
  narrative: { executiveSummary: string; recommendations: string[]; source: "rules" | "ai" };
  ai: { requested: boolean; used: boolean; model: string | null; note: string | null };
}

export interface ReportRequest {
  from: string; // YYYY-MM-DD (inclusive)
  to: string; // YYYY-MM-DD (inclusive)
  campaign?: string | null;
  influencer?: string | null;
  broker?: string | null;
}

async function resolveFilters(dataset: Dataset, req: ReportRequest, from: Date, toExcl: Date): Promise<Filters> {
  let campaignIds: string[] | null = null;
  if (req.campaign || req.influencer || req.broker) {
    const db = await getDb();
    const rows = (
      await db.execute(sql`
        SELECT id FROM campaigns WHERE dataset = ${dataset}
        ${req.campaign ? sql`AND id = ${req.campaign}::uuid` : sql``}
        ${req.influencer ? sql`AND influencer ILIKE ${req.influencer}` : sql``}
        ${req.broker ? sql`AND broker ILIKE ${req.broker}` : sql``}`)
    ).rows as { id: string }[];
    campaignIds = rows.map((r) => String(r.id));
  }
  return {
    preset: "custom",
    from,
    toExclusive: toExcl,
    fromKey: istDayKey(from),
    toKey: istDayKey(new Date(toExcl.getTime() - DAY_MS)),
    campaign: req.campaign ?? null,
    influencer: req.influencer ?? null,
    broker: req.broker ?? null,
    segment: null,
    campaignIds,
  };
}

async function newHighPriority(dataset: Dataset, f: Filters, s: AppSettings): Promise<number> {
  const db = await getDb();
  const del = deliveredCond(s, "m");
  const [r] = (
    await db.execute(sql`
      WITH d AS (
        SELECT m.contact_id, m.sent_at,
          row_number() OVER (PARTITION BY m.contact_id ORDER BY m.sent_at) AS rn
        FROM messages m
        WHERE m.dataset = ${dataset} AND ${del} AND m.sent_at IS NOT NULL
          ${f.campaignIds ? sql`AND m.campaign_id IN ${idList(f.campaignIds)}` : sql``}
      )
      SELECT count(*)::int AS n FROM d JOIN contacts c ON c.id = d.contact_id
      WHERE d.rn = ${s.highPriorityMinDelivered} AND c.segment = 'high_priority'
        AND d.sent_at >= ${f.from} AND d.sent_at < ${f.toExclusive}`)
  ).rows as Record<string, unknown>[];
  return Number(r?.n ?? 0);
}

async function periodMetrics(dataset: Dataset, f: Filters, s: AppSettings): Promise<PeriodMetrics> {
  const k = await getKpis(dataset, f, s);
  return {
    contactsReached: k.contactsReached,
    contactsTargeted: k.contactsTargeted,
    messages: k.messages,
    delivered: k.delivered,
    failed: k.failed,
    deliveryRate: k.messages ? k.delivered / k.messages : null,
    registrations: k.registrations,
    registrationsMatched: k.registrationsMatched,
    convertedContacts: k.convertedContacts,
    conversionRate: k.conversionRate,
    newHighPriority: await newHighPriority(dataset, f, s),
  };
}

export async function buildReport(dataset: Dataset, req: ReportRequest, s: AppSettings): Promise<ReportContent> {
  const from = parseIsoDay(req.from);
  const to = parseIsoDay(req.to);
  if (!from || !to || to < from) throw new Error("Invalid report period");
  const toExcl = new Date(to.getTime() + DAY_MS);
  const len = toExcl.getTime() - from.getTime();
  const prevFrom = new Date(from.getTime() - len);
  const f = await resolveFilters(dataset, req, from, toExcl);
  const fp = await resolveFilters(dataset, req, prevFrom, from);

  const [current, previous, campaignsAll, influencerPerf] = await Promise.all([
    periodMetrics(dataset, f, s),
    periodMetrics(dataset, fp, s),
    getCampaignPerf(dataset, f, s),
    getGroupPerf(dataset, f, s, "influencer"),
  ]);
  const campaigns = campaignsAll.filter((c) => c.messages > 0 || c.registrations > 0);

  const db = await getDb();
  const segRows = (
    await db.execute(
      f.campaignIds
        ? sql`SELECT c.segment, count(DISTINCT c.id)::int AS n FROM contacts c JOIN messages m ON m.contact_id = c.id
              WHERE c.dataset = ${dataset} AND m.campaign_id IN ${idList(f.campaignIds)} GROUP BY c.segment`
        : sql`SELECT segment, count(*)::int AS n FROM contacts WHERE dataset = ${dataset} GROUP BY segment`,
    )
  ).rows as Record<string, unknown>[];
  const segMap = new Map(segRows.map((r) => [String(r.segment), Number(r.n)]));
  const [unm] = (
    await db.execute(sql`SELECT count(*)::int AS n FROM registrations WHERE dataset = ${dataset} AND contact_id IS NULL AND match_status <> 'no_match'`)
  ).rows as Record<string, unknown>[];

  const tierRows = (
    await db.execute(sql`
      SELECT priority_tier AS t, count(*)::int AS n,
        count(*) FILTER (WHERE next_follow_up_at IS NOT NULL AND next_follow_up_at <= now())::int AS due
      FROM contacts c WHERE c.dataset = ${dataset}
      ${f.campaignIds ? sql`AND EXISTS (SELECT 1 FROM messages m WHERE m.contact_id = c.id AND m.campaign_id IN ${idList(f.campaignIds)})` : sql``}
      GROUP BY priority_tier`)
  ).rows as Record<string, unknown>[];
  const tiers = Object.fromEntries(tierRows.map((r) => [String(r.t), Number(r.n)]));
  const due = tierRows.reduce((a, r) => a + Number(r.due), 0);

  const top = await db
    .select({
      name: schema.contacts.name,
      phoneKey: schema.contacts.phoneKey,
      tier: schema.contacts.priorityTier,
      score: schema.contacts.priorityScore,
      reason: schema.contacts.priorityReason,
      nextAction: schema.contacts.nextAction,
      campaign: schema.campaigns.name,
    })
    .from(schema.contacts)
    .leftJoin(schema.campaigns, eq(schema.campaigns.id, schema.contacts.primaryCampaignId))
    .where(
      and(
        eq(schema.contacts.dataset, dataset),
        sql`${schema.contacts.priorityTier} <> 'not_eligible'`,
        f.campaignIds
          ? sql`EXISTS (SELECT 1 FROM messages m WHERE m.contact_id = ${schema.contacts.id} AND m.campaign_id IN ${idList(f.campaignIds)})`
          : sql`true`,
      ),
    )
    .orderBy(desc(schema.contacts.priorityScore))
    .limit(15);

  const [lastBroker] = (
    await db.execute(sql`
      SELECT max(completed_at) AS at FROM imports
      WHERE dataset = ${dataset} AND report_type = 'registration' AND status = 'completed'`)
  ).rows as Record<string, unknown>[];
  const [maxReg] = (
    await db.execute(sql`SELECT max(registration_date) AS at FROM registrations WHERE dataset = ${dataset}`)
  ).rows as Record<string, unknown>[];

  const dataNotes: string[] = [];
  if (!lastBroker?.at) dataNotes.push("No broker registration report has been imported yet – conversion figures cannot be calculated.");
  else {
    dataNotes.push(`Latest broker registration report imported on ${formatDate(lastBroker.at as Date)}.`);
    if (maxReg?.at && new Date(maxReg.at as string) < new Date(toExcl.getTime() - DAY_MS))
      dataNotes.push(
        `The newest registration date in the broker data is ${formatDate(maxReg.at as Date)}; registrations after that date are not yet visible, so conversion for the end of this period may be understated.`,
      );
  }
  dataNotes.push("Registrations are counted by their registration date, not by the week the broker report was imported.");
  if (current.messages === 0) dataNotes.push("No WhatsApp messages were recorded in this period.");

  const insights = campaignInsights(campaigns, s.minSampleSize);
  const scope =
    [
      req.campaign ? `Campaign: ${campaigns.find((c) => c.id === req.campaign)?.name ?? "selected"}` : null,
      req.influencer ? `Influencer: ${req.influencer}` : null,
      req.broker ? `Broker: ${req.broker}` : null,
    ]
      .filter(Boolean)
      .join(" · ") || "All campaigns";

  const content: ReportContent = {
    version: 1,
    title: "Weekly Campaign Intelligence Report",
    periodLabel: `${formatDate(from)} – ${formatDate(to)}`,
    periodStart: req.from,
    periodEnd: req.to,
    previousLabel: `${formatDate(prevFrom)} – ${formatDate(new Date(from.getTime() - DAY_MS))}`,
    generatedAt: new Date().toISOString(),
    scope,
    dataNotes,
    current,
    previous,
    campaigns: campaigns
      .map((c) => ({
        name: c.name,
        influencer: c.influencer,
        broker: c.broker,
        reached: c.reached,
        messages: c.messages,
        failed: c.failed,
        registrations: c.registrations,
        conversionRate: c.reached ? c.registrations / c.reached : null,
        failureRate: c.messages ? c.failed / c.messages : null,
        highPriority: c.highPriority,
        lowSample: c.reached < s.minSampleSize,
      }))
      .sort((a, b) => Number(a.lowSample) - Number(b.lowSample) || (b.conversionRate ?? -1) - (a.conversionRate ?? -1)),
    influencers: influencerPerf.map((g) => ({
      name: g.key,
      reached: g.reached,
      registrations: g.registrations,
      conversionRate: g.reached ? rate(g.registrations, g.reached) : null,
    })),
    segments: SEGMENTS.map((sg) => ({ segment: sg, count: segMap.get(sg) ?? 0 })),
    unmatchedRegistrations: Number(unm?.n ?? 0),
    calling: {
      high: tiers.high ?? 0,
      medium: tiers.medium ?? 0,
      low: tiers.low ?? 0,
      dueFollowUps: due,
      top: top.map((t) => ({
        name: t.name ?? "(no name)",
        phone: maskPhone(t.phoneKey),
        tier: t.tier,
        score: t.score,
        reason: t.reason ?? "",
        nextAction: t.nextAction ?? "",
        campaign: t.campaign,
      })),
    },
    insights,
    narrative: { executiveSummary: "", recommendations: [], source: "rules" },
    ai: { requested: false, used: false, model: null, note: null },
  };
  content.narrative = buildNarrative(content);
  return content;
}

export function metricRows(c: ReportContent) {
  const pct = (v: number | null) => formatPercent(v);
  const change = (a: number | null, b: number | null, isRate = false) => {
    if (a === null || b === null) return "—";
    if (isRate) return `${((a - b) * 100 >= 0 ? "+" : "")}${((a - b) * 100).toFixed(1)} pts`;
    if (b === 0) return a === 0 ? "0" : "new";
    const d = (a - b) / b;
    return `${d >= 0 ? "+" : ""}${(d * 100).toFixed(0)}%`;
  };
  const m = (label: string, cur: number, prev: number) => ({ label, current: formatNumber(cur), previous: formatNumber(prev), change: change(cur, prev) });
  return [
    m("Unique contacts reached (delivered)", c.current.contactsReached, c.previous.contactsReached),
    m("Messages sent", c.current.messages, c.previous.messages),
    {
      label: "Delivery success rate",
      current: pct(c.current.deliveryRate),
      previous: pct(c.previous.deliveryRate),
      change: change(c.current.deliveryRate, c.previous.deliveryRate, true),
    },
    m("Registrations (by registration date)", c.current.registrations, c.previous.registrations),
    m("Converted reached contacts", c.current.convertedContacts, c.previous.convertedContacts),
    {
      label: "Conversion rate (of reached contacts)",
      current: pct(c.current.conversionRate),
      previous: pct(c.previous.conversionRate),
      change: change(c.current.conversionRate, c.previous.conversionRate, true),
    },
    m("New high-priority leads", c.current.newHighPriority, c.previous.newHighPriority),
  ];
}
