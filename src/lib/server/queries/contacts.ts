import "server-only";
import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Dataset, PriorityTier, SegmentKey } from "@/lib/shared/constants";
import { getDb, schema } from "../db";

export interface ContactListParams {
  q?: string | null;
  segment?: SegmentKey | null;
  segments?: SegmentKey[];
  campaignId?: string | null;
  tier?: PriorityTier | "eligible" | null;
  assigned?: string | null; // "me" | "unassigned" | userId
  due?: boolean;
  userId?: string;
  sort?: string | null;
  dir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
}

const SORTS = {
  name: schema.contacts.name,
  score: schema.contacts.priorityScore,
  delivered: schema.contacts.deliveredCount,
  messages: schema.contacts.messageCount,
  last: schema.contacts.lastMessageAt,
  registered: schema.contacts.registrationDate,
  activity: schema.contacts.lastActivityAt,
  followup: schema.contacts.nextFollowUpAt,
  optout: schema.contacts.optedOutAt,
} as const;

export type ContactSort = keyof typeof SORTS;

export function contactConditions(dataset: Dataset, p: ContactListParams): SQL[] {
  const c = schema.contacts;
  const conds: SQL[] = [eq(c.dataset, dataset)];
  if (p.segment) conds.push(eq(c.segment, p.segment));
  if (p.segments?.length) conds.push(inArray(c.segment, p.segments));
  if (p.tier === "eligible") conds.push(sql`${c.priorityTier} <> 'not_eligible'`);
  else if (p.tier) conds.push(eq(c.priorityTier, p.tier));
  if (p.assigned === "me" && p.userId) conds.push(eq(c.assignedTo, p.userId));
  else if (p.assigned === "unassigned") conds.push(sql`${c.assignedTo} IS NULL`);
  else if (p.assigned && /^[0-9a-f-]{36}$/i.test(p.assigned)) conds.push(eq(c.assignedTo, p.assigned));
  if (p.due) conds.push(sql`${c.nextFollowUpAt} IS NOT NULL AND ${c.nextFollowUpAt} <= now()`);
  if (p.campaignId) {
    conds.push(sql`EXISTS (SELECT 1 FROM messages m WHERE m.contact_id = ${c.id} AND m.campaign_id = ${p.campaignId})`);
  }
  const q = p.q?.trim();
  if (q) {
    const digits = q.replace(/\D/g, "");
    if (digits.length >= 4) conds.push(sql`${c.phoneKey} LIKE ${"%" + digits + "%"}`);
    else conds.push(sql`(${c.name} ILIKE ${"%" + q + "%"} OR ${c.altNames}::text ILIKE ${"%" + q + "%"})`);
  }
  return conds;
}

