import "server-only";
import { sql } from "drizzle-orm";
import { istWeekKey, parseIsoDay } from "@/lib/domain/dates";
import type { AppSettings } from "@/lib/domain/settings";
import { SEGMENTS, type Dataset, type SegmentKey } from "@/lib/shared/constants";
import { getDb } from "../db";
import { deliveredCond, idList, messageWhere, registrationWhere, type Filters } from "./filters";

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const IST_DAY = (col: string) => sql.raw(`to_char((${col} AT TIME ZONE 'UTC') + interval '330 minutes', 'YYYY-MM-DD')`);

export interface Kpis {
  contactsTargeted: number;
  contactsReached: number;
  messages: number;
  delivered: number;
  failed: number;
  pending: number;
  registrations: number;
  registrationsMatched: number;
  registrationsUndated: number;
  convertedContacts: number;
  conversionRate: number | null;
  preExistingRegistrations: number;
  highPriority: number;
  potential: number;
}

export async function getKpis(dataset: Dataset, f: Filters, s: AppSettings): Promise<Kpis> {
  const db = await getDb();
  const mw = messageWhere(dataset, f);
  const del = deliveredCond(s);
  const conversionCond = f.campaignIds
    ? sql`EXISTS (SELECT 1 FROM registrations r WHERE r.contact_id = c.id AND r.attribution_type IN ('confirmed','probable') AND r.attributed_campaign_id IN ${idList(f.campaignIds)})`
    : sql`c.converted`;

  const [msg] = (
    await db.execute(sql`
      SELECT count(*)::int AS messages,
        count(*) FILTER (WHERE ${del})::int AS delivered,
        count(*) FILTER (WHERE m.status = 'failed')::int AS failed,
        count(DISTINCT m.contact_id)::int AS targeted
      FROM messages m JOIN contacts c ON c.id = m.contact_id WHERE ${mw}`)
  ).rows as Row[];

  const [conv] = (
    await db.execute(sql`
      WITH fm AS (
        SELECT m.contact_id, min(m.sent_at) AS first_del
        FROM messages m JOIN contacts c ON c.id = m.contact_id
        WHERE ${mw} AND ${del}
        GROUP BY m.contact_id
      )
      SELECT count(*)::int AS reached,
        count(*) FILTER (WHERE ${conversionCond} AND (c.registration_date IS NULL OR fm.first_del IS NULL
          OR (c.registration_date AT TIME ZONE 'UTC' + interval '330 minutes')::date >= (fm.first_del AT TIME ZONE 'UTC' + interval '330 minutes')::date))::int AS converted,
        count(*) FILTER (WHERE c.converted AND c.registration_date IS NOT NULL AND fm.first_del IS NOT NULL
          AND (c.registration_date AT TIME ZONE 'UTC' + interval '330 minutes')::date < (fm.first_del AT TIME ZONE 'UTC' + interval '330 minutes')::date)::int AS pre_existing,
        count(*) FILTER (WHERE c.segment = 'high_priority')::int AS high_priority,
        count(*) FILTER (WHERE c.segment = 'potential')::int AS potential
      FROM fm JOIN contacts c ON c.id = fm.contact_id`)
  ).rows as Row[];

  // "potential" also includes contacts with no delivered message yet
  const [pot] = (
    await db.execute(sql`
      SELECT count(DISTINCT c.id) FILTER (WHERE c.segment = 'potential')::int AS potential
      FROM messages m JOIN contacts c ON c.id = m.contact_id WHERE ${mw}`)
  ).rows as Row[];

  const [reg] = (
    await db.execute(sql`
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE r.contact_id IS NOT NULL)::int AS matched
      FROM registrations r LEFT JOIN contacts c ON c.id = r.contact_id WHERE ${registrationWhere(dataset, f)}`)
  ).rows as Row[];
  const [undated] = (
    await db.execute(sql`SELECT count(*)::int AS n FROM registrations WHERE dataset = ${dataset} AND registration_date IS NULL`)
  ).rows as Row[];

  const reached = n(conv?.reached);
  return {
    contactsTargeted: n(msg?.targeted),
    contactsReached: reached,
    messages: n(msg?.messages),
    delivered: n(msg?.delivered),
    failed: n(msg?.failed),
    pending: n(msg?.messages) - n(msg?.delivered) - n(msg?.failed),
    registrations: n(reg?.total),
    registrationsMatched: n(reg?.matched),
    registrationsUndated: f.from || f.toExclusive ? n(undated?.n) : 0,
    convertedContacts: n(conv?.converted),
    conversionRate: reached ? n(conv?.converted) / reached : null,
    preExistingRegistrations: n(conv?.pre_existing),
    highPriority: n(conv?.high_priority),
    potential: n(pot?.potential),
  };
}

export interface TimePoint {
  key: string;
  [series: string]: number | string;
}

