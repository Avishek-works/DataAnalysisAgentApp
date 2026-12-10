import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { attributeRegistration, type AttributionCampaign } from "@/lib/domain/attribution";
import { istDayStart } from "@/lib/domain/dates";
import { explainSegment } from "@/lib/domain/explain";
import { scoreContact, type CallFact } from "@/lib/domain/scoring";
import { classifyContact, engagementCount, type ContactFacts } from "@/lib/domain/segmentation";
import type { AppSettings } from "@/lib/domain/settings";
import { namesConflict, normalizeCode, normalizeName } from "@/lib/domain/values";
import {

  type AttributionType,
  type CallOutcome,
  type Dataset,

  type RegStatusCategory,
  type ReviewKind,
} from "@/lib/shared/constants";
import { getDb, schema, type Db } from "../db";
import { getSettings } from "../settings";

interface DesiredReview {
  autoKey: string;
  kind: ReviewKind;
  blocking: boolean;
  registrationId: string | null;
  contactId: string | null;
  candidateContactIds: string[];
  title: string;
  details: Record<string, unknown>;
}

export interface RecomputeStats {
  contacts: number;
  registrations: number;
  ms: number;
}

const BATCH = 1000;

function isDelivered(status: string, s: AppSettings): boolean {
  return status === "delivered" || status === "read" || (s.countSentAsDelivered && status === "sent");
}

async function bulkUpdate(db: Db, table: "contacts" | "registrations", cols: Record<string, string>, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const colDefs = Object.entries(cols)
    .map(([c, t]) => `${c} ${t}`)
    .join(", ");
  const sets = Object.keys(cols)
    .filter((c) => c !== "id")
    .map((c) => `${c} = r.${c}`)
    .join(", ");
  for (let i = 0; i < rows.length; i += BATCH) {
    const part = rows.slice(i, i + BATCH);
    // Table/column names are internal constants; row data travels as one bound JSON parameter.
    await db.execute(
      sql`UPDATE ${sql.raw(table)} AS t SET ${sql.raw(sets)}, updated_at = now() FROM jsonb_to_recordset(${JSON.stringify(part)}::jsonb) AS r(${sql.raw(colDefs)}) WHERE t.id = r.id`,
    );
  }
}

/**
 * Re-derive every computed field for a dataset from the stored records:
 * registration matching, attribution, contact aggregates, segments,
 * explanations, calling priority and the review queue. Idempotent.
 */