export async function listContacts(dataset: Dataset, p: ContactListParams) {
  const db = await getDb();
  const c = schema.contacts;
  const k = schema.campaigns;
  const u = alias(schema.users, "assignee");
  const conds = contactConditions(dataset, p);
  const pageSize = Math.min(Math.max(p.pageSize ?? 25, 10), 200);
  const page = Math.max(p.page ?? 1, 1);
  const sortCol = SORTS[(p.sort as ContactSort) ?? "activity"] ?? SORTS.activity;
  const order = p.dir === "asc" ? sql`${sortCol} ASC NULLS LAST` : sql`${sortCol} DESC NULLS LAST`;

  const rows = await db
    .select({
      id: c.id,
      name: c.name,
      phoneKey: c.phoneKey,
      phoneValid: c.phoneValid,
      segment: c.segment,
      segmentReason: c.segmentReason,
      messageCount: c.messageCount,
      deliveredCount: c.deliveredCount,
      failedCount: c.failedCount,
      engagementCount: c.engagementCount,
      lastMessageAt: c.lastMessageAt,
      registrationDate: c.registrationDate,
      messagesBeforeConversion: c.messagesBeforeConversion,
      converted: c.converted,
      optedOut: c.optedOut,
      optedOutAt: c.optedOutAt,
      optOutSource: c.optOutSource,
      priorityTier: c.priorityTier,
      priorityScore: c.priorityScore,
      priorityReason: c.priorityReason,
      nextAction: c.nextAction,
      nextFollowUpAt: c.nextFollowUpAt,
      lastCallOutcome: c.lastCallOutcome,
      lastCallAt: c.lastCallAt,
      callAttempts: c.callAttempts,
      matchConfidence: c.matchConfidence,
      assignedTo: c.assignedTo,
      assigneeName: u.name,
      campaignId: k.id,
      campaignName: k.name,
      influencer: k.influencer,
      broker: k.broker,
    })
    .from(c)
    .leftJoin(k, eq(k.id, c.primaryCampaignId))
    .leftJoin(u, eq(u.id, c.assignedTo))
    .where(and(...conds))
    .orderBy(order, asc(c.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(c)
    .where(and(...conds));
  return { rows, total, page, pageSize };
}

export type ContactListRow = Awaited<ReturnType<typeof listContacts>>["rows"][number];

/** For converted lists: the registration that converted each contact (+ attributed campaign). */
export async function conversionDetails(contactIds: string[]) {
  if (!contactIds.length) return new Map<string, { broker: string | null; attributionType: string; campaignName: string | null; influencer: string | null; accountStatus: string | null }>();
  const db = await getDb();
  const r = schema.registrations;
  const k = schema.campaigns;
  const rows = await db
    .select({
      contactId: r.contactId,
      broker: r.broker,
      attributionType: r.attributionType,
      campaignName: k.name,
      influencer: k.influencer,
      accountStatus: r.accountStatus,
      date: r.registrationDate,
    })
    .from(r)
    .leftJoin(k, eq(k.id, r.attributedCampaignId))
    .where(inArray(r.contactId, contactIds))
    .orderBy(asc(r.registrationDate));
  const m = new Map<string, (typeof rows)[number]>();
  for (const row of rows) if (row.contactId && !m.has(row.contactId)) m.set(row.contactId, row);
  return m;
}

export async function segmentCounts(dataset: Dataset, campaignId?: string | null) {
  const db = await getDb();
  const rows = campaignId
    ? (
        await db.execute(sql`
          SELECT c.segment, count(DISTINCT c.id)::int AS n FROM contacts c
          JOIN messages m ON m.contact_id = c.id
          WHERE c.dataset = ${dataset} AND m.campaign_id = ${campaignId} GROUP BY c.segment`)
      ).rows
    : (await db.execute(sql`SELECT segment, count(*)::int AS n FROM contacts WHERE dataset = ${dataset} GROUP BY segment`)).rows;
  return new Map((rows as Record<string, unknown>[]).map((r) => [String(r.segment), Number(r.n)]));
}

export async function tierCounts(dataset: Dataset) {
  const db = await getDb();
  const rows = (
    await db.execute(sql`
      SELECT priority_tier AS tier, count(*)::int AS n,
        count(*) FILTER (WHERE next_follow_up_at IS NOT NULL AND next_follow_up_at <= now())::int AS due,
        count(*) FILTER (WHERE assigned_to IS NULL AND priority_tier <> 'not_eligible')::int AS unassigned
      FROM contacts WHERE dataset = ${dataset} GROUP BY priority_tier`)
  ).rows as Record<string, unknown>[];
  const out = { high: 0, medium: 0, low: 0, not_eligible: 0, due: 0, unassigned: 0 };
  for (const r of rows) {
    out[String(r.tier) as PriorityTier] = Number(r.n);
    out.due += Number(r.due);
    out.unassigned += Number(r.unassigned);
  }
  return out;
}

export async function listUsers() {
  const db = await getDb();
  return db
    .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email, role: schema.users.role, active: schema.users.active, lastLoginAt: schema.users.lastLoginAt })
    .from(schema.users)
    .orderBy(schema.users.name);
}