function bucket(points: Row[], keyCol: string, fields: string[], weekly: boolean): TimePoint[] {
  const m = new Map<string, TimePoint>();
  for (const p of points) {
    const day = String(p[keyCol]);
    const key = weekly ? istWeekKey(parseIsoDay(day)!) : day;
    const cur = m.get(key) ?? ({ key, ...Object.fromEntries(fields.map((f) => [f, 0])) } as TimePoint);
    for (const f of fields) cur[f] = (cur[f] as number) + n(p[f]);
    m.set(key, cur);
  }
  return [...m.values()].sort((a, b) => a.key.localeCompare(b.key));
}

function shouldUseWeekly(rows: Row[], col: string): boolean {
  if (rows.length < 2) return false;
  const keys = rows.map((r) => String(r[col])).sort();
  const span = (parseIsoDay(keys[keys.length - 1])!.getTime() - parseIsoDay(keys[0])!.getTime()) / 86400000;
  return span > 62;
}

export interface OverviewCharts {
  granularity: "day" | "week";
  messages: TimePoint[];
  registrations: TimePoint[];
  conversionTrend: { key: string; cohort: number; converted: number; rate: number }[];
  delivery: { delivered: number; failed: number; pending: number };
  failureReasons: { reason: string; count: number }[];
  segments: { segment: SegmentKey; count: number }[];
  unmatchedRegistrations: number;
  messagesBeforeConversion: { bucket: string; count: number }[];
  daysToRegistration: { bucket: string; count: number }[];
}