export async function recompute(dataset: Dataset): Promise<RecomputeStats> {
  const started = Date.now();
  const db = await getDb();
  const s = await getSettings();
  const now = new Date();

  const [campaigns, contacts, msgs, events, regs, calls, reviews, lastBroker] = await Promise.all([
    db.select().from(schema.campaigns).where(eq(schema.campaigns.dataset, dataset)),
    db
      .select({
        id: schema.contacts.id,
        name: schema.contacts.name,
        altNames: schema.contacts.altNames,
        phoneKey: schema.contacts.phoneKey,
        phoneOriginal: schema.contacts.phoneOriginal,
        phoneValid: schema.contacts.phoneValid,
        optedOut: schema.contacts.optedOut,
        optedOutAt: schema.contacts.optedOutAt,
        optOutSource: schema.contacts.optOutSource,
        verifiedConverted: schema.contacts.verifiedConverted,
        verifiedConvertedAt: schema.contacts.verifiedConvertedAt,
        nextFollowUpAt: schema.contacts.nextFollowUpAt,
        createdAt: schema.contacts.createdAt,
      })
      .from(schema.contacts)
      .where(eq(schema.contacts.dataset, dataset)),
    db
      .select({
        contactId: schema.messages.contactId,
        campaignId: schema.messages.campaignId,
        sentAt: schema.messages.sentAt,
        status: schema.messages.status,
        failureReason: schema.messages.failureReason,
        template: schema.messages.template,
      })
      .from(schema.messages)
      .where(eq(schema.messages.dataset, dataset)),
    db
      .select({ contactId: schema.engagementEvents.contactId, type: schema.engagementEvents.type, occurredAt: schema.engagementEvents.occurredAt })
      .from(schema.engagementEvents)
      .where(eq(schema.engagementEvents.dataset, dataset)),
    db.select().from(schema.registrations).where(eq(schema.registrations.dataset, dataset)),
    db
      .select({
        contactId: schema.callLogs.contactId,
        outcome: schema.callLogs.outcome,
        calledAt: schema.callLogs.calledAt,
        followUpAt: schema.callLogs.followUpAt,
      })
      .from(schema.callLogs)
      .where(eq(schema.callLogs.dataset, dataset))
      .orderBy(desc(schema.callLogs.calledAt)),
    db.select().from(schema.reviewItems).where(eq(schema.reviewItems.dataset, dataset)),
    db
      .select({ at: sql<Date | null>`max(${schema.imports.completedAt})` })
      .from(schema.imports)
      .where(
        and(eq(schema.imports.dataset, dataset), eq(schema.imports.reportType, "registration"), eq(schema.imports.status, "completed")),
      ),
  ]);

  const latestBrokerImportAt = lastBroker[0]?.at ? new Date(lastBroker[0].at) : null;
  const campaignById = new Map(campaigns.map((c) => [c.id, c]));
  const contactById = new Map(contacts.map((c) => [c.id, c]));
  const contactByPhone = new Map(contacts.filter((c) => c.phoneValid).map((c) => [c.phoneKey, c]));
  const contactsByName = new Map<string, string[]>();
  for (const c of contacts) {
    for (const n of [c.name, ...(c.altNames ?? [])]) {
      const k = normalizeName(n);
      if (!k || k.split(" ").length < 2) continue; // single first names are too weak even as a hint
      const arr = contactsByName.get(k) ?? [];
      if (!arr.includes(c.id)) arr.push(c.id);
      contactsByName.set(k, arr);
    }
  }

  // ---- messages per contact ----
  const msgsByContact = new Map<string, typeof msgs>();
  for (const m of msgs) {
    const arr = msgsByContact.get(m.contactId) ?? [];
    arr.push(m);
    msgsByContact.set(m.contactId, arr);
  }

  // ---- registration matching ----
  const desired = new Map<string, DesiredReview>();
  const addReview = (r: DesiredReview) => desired.set(r.autoKey, r);
  const extGroups = new Map<string, typeof regs>();
  for (const r of regs) {
    if (!r.externalId) continue;
    const k = `${normalizeCode(r.broker) ?? ""}:${r.externalId.toLowerCase()}`;
    const arr = extGroups.get(k) ?? [];
    arr.push(r);
    extGroups.set(k, arr);
  }

  interface RegResult {
    id: string;
    contact_id: string | null;
    match_method: string | null;
    match_confidence: string;
    match_status: string;
    attribution_type: AttributionType;
    attributed_campaign_id: string | null;
    candidate_campaign_ids: string[];
    attribution_reason: string;
  }
  const regResults: RegResult[] = [];
  const regsByContact = new Map<string, (typeof regs)[number][]>();
  const regView = new Map<string, RegResult>();

  for (const r of regs) {
    let contactId: string | null = null;
    let method: string | null = null;
    let confidence = "none";
    let status = "unmatched";
    const label = r.name ?? r.externalId ?? "registration";

    if (r.manualNoMatch) {
      status = "no_match";
    } else if (r.manualContactId && contactById.has(r.manualContactId)) {
      contactId = r.manualContactId;
      method = "manual";
      confidence = "high";
      status = "matched";
    } else if (r.phoneValid && r.phoneKey && contactByPhone.has(r.phoneKey)) {
      const c = contactByPhone.get(r.phoneKey)!;
      contactId = c.id;
      method = "phone";
      status = "matched";
      const conflict = namesConflict(r.name, c.name) && !(c.altNames ?? []).some((a) => !namesConflict(r.name, a));
      confidence = conflict ? "medium" : "high";
      if (conflict) {
        addReview({
          autoKey: `name_conflict:${r.id}`,
          kind: "name_conflict",
          blocking: false,
          registrationId: r.id,
          contactId: c.id,
          candidateContactIds: [c.id],
          title: `Broker name "${r.name}" differs from WhatsApp name "${c.name}" for the same mobile number`,
          details: { registrationName: r.name, contactName: c.name, broker: r.broker },
        });
      }
    } else {
      // platform identifier seen with a phone-matched sibling row
      const group = r.externalId ? extGroups.get(`${normalizeCode(r.broker) ?? ""}:${r.externalId.toLowerCase()}`) ?? [] : [];
      const sibling = group.find((g) => g.id !== r.id && g.phoneValid && g.phoneKey && contactByPhone.has(g.phoneKey));
      if (sibling) {
        contactId = contactByPhone.get(sibling.phoneKey!)!.id;
        method = "platform_id";
        confidence = "high";
        status = "matched";
      } else if (!r.phoneValid) {
        const nameKey = normalizeName(r.name);
        const candidates = nameKey ? contactsByName.get(nameKey) ?? [] : [];
        if (candidates.length) {
          status = "review";
          confidence = "low";
          addReview({
            autoKey: `low_confidence_match:${r.id}`,
            kind: "low_confidence_match",
            blocking: true,
            registrationId: r.id,
            contactId: null,
            candidateContactIds: candidates.slice(0, 10),
            title: `${label}: no usable mobile number; ${candidates.length} WhatsApp contact${candidates.length > 1 ? "s share" : " shares"} the same name`,
            details: { name: r.name, broker: r.broker, phoneOriginal: r.phoneOriginal ? "present (invalid)" : "missing" },
          });
        } else {
          addReview({
            autoKey: `missing_phone:${r.id}`,
            kind: "missing_phone",
            blocking: false,
            registrationId: r.id,
            contactId: null,
            candidateContactIds: [],
            title: `${label}: ${r.phoneOriginal ? "invalid" : "no"} mobile number in the broker report – cannot be linked automatically`,
            details: { name: r.name, broker: r.broker },
          });
        }
      } else {
        addReview({
          autoKey: `unmatched_registration:${r.id}`,
          kind: "unmatched_registration",
          blocking: false,
          registrationId: r.id,
          contactId: null,
          candidateContactIds: [],
          title: `${label}: registered on ${r.broker ?? "the broker platform"} but the number is not in any WhatsApp report`,
          details: { name: r.name, broker: r.broker, registrationDate: r.registrationDate },
        });
      }
    }

    // attribution
    const cMsgs = contactId ? msgsByContact.get(contactId) ?? [] : [];
    const attr = attributeRegistration(
      {
        registrationDate: r.registrationDate,
        importedAt: r.importedAt,
        referralCode: r.referralCode,
        campaignRef: r.campaignRef,
        broker: r.broker,
        hasContact: Boolean(contactId),
        messages: cMsgs.map((m) => ({ campaignId: m.campaignId, sentAt: m.sentAt, delivered: isDelivered(m.status, s) })),
      },
      campaigns.map<AttributionCampaign>((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        referralCode: c.referralCode,
        referralLink: c.referralLink,
        broker: c.broker,
      })),
      s.attributionWindowDays,
    );
    const res: RegResult = {
      id: r.id,
      contact_id: contactId,
      match_method: method,
      match_confidence: confidence,
      match_status: status,
      attribution_type: attr.type,
      attributed_campaign_id: attr.campaignId,
      candidate_campaign_ids: attr.candidates,
      attribution_reason: attr.reason,
    };
    regResults.push(res);
    regView.set(r.id, res);
    if (contactId) {
      const arr = regsByContact.get(contactId) ?? [];
      arr.push(r);
      regsByContact.set(contactId, arr);
    }
  }

  // same platform identifier, different numbers
  for (const group of extGroups.values()) {
    const phones = new Set(group.filter((g) => g.phoneValid && g.phoneKey).map((g) => g.phoneKey));
    if (phones.size > 1) {
      for (const g of group) {
        addReview({
          autoKey: `identifier_conflict:${g.id}`,
          kind: "identifier_conflict",
          blocking: false,
          registrationId: g.id,
          contactId: regView.get(g.id)?.contact_id ?? null,
          candidateContactIds: [],
          title: `Client ID ${g.externalId} appears with ${phones.size} different mobile numbers`,
          details: { externalId: g.externalId, broker: g.broker },
        });
      }
    }
  }

  // blocking reviews that are still open (or newly raised) mark contacts as uncertain
  const existingByKey = new Map(reviews.map((r) => [r.autoKey, r]));
  const blockingContacts = new Map<string, string>();
  for (const d of desired.values()) {
    const ex = existingByKey.get(d.autoKey);
    if (!d.blocking || (ex && ex.status !== "open")) continue;
    for (const cid of d.candidateContactIds) blockingContacts.set(cid, d.title);
  }

  // ---- per-contact facts ----
  const eventsByContact = new Map<string, { clicks: number; replies: number; last: Date | null }>();
  for (const e of events) {
    const v = eventsByContact.get(e.contactId) ?? { clicks: 0, replies: 0, last: null };
    if (e.type === "click") v.clicks++;
    else if (e.type === "reply") v.replies++;
    if (e.occurredAt && (!v.last || e.occurredAt > v.last)) v.last = e.occurredAt;
    eventsByContact.set(e.contactId, v);
  }
  const callsByContact = new Map<string, CallFact[]>();
  for (const c of calls) {
    const arr = callsByContact.get(c.contactId) ?? [];
    arr.push({ outcome: c.outcome as CallOutcome, calledAt: c.calledAt, followUpAt: c.followUpAt });
    callsByContact.set(c.contactId, arr);
  }

  const contactRows: Record<string, unknown>[] = [];
  for (const c of contacts) {
    const ms = msgsByContact.get(c.id) ?? [];
    let delivered = 0,
      failed = 0,
      read = 0,
      pending = 0;
    let first: Date | null = null,
      last: Date | null = null,
      firstDel: Date | null = null,
      lastDel: Date | null = null,
      latest: (typeof ms)[number] | null = null;
    const campaignIds = new Set<string>();
    const deliveredCampaigns = new Set<string>();
    const reasons = new Map<string, number>();
    for (const m of ms) {
      const del = isDelivered(m.status, s);
      if (del) delivered++;
      else if (m.status === "failed") {
        failed++;
        if (m.failureReason) reasons.set(m.failureReason, (reasons.get(m.failureReason) ?? 0) + 1);
      } else pending++;
      if (m.status === "read") read++;
      if (m.campaignId) campaignIds.add(m.campaignId);
      if (del && m.campaignId) deliveredCampaigns.add(m.campaignId);
      if (m.sentAt) {
        if (!first || m.sentAt < first) first = m.sentAt;
        if (!last || m.sentAt > last) {
          last = m.sentAt;
          latest = m;
        }
        if (del) {
          if (!firstDel || m.sentAt < firstDel) firstDel = m.sentAt;
          if (!lastDel || m.sentAt > lastDel) lastDel = m.sentAt;
        }
      }
    }
    if (!latest && ms.length) latest = ms[ms.length - 1];

    const cRegs = (regsByContact.get(c.id) ?? []).slice().sort((a, b) => {
      const ta = a.registrationDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
      const tb = b.registrationDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
      return ta - tb;
    });
    const convReg = cRegs.find((r) => r.statusCategory === "complete" || r.statusCategory === "unknown") ?? null;
    const partial = cRegs.filter((r) => r.statusCategory === "partial").length;
    const rejected = cRegs.filter((r) => r.statusCategory === "rejected").length;
    const ev = eventsByContact.get(c.id) ?? { clicks: 0, replies: 0, last: null };

    const facts: ContactFacts = {
      optedOut: c.optedOut,
      phoneValid: c.phoneValid,
      converted: Boolean(convReg) || c.verifiedConverted,
      blockingReview: blockingContacts.has(c.id),
      messageCount: ms.length,
      deliveredCount: delivered,
      failedCount: failed,
      readCount: read,
      clicks: ev.clicks,
      replies: ev.replies,
      partialRegistrations: convReg ? 0 : partial,
      rejectedRegistrations: convReg ? 0 : rejected,
    };
    const segment = classifyContact(facts, s);

    let messagesBefore: number | null = null;
    if (convReg) {
      const regDay = convReg.registrationDate ? istDayStart(convReg.registrationDate).getTime() : null;
      messagesBefore = ms.filter(
        (m) => isDelivered(m.status, s) && (regDay === null || (m.sentAt && istDayStart(m.sentAt).getTime() <= regDay)),
      ).length;
    }
    const convView = convReg ? regView.get(convReg.id) : null;
    const campaignNames = [...(deliveredCampaigns.size ? deliveredCampaigns : campaignIds)]
      .map((id) => campaignById.get(id)?.name)
      .filter(Boolean) as string[];

    const reason = explainSegment({
      segment,
      facts,
      highPriorityMinDelivered: s.highPriorityMinDelivered,
      campaignNames,
      firstDeliveredAt: firstDel,
      lastDeliveredAt: lastDel,
      pendingCount: pending,
      registration: convReg
        ? {
            date: convReg.registrationDate,
            broker: convReg.broker,
            statusCategory: convReg.statusCategory as RegStatusCategory,
            accountStatus: convReg.accountStatus,
            attributionType: (convView?.attribution_type ?? "unattributed") as AttributionType,
            campaignName: convView?.attributed_campaign_id ? campaignById.get(convView.attributed_campaign_id)?.name ?? null : null,
            messagesBefore,
          }
        : null,
      verifiedConvertedAt: c.verifiedConvertedAt,
      latestBrokerImportAt,
      reviewTitle: blockingContacts.get(c.id) ?? null,
      optOutSource: c.optOutSource,
      optedOutAt: c.optedOutAt,
      phoneOriginal: c.phoneOriginal,
      failureReasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]).map(([r]) => r),
    });

    const cCalls = callsByContact.get(c.id) ?? [];
    const primaryCampaign = latest?.campaignId ? campaignById.get(latest.campaignId) : null;
    const score = scoreContact(
      {
        segment,
        deliveredCount: delivered,
        lastDeliveredAt: lastDel,
        clicks: ev.clicks,
        replies: ev.replies,
        partialRegistrations: facts.partialRegistrations,
        rejectedRegistrations: facts.rejectedRegistrations,
        campaignActive: primaryCampaign?.status === "active",
        calls: cCalls,
        nextFollowUpAt: c.nextFollowUpAt,
      },
      s,
      now,
    );

    const activity = [last, ev.last, cCalls[0]?.calledAt ?? null, convReg?.registrationDate ?? null].filter(Boolean) as Date[];
    contactRows.push({
      id: c.id,
      segment,
      segment_reason: reason,
      message_count: ms.length,
      delivered_count: delivered,
      failed_count: failed,
      read_count: read,
      engagement_count: engagementCount(facts, s),
      campaign_count: campaignIds.size,
      first_message_at: first?.toISOString() ?? null,
      last_message_at: last?.toISOString() ?? null,
      last_delivered_at: lastDel?.toISOString() ?? null,
      primary_campaign_id: latest?.campaignId ?? null,
      converted: facts.converted,
      registration_date: convReg?.registrationDate?.toISOString() ?? (c.verifiedConverted ? c.verifiedConvertedAt?.toISOString() ?? null : null),
      messages_before_conversion: messagesBefore,
      match_confidence: convView?.match_confidence ?? (blockingContacts.has(c.id) ? "low" : cRegs.length ? regView.get(cRegs[0].id)?.match_confidence ?? null : null),
      priority_tier: score.tier,
      priority_score: score.score,
      priority_reason: score.reason,
      next_action: score.nextAction,
      last_call_outcome: cCalls[0]?.outcome ?? null,
      last_call_at: cCalls[0]?.calledAt.toISOString() ?? null,
      call_attempts: cCalls.length,
      first_seen_at: (first && first < c.createdAt ? first : c.createdAt).toISOString(),
      last_activity_at: activity.length ? new Date(Math.max(...activity.map((d) => d.getTime()))).toISOString() : null,
    });
  }

  await bulkUpdate(
    db,
    "contacts",
    {
      id: "uuid",
      segment: "text",
      segment_reason: "text",
      message_count: "int",
      delivered_count: "int",
      failed_count: "int",
      read_count: "int",
      engagement_count: "int",
      campaign_count: "int",
      first_message_at: "timestamptz",
      last_message_at: "timestamptz",
      last_delivered_at: "timestamptz",
      primary_campaign_id: "uuid",
      converted: "boolean",
      registration_date: "timestamptz",
      messages_before_conversion: "int",
      match_confidence: "text",
      priority_tier: "text",
      priority_score: "int",
      priority_reason: "text",
      next_action: "text",
      last_call_outcome: "text",
      last_call_at: "timestamptz",
      call_attempts: "int",
      first_seen_at: "timestamptz",
      last_activity_at: "timestamptz",
    },
    contactRows,
  );

  await bulkUpdate(
    db,
    "registrations",
    {
      id: "uuid",
      contact_id: "uuid",
      match_method: "text",
      match_confidence: "text",
      match_status: "text",
      attribution_type: "text",
      attributed_campaign_id: "uuid",
      candidate_campaign_ids: "jsonb",
      attribution_reason: "text",
    },
    regResults as unknown as Record<string, unknown>[],
  );

  // ---- campaigns: dates & dominant template ----
  const perCampaign = new Map<string, { min: Date | null; max: Date | null; templates: Map<string, number> }>();
  for (const m of msgs) {
    if (!m.campaignId) continue;
    const v = perCampaign.get(m.campaignId) ?? { min: null, max: null, templates: new Map() };
    if (m.sentAt) {
      if (!v.min || m.sentAt < v.min) v.min = m.sentAt;
      if (!v.max || m.sentAt > v.max) v.max = m.sentAt;
    }
    if (m.template) v.templates.set(m.template, (v.templates.get(m.template) ?? 0) + 1);
    perCampaign.set(m.campaignId, v);
  }
  for (const c of campaigns) {
    const v = perCampaign.get(c.id);
    if (!v) continue;
    const top = [...v.templates.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const set: Partial<typeof schema.campaigns.$inferInsert> = {};
    if (!c.datesManual) {
      if (v.min?.getTime() !== c.startDate?.getTime()) set.startDate = v.min;
      if (v.max?.getTime() !== c.endDate?.getTime()) set.endDate = v.max;
    }
    if (!c.template && top) set.template = top;
    if (Object.keys(set).length) await db.update(schema.campaigns).set(set).where(eq(schema.campaigns.id, c.id));
  }

  // ---- review queue sync ----
  for (const d of desired.values()) {
    const ex = existingByKey.get(d.autoKey);
    if (!ex) {
      await db.insert(schema.reviewItems).values({ dataset, ...d }).onConflictDoNothing();
    } else if (ex.status === "open") {
      await db
        .update(schema.reviewItems)
        .set({ title: d.title, details: d.details, candidateContactIds: d.candidateContactIds, blocking: d.blocking, contactId: d.contactId })
        .where(eq(schema.reviewItems.id, ex.id));
    }
  }
  for (const ex of reviews) {
    if (ex.status === "open" && !desired.has(ex.autoKey)) {
      await db
        .update(schema.reviewItems)
        .set({ status: "resolved", resolution: "Cleared automatically – the condition no longer applies.", resolvedAt: now })
        .where(eq(schema.reviewItems.id, ex.id));
    }
  }

  return { contacts: contacts.length, registrations: regs.length, ms: Date.now() - started };
}