export async function getContactDetail(dataset: Dataset, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const db = await getDb();
  const [contact] = await db
    .select()
    .from(schema.contacts)
    .where(and(eq(schema.contacts.id, id), eq(schema.contacts.dataset, dataset)))
    .limit(1);
  if (!contact) return null;

  const [messages, events, regs, calls, notes, reviews, users] = await Promise.all([
    db
      .select({
        id: schema.messages.id,
        sentAt: schema.messages.sentAt,
        status: schema.messages.status,
        rawStatus: schema.messages.rawStatus,
        deliveredAt: schema.messages.deliveredAt,
        readAt: schema.messages.readAt,
        failedAt: schema.messages.failedAt,
        failureReason: schema.messages.failureReason,
        template: schema.messages.template,
        externalId: schema.messages.externalId,
        campaignId: schema.messages.campaignId,
        campaignName: schema.campaigns.name,
        influencer: schema.campaigns.influencer,
        broker: schema.campaigns.broker,
        referralLink: schema.campaigns.referralLink,
        sourceImport: schema.imports.fileName,
      })
      .from(schema.messages)
      .leftJoin(schema.campaigns, eq(schema.campaigns.id, schema.messages.campaignId))
      .leftJoin(schema.imports, eq(schema.imports.id, schema.messages.sourceImportId))
      .where(eq(schema.messages.contactId, id))
      .orderBy(desc(schema.messages.sentAt)),
    db
      .select({ type: schema.engagementEvents.type, occurredAt: schema.engagementEvents.occurredAt, detail: schema.engagementEvents.detail, campaignName: schema.campaigns.name })
      .from(schema.engagementEvents)
      .leftJoin(schema.campaigns, eq(schema.campaigns.id, schema.engagementEvents.campaignId))
      .where(eq(schema.engagementEvents.contactId, id)),
    db
      .select({
        id: schema.registrations.id,
        broker: schema.registrations.broker,
        registrationDate: schema.registrations.registrationDate,
        importedAt: schema.registrations.importedAt,
        accountStatus: schema.registrations.accountStatus,
        statusCategory: schema.registrations.statusCategory,
        referralCode: schema.registrations.referralCode,
        externalId: schema.registrations.externalId,
        name: schema.registrations.name,
        matchMethod: schema.registrations.matchMethod,
        matchConfidence: schema.registrations.matchConfidence,
        attributionType: schema.registrations.attributionType,
        attributionReason: schema.registrations.attributionReason,
        attributedCampaign: schema.campaigns.name,
        sourceImport: schema.imports.fileName,
      })
      .from(schema.registrations)
      .leftJoin(schema.campaigns, eq(schema.campaigns.id, schema.registrations.attributedCampaignId))
      .leftJoin(schema.imports, eq(schema.imports.id, schema.registrations.sourceImportId))
      .where(eq(schema.registrations.contactId, id)),
    db
      .select({
        id: schema.callLogs.id,
        outcome: schema.callLogs.outcome,
        notes: schema.callLogs.notes,
        calledAt: schema.callLogs.calledAt,
        followUpAt: schema.callLogs.followUpAt,
        userName: schema.users.name,
      })
      .from(schema.callLogs)
      .leftJoin(schema.users, eq(schema.users.id, schema.callLogs.userId))
      .where(eq(schema.callLogs.contactId, id))
      .orderBy(desc(schema.callLogs.calledAt)),
    db
      .select({ id: schema.contactNotes.id, body: schema.contactNotes.body, createdAt: schema.contactNotes.createdAt, userName: schema.users.name })
      .from(schema.contactNotes)
      .leftJoin(schema.users, eq(schema.users.id, schema.contactNotes.userId))
      .where(eq(schema.contactNotes.contactId, id))
      .orderBy(desc(schema.contactNotes.createdAt)),
    db
      .select()
      .from(schema.reviewItems)
      .where(
        and(
          eq(schema.reviewItems.dataset, dataset),
          sql`(${schema.reviewItems.contactId} = ${id} OR ${schema.reviewItems.candidateContactIds} @> ${JSON.stringify([id])}::jsonb)`,
        ),
      ),
    listUsers(),
  ]);
  return { contact, messages, events, regs, calls, notes, reviews, users };
}

export type ContactDetail = NonNullable<Awaited<ReturnType<typeof getContactDetail>>>;

// ---------------------------------------------------------------------------
// Review queue (segment F)
// ---------------------------------------------------------------------------

export async function listReviewItems(dataset: Dataset, status: "open" | "closed", page = 1, pageSize = 25) {
  const db = await getDb();
  const ri = schema.reviewItems;
  const r = schema.registrations;
  const cond = and(eq(ri.dataset, dataset), status === "open" ? eq(ri.status, "open") : sql`${ri.status} <> 'open'`);
  const rows = await db
    .select({
      id: ri.id,
      kind: ri.kind,
      blocking: ri.blocking,
      title: ri.title,
      status: ri.status,
      resolution: ri.resolution,
      resolvedAt: ri.resolvedAt,
      createdAt: ri.createdAt,
      contactId: ri.contactId,
      candidateContactIds: ri.candidateContactIds,
      registrationId: ri.registrationId,
      regName: r.name,
      regPhoneKey: r.phoneKey,
      regPhoneOriginal: r.phoneOriginal,
      regBroker: r.broker,
      regDate: r.registrationDate,
      regStatus: r.accountStatus,
      regExternalId: r.externalId,
    })
    .from(ri)
    .leftJoin(r, eq(r.id, ri.registrationId))
    .where(cond)
    .orderBy(desc(ri.blocking), desc(ri.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(ri).where(cond);
  const candIds = [...new Set(rows.flatMap((x) => [...(x.candidateContactIds ?? []), ...(x.contactId ? [x.contactId] : [])]))];
  const cands = candIds.length
    ? await db
        .select({ id: schema.contacts.id, name: schema.contacts.name, phoneKey: schema.contacts.phoneKey, deliveredCount: schema.contacts.deliveredCount, segment: schema.contacts.segment })
        .from(schema.contacts)
        .where(inArray(schema.contacts.id, candIds))
    : [];
  return { rows, total, page, pageSize, contacts: new Map(cands.map((c) => [c.id, c])) };
}

export async function reviewKindCounts(dataset: Dataset) {
  const db = await getDb();
  const rows = (
    await db.execute(sql`SELECT kind, count(*)::int AS n FROM review_items WHERE dataset = ${dataset} AND status = 'open' GROUP BY kind`)
  ).rows as Record<string, unknown>[];
  return new Map(rows.map((r) => [String(r.kind), Number(r.n)]));
}