export async function getOverviewCharts(dataset: Dataset, f: Filters, s: AppSettings): Promise<OverviewCharts> {
  const db = await getDb();
  const mw = messageWhere(dataset, f);
  const del = deliveredCond(s);

  const msgRows = (
    await db.execute(sql`
      SELECT ${IST_DAY("m.sent_at")} AS day,
        count(*) FILTER (WHERE ${del})::int AS delivered,
        count(*) FILTER (WHERE m.status = 'failed')::int AS failed,
        count(*) FILTER (WHERE NOT (${del}) AND m.status <> 'failed')::int AS pending
      FROM messages m JOIN contacts c ON c.id = m.contact_id
      WHERE ${mw} AND m.sent_at IS NOT NULL GROUP BY 1`)
  ).rows as Row[];

  const regRows = (
    await db.execute(sql`
      SELECT ${IST_DAY("r.registration_date")} AS day,
        count(*) FILTER (WHERE r.attribution_type IN ('confirmed','probable'))::int AS attributed,
        count(*) FILTER (WHERE r.attribution_type = 'ambiguous')::int AS ambiguous,
        count(*) FILTER (WHERE r.attribution_type = 'unattributed')::int AS unattributed
      FROM registrations r LEFT JOIN contacts c ON c.id = r.contact_id
      WHERE ${registrationWhere(dataset, f)} AND r.registration_date IS NOT NULL GROUP BY 1`)
  ).rows as Row[];

  const weekly = shouldUseWeekly([...msgRows, ...regRows], "day");
  const conversionCond = f.campaignIds
    ? sql`EXISTS (SELECT 1 FROM registrations r WHERE r.contact_id = c.id AND r.attribution_type IN ('confirmed','probable') AND r.attributed_campaign_id IN ${idList(f.campaignIds)})`
    : sql`(c.converted AND (c.registration_date IS NULL
        OR (c.registration_date AT TIME ZONE 'UTC' + interval '330 minutes')::date >= (fm.first_del AT TIME ZONE 'UTC' + interval '330 minutes')::date))`;

  const cohortRows = (
    await db.execute(sql`
      WITH fm AS (
        SELECT m.contact_id, min(m.sent_at) AS first_del
        FROM messages m JOIN contacts c ON c.id = m.contact_id
        WHERE ${mw} AND ${del} AND m.sent_at IS NOT NULL GROUP BY m.contact_id
      )
      SELECT ${IST_DAY("fm.first_del")} AS day, count(*)::int AS cohort,
        count(*) FILTER (WHERE ${conversionCond})::int AS converted
      FROM fm JOIN contacts c ON c.id = fm.contact_id GROUP BY 1`)
  ).rows as Row[];

  const [dl] = (
    await db.execute(sql`
      SELECT count(*) FILTER (WHERE ${del})::int AS delivered,
        count(*) FILTER (WHERE m.status = 'failed')::int AS failed,
        count(*) FILTER (WHERE NOT (${del}) AND m.status <> 'failed')::int AS pending
      FROM messages m JOIN contacts c ON c.id = m.contact_id WHERE ${mw}`)
  ).rows as Row[];

  const reasons = (
    await db.execute(sql`
      SELECT coalesce(nullif(trim(m.failure_reason), ''), 'Reason not reported') AS reason, count(*)::int AS count
      FROM messages m JOIN contacts c ON c.id = m.contact_id
      WHERE ${mw} AND m.status = 'failed' GROUP BY 1 ORDER BY 2 DESC LIMIT 6`)
  ).rows as Row[];

  // Segment distribution: deduplicated contacts. With filters, contacts messaged in scope.
  const scoped = f.campaignIds || f.from || f.toExclusive;
  const segRows = (
    scoped
      ? await db.execute(sql`
          SELECT c.segment, count(DISTINCT c.id)::int AS count
          FROM messages m JOIN contacts c ON c.id = m.contact_id WHERE ${mw} GROUP BY c.segment`)
      : await db.execute(sql`
          SELECT c.segment, count(*)::int AS count FROM contacts c
          WHERE c.dataset = ${dataset} ${f.segment ? sql`AND c.segment = ${f.segment}` : sql``} GROUP BY c.segment`)
  ).rows as Row[];
  const segMap = new Map(segRows.map((r) => [String(r.segment), n(r.count)]));

  const [unm] = (
    await db.execute(sql`
      SELECT count(*)::int AS n FROM registrations
      WHERE dataset = ${dataset} AND contact_id IS NULL AND match_status <> 'no_match'`)
  ).rows as Row[];

  const conv = (
    await db.execute(sql`
      WITH fm AS (
        SELECT m.contact_id, min(m.sent_at) FILTER (WHERE ${del}) AS first_del
        FROM messages m JOIN contacts c ON c.id = m.contact_id WHERE ${mw} GROUP BY m.contact_id
      )
      SELECT c.messages_before_conversion AS mbc,
        CASE WHEN c.registration_date IS NULL OR fm.first_del IS NULL THEN NULL
          ELSE ((c.registration_date AT TIME ZONE 'UTC' + interval '330 minutes')::date
              - (fm.first_del AT TIME ZONE 'UTC' + interval '330 minutes')::date) END AS days
      FROM fm JOIN contacts c ON c.id = fm.contact_id
      WHERE ${f.campaignIds ? conversionCond : sql`c.converted`}`)
  ).rows as Row[];

  const mbcBuckets = ["0", "1", "2", "3", "4", "5+"];
  const mbc = new Map(mbcBuckets.map((b) => [b, 0]));
  const dayBuckets = ["Before first message", "Same day", "1–3 days", "4–7 days", "8–14 days", "15–30 days", "31+ days"];
  const dtr = new Map(dayBuckets.map((b) => [b, 0]));
  for (const r of conv) {
    if (r.mbc !== null && r.mbc !== undefined) {
      const v = n(r.mbc);
      const b = v >= 5 ? "5+" : String(v);
      mbc.set(b, (mbc.get(b) ?? 0) + 1);
    }
    if (r.days !== null && r.days !== undefined) {
      const d = n(r.days);
      const b = d < 0 ? dayBuckets[0] : d === 0 ? dayBuckets[1] : d <= 3 ? dayBuckets[2] : d <= 7 ? dayBuckets[3] : d <= 14 ? dayBuckets[4] : d <= 30 ? dayBuckets[5] : dayBuckets[6];
      dtr.set(b, (dtr.get(b) ?? 0) + 1);
    }
  }

  const cohorts = bucket(cohortRows, "day", ["cohort", "converted"], true).map((p) => ({
    key: p.key,
    cohort: p.cohort as number,
    converted: p.converted as number,
    rate: (p.cohort as number) ? (p.converted as number) / (p.cohort as number) : 0,
  }));

  return {
    granularity: weekly ? "week" : "day",
    messages: bucket(msgRows, "day", ["delivered", "failed", "pending"], weekly),
    registrations: bucket(regRows, "day", ["attributed", "ambiguous", "unattributed"], weekly),
    conversionTrend: cohorts.slice(-16),
    delivery: { delivered: n(dl?.delivered), failed: n(dl?.failed), pending: n(dl?.pending) },
    failureReasons: reasons.map((r) => ({ reason: String(r.reason), count: n(r.count) })),
    segments: SEGMENTS.map((sg) => ({ segment: sg, count: segMap.get(sg) ?? 0 })),
    unmatchedRegistrations: n(unm?.n),
    messagesBeforeConversion: mbcBuckets.map((b) => ({ bucket: b, count: mbc.get(b) ?? 0 })),
    daysToRegistration: dayBuckets.map((b) => ({ bucket: b, count: dtr.get(b) ?? 0 })),
  };
}

export async function datasetIsEmpty(dataset: Dataset): Promise<boolean> {
  const db = await getDb();
  const [r] = (
    await db.execute(sql`
      SELECT (SELECT count(*) FROM messages WHERE dataset = ${dataset})::int AS m,
             (SELECT count(*) FROM registrations WHERE dataset = ${dataset})::int AS r`)
  ).rows as Row[];
  return n(r?.m) + n(r?.r) === 0;
}
