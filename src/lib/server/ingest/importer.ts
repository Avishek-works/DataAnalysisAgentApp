import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Dataset, ReportType } from "@/lib/shared/constants";
import type { Mapping } from "@/lib/domain/fields";
import type { DateOrder } from "@/lib/domain/dates";
import { istDayKey } from "@/lib/domain/dates";
import type { PhoneResult } from "@/lib/domain/phone";
import {
  getterFor,
  messageDedupeKey,
  normalizeMessageRow,
  normalizeRegistrationRow,
  registrationDedupeKey,
  UNASSIGNED_CAMPAIGN,
  type MessageRowData,
  type NormalizedRow,
  type RegistrationRowData,
} from "@/lib/domain/rows";
import { namesConflict, shouldApplyStatus } from "@/lib/domain/values";
import type { MessageStatus } from "@/lib/shared/constants";
import { getDb, schema, type Tx } from "../db";
import { serializeRaw, type SheetTable } from "./parse";

export type RowStatus = "imported" | "updated" | "duplicate" | "invalid" | "review";

export interface RowOutcome {
  rowNumber: number;
  raw: Record<string, unknown>;
  status: RowStatus;
  issues: string[];
  entityType?: string;
  entityId?: string;
}

export interface ImportSummary {
  total: number;
  imported: number;
  updated: number;
  duplicate: number;
  invalid: number;
  review: number;
  blank: number;
}

const CHUNK = 500;

function chunks<T>(xs: T[], n = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

interface Ctx {
  tx: Tx;
  dataset: Dataset;
  importId: string;
  fileName: string;
}

// ---------------------------------------------------------------------------
// Shared upserts
// ---------------------------------------------------------------------------

async function upsertCampaigns(ctx: Ctx, rows: MessageRowData[]): Promise<Map<string, string>> {
  const byCode = new Map<string, typeof schema.campaigns.$inferInsert>();
  for (const r of rows) {
    const cur = byCode.get(r.campaignCode) ?? {
      dataset: ctx.dataset,
      code: r.campaignCode,
      name: r.campaignName ?? (r.campaignCode === UNASSIGNED_CAMPAIGN ? "Unassigned campaign" : r.campaignCode),
      sourceImportId: ctx.importId,
    };
    cur.influencer ??= r.influencer;
    cur.broker ??= r.broker;
    cur.referralLink ??= r.referralLink;
    cur.referralCode ??= r.referralCode;
    cur.template ??= r.template;
    byCode.set(r.campaignCode, cur);
  }
  const values = [...byCode.values()];
  const ids = new Map<string, string>();
  for (const part of chunks(values)) {
    await ctx.tx
      .insert(schema.campaigns)
      .values(part)
      .onConflictDoUpdate({
        target: [schema.campaigns.dataset, schema.campaigns.code],
        set: {
          influencer: sql`coalesce(${schema.campaigns.influencer}, excluded.influencer)`,
          broker: sql`coalesce(${schema.campaigns.broker}, excluded.broker)`,
          referralLink: sql`coalesce(${schema.campaigns.referralLink}, excluded.referral_link)`,
          referralCode: sql`coalesce(${schema.campaigns.referralCode}, excluded.referral_code)`,
          template: sql`coalesce(${schema.campaigns.template}, excluded.template)`,
          updatedAt: new Date(),
        },
      });
    const got = await ctx.tx
      .select({ id: schema.campaigns.id, code: schema.campaigns.code })
      .from(schema.campaigns)
      .where(and(eq(schema.campaigns.dataset, ctx.dataset), inArray(schema.campaigns.code, part.map((p) => p.code))));
    for (const g of got) ids.set(g.code, g.id);
  }
  return ids;
}

interface ContactRef {
  id: string;
  name: string | null;
  altNames: string[];
}

async function upsertContacts(ctx: Ctx, items: { phone: PhoneResult; name: string | null }[]): Promise<Map<string, ContactRef>> {
  const byKey = new Map<string, { phone: PhoneResult; names: Set<string> }>();
  for (const it of items) {
    if (!it.phone.key) continue;
    const cur = byKey.get(it.phone.key) ?? { phone: it.phone, names: new Set<string>() };
    if (it.name) cur.names.add(it.name);
    byKey.set(it.phone.key, cur);
  }
  const out = new Map<string, ContactRef>();
  for (const part of chunks([...byKey.entries()])) {
    await ctx.tx
      .insert(schema.contacts)
      .values(
        part.map(([key, v]) => ({
          dataset: ctx.dataset,
          phoneKey: key,
          phoneOriginal: v.phone.original || null,
          phoneValid: v.phone.valid,
          name: [...v.names][0] ?? null,
          sourceImportId: ctx.importId,
          segment: v.phone.valid ? "potential" : "delivery_failure",
        })),
      )
      .onConflictDoNothing();
    const got = await ctx.tx
      .select({ id: schema.contacts.id, phoneKey: schema.contacts.phoneKey, name: schema.contacts.name, altNames: schema.contacts.altNames })
      .from(schema.contacts)
      .where(and(eq(schema.contacts.dataset, ctx.dataset), inArray(schema.contacts.phoneKey, part.map(([k]) => k))));
    for (const g of got) {
      const incoming = [...(byKey.get(g.phoneKey)?.names ?? [])];
      let name = g.name;
      const alt = new Set(g.altNames ?? []);
      for (const n of incoming) {
        if (!name) name = n;
        else if (n !== name && namesConflict(n, name) && alt.size < 5) alt.add(n);
      }
      if (name !== g.name || alt.size !== (g.altNames ?? []).length) {
        await ctx.tx
          .update(schema.contacts)
          .set({ name, altNames: [...alt], updatedAt: new Date() })
          .where(eq(schema.contacts.id, g.id));
      }
      out.set(g.phoneKey, { id: g.id, name, altNames: [...alt] });
    }
  }
  return out;
}

async function applyOptOuts(ctx: Ctx, optOuts: Map<string, { reason: string; at: Date | null }>) {
  for (const [contactId, o] of optOuts) {
    await ctx.tx
      .update(schema.contacts)
      .set({
        optedOut: true,
        optedOutAt: o.at ?? new Date(),
        optOutSource: `${o.reason} (${ctx.fileName})`,
        updatedAt: new Date(),
      })
      .where(and(eq(schema.contacts.id, contactId), eq(schema.contacts.optedOut, false)));
  }
}

async function insertEngagement(ctx: Ctx, events: (typeof schema.engagementEvents.$inferInsert)[]) {
  for (const part of chunks(events)) {
    await ctx.tx.insert(schema.engagementEvents).values(part).onConflictDoNothing();
  }
}

function collectEngagement(
  ctx: Ctx,
  d: MessageRowData,
  msgKey: string,
  contactId: string,
  campaignId: string | null,
  messageId: string | null,
  out: (typeof schema.engagementEvents.$inferInsert)[],
) {
  const base = { dataset: ctx.dataset, contactId, campaignId, messageId, sourceImportId: ctx.importId };
  if (d.clicked.flag || d.status.engagement === "click") {
    out.push({ ...base, type: "click", dedupeKey: `click:${msgKey}`, occurredAt: d.clicked.at ?? d.readAt ?? d.sentAt, detail: null });
  }
  if (d.replied.flag || d.status.engagement === "reply") {
    out.push({ ...base, type: "reply", dedupeKey: `reply:${msgKey}`, occurredAt: d.replied.at ?? d.readAt ?? d.sentAt, detail: d.replied.text });
  }
}

function outcomeFor<T>(row: NormalizedRow<T>, base: RowOutcome, status: RowStatus, extra: string[] = []): RowOutcome {
  const st: RowStatus = status === "imported" && row.review ? "review" : status;
  return { ...base, status: st, issues: [...row.issues, ...extra] };
}

// ---------------------------------------------------------------------------
// WhatsApp sending report
// ---------------------------------------------------------------------------

async function importMessages(ctx: Ctx, table: SheetTable, mapping: Mapping, order: DateOrder): Promise<RowOutcome[]> {
  const norm = table.records.map((r) => ({ rec: r, n: normalizeMessageRow(getterFor(mapping, r.values), order, "message") }));
  const outcomes: RowOutcome[] = [];
  const valid = norm.filter((x) => !x.n.fatal);
  const campaignIds = await upsertCampaigns(ctx, valid.map((x) => x.n.data));
  const contactRefs = await upsertContacts(ctx, valid.map((x) => ({ phone: x.n.data.phone, name: x.n.data.name })));

  const seen = new Map<string, number>();
  const optOuts = new Map<string, { reason: string; at: Date | null }>();
  const events: (typeof schema.engagementEvents.$inferInsert)[] = [];

  for (const part of chunks(norm)) {
    const keys = part.filter((x) => !x.n.fatal).map((x) => messageDedupeKey(x.n.data));
    const existing = new Map<string, { id: string; status: MessageStatus }>();
    if (keys.length) {
      const got = await ctx.tx
        .select({ id: schema.messages.id, key: schema.messages.dedupeKey, status: schema.messages.status })
        .from(schema.messages)
        .where(and(eq(schema.messages.dataset, ctx.dataset), inArray(schema.messages.dedupeKey, keys)));
      for (const g of got) existing.set(g.key, { id: g.id, status: g.status as MessageStatus });
    }
    const inserts: (typeof schema.messages.$inferInsert)[] = [];
    const insertIdx: number[] = [];
    const pending: { idx: number; key: string; d: MessageRowData; contactId: string; campaignId: string | null }[] = [];

    for (const { rec, n } of part) {
      const base: RowOutcome = { rowNumber: rec.rowNumber, raw: serializeRaw(rec.values), status: "invalid", issues: [] };
      if (n.fatal) {
        outcomes.push({ ...base, status: "invalid", issues: [n.fatal, ...n.issues] });
        continue;
      }
      const d = n.data;
      const key = messageDedupeKey(d);
      const contact = contactRefs.get(d.phone.key as string)!;
      const campaignId = campaignIds.get(d.campaignCode) ?? null;
      if (d.optOut) optOuts.set(contact.id, { reason: d.optOutReason ?? "Opt-out", at: d.sentAt });

      if (seen.has(key)) {
        outcomes.push(outcomeFor(n, { ...base, entityType: "message" }, "duplicate", [`Duplicate of row ${seen.get(key)} in this file`]));
        continue;
      }
      seen.set(key, rec.rowNumber);
      const ex = existing.get(key);
      if (ex) {
        if (shouldApplyStatus(ex.status, d.status.status)) {
          await ctx.tx
            .update(schema.messages)
            .set({
              status: d.status.status,
              rawStatus: d.rawStatus,
              deliveredAt: sql`coalesce(${schema.messages.deliveredAt}, ${d.deliveredAt})`,
              readAt: sql`coalesce(${schema.messages.readAt}, ${d.readAt})`,
              failureReason: sql`coalesce(${schema.messages.failureReason}, ${d.failureReason})`,
              updatedAt: new Date(),
            })
            .where(eq(schema.messages.id, ex.id));
          outcomes.push(outcomeFor(n, { ...base, entityType: "message", entityId: ex.id }, "updated", ["Already imported – status updated"]));
        } else {
          outcomes.push(outcomeFor(n, { ...base, entityType: "message", entityId: ex.id }, "duplicate", ["Already imported"]));
        }
        collectEngagement(ctx, d, key, contact.id, campaignId, ex.id, events);
        continue;
      }
      insertIdx.push(outcomes.length);
      outcomes.push(outcomeFor(n, { ...base, entityType: "message" }, "imported"));
      pending.push({ idx: outcomes.length - 1, key, d, contactId: contact.id, campaignId });
      inserts.push({
        dataset: ctx.dataset,
        dedupeKey: key,
        externalId: d.messageId,
        contactId: contact.id,
        campaignId,
        sentAt: d.sentAt,
        status: d.status.status,
        rawStatus: d.rawStatus,
        deliveredAt: d.deliveredAt,
        readAt: d.readAt,
        failedAt: d.failedAt ?? (d.status.status === "failed" ? d.sentAt : null),
        failureReason: d.failureReason,
        template: d.template,
        sourceImportId: ctx.importId,
      });
    }
    if (inserts.length) {
      const ret = await ctx.tx
        .insert(schema.messages)
        .values(inserts)
        .returning({ id: schema.messages.id, key: schema.messages.dedupeKey });
      const idByKey = new Map(ret.map((r) => [r.key, r.id]));
      for (const p of pending) {
        const id = idByKey.get(p.key);
        outcomes[p.idx].entityId = id;
        collectEngagement(ctx, p.d, p.key, p.contactId, p.campaignId, id ?? null, events);
      }
    }
  }
  await insertEngagement(ctx, events);
  await applyOptOuts(ctx, optOuts);
  return outcomes;
}

// ---------------------------------------------------------------------------
// WhatsApp delivery / failure report
// ---------------------------------------------------------------------------

interface MsgState {
  id: string;
  contactId: string;
  campaignId: string | null;
  sentAt: Date | null;
  status: MessageStatus;
  externalId: string | null;
  dedupeKey: string;
  patch: Partial<typeof schema.messages.$inferInsert>;
  dirty: boolean;
}

async function importDelivery(ctx: Ctx, table: SheetTable, mapping: Mapping, order: DateOrder): Promise<RowOutcome[]> {
  const norm = table.records.map((r) => ({ rec: r, n: normalizeMessageRow(getterFor(mapping, r.values), order, "delivery") }));
  const valid = norm.filter((x) => !x.n.fatal);
  const outcomes: RowOutcome[] = [];

  const select = {
    id: schema.messages.id,
    contactId: schema.messages.contactId,
    campaignId: schema.messages.campaignId,
    sentAt: schema.messages.sentAt,
    status: schema.messages.status,
    externalId: schema.messages.externalId,
    dedupeKey: schema.messages.dedupeKey,
  };
  const toState = (m: Omit<MsgState, "patch" | "dirty" | "status"> & { status: string }): MsgState => ({
    ...m,
    status: m.status as MessageStatus,
    patch: {},
    dirty: false,
  });

  // 1. by message id
  const byExt = new Map<string, MsgState>();
  const ids = [...new Set(valid.map((x) => x.n.data.messageId).filter(Boolean) as string[])];
  for (const part of chunks(ids)) {
    const got = await ctx.tx
      .select(select)
      .from(schema.messages)
      .where(and(eq(schema.messages.dataset, ctx.dataset), inArray(schema.messages.externalId, part)));
    for (const g of got) if (g.externalId) byExt.set(g.externalId, toState(g));
  }

  // 2. by phone (+ timestamp) for the rest
  const phones = [...new Set(valid.filter((x) => !(x.n.data.messageId && byExt.has(x.n.data.messageId))).map((x) => x.n.data.phone.key).filter(Boolean) as string[])];
  const contactByPhone = new Map<string, string>();
  const msgsByContact = new Map<string, MsgState[]>();
  for (const part of chunks(phones)) {
    const cs = await ctx.tx
      .select({ id: schema.contacts.id, phoneKey: schema.contacts.phoneKey })
      .from(schema.contacts)
      .where(and(eq(schema.contacts.dataset, ctx.dataset), inArray(schema.contacts.phoneKey, part)));
    for (const c of cs) contactByPhone.set(c.phoneKey, c.id);
    if (cs.length) {
      const ms = await ctx.tx.select(select).from(schema.messages).where(inArray(schema.messages.contactId, cs.map((c) => c.id)));
      for (const m of ms) {
        const st = m.externalId && byExt.get(m.externalId) ? byExt.get(m.externalId)! : toState(m);
        const arr = msgsByContact.get(m.contactId) ?? [];
        arr.push(st);
        msgsByContact.set(m.contactId, arr);
      }
    }
  }

  const findByPhone = (d: MessageRowData): MsgState | null => {
    const cid = d.phone.key ? contactByPhone.get(d.phone.key) : undefined;
    if (!cid) return null;
    const list = msgsByContact.get(cid) ?? [];
    if (d.sentAt) {
      const t = d.sentAt.getTime();
      const sameMinute = list.filter((m) => m.sentAt && Math.abs(m.sentAt.getTime() - t) < 90_000);
      if (sameMinute.length === 1) return sameMinute[0];
      const sameDay = list.filter((m) => m.sentAt && istDayKey(m.sentAt) === istDayKey(d.sentAt!));
      if (sameDay.length === 1) return sameDay[0];
      return null;
    }
    return list.length === 1 ? list[0] : null;
  };

  // 3. rows that match nothing become new message records
  const unmatched = valid.filter((x) => {
    const d = x.n.data;
    return !(d.messageId && byExt.has(d.messageId)) && !findByPhone(d) && d.phone.key;
  });
  const campaignIds = await upsertCampaigns(ctx, unmatched.map((x) => x.n.data));
  const contactRefs = await upsertContacts(ctx, unmatched.map((x) => ({ phone: x.n.data.phone, name: x.n.data.name })));

  const created = new Map<string, MsgState>();
  const optOuts = new Map<string, { reason: string; at: Date | null }>();
  const events: (typeof schema.engagementEvents.$inferInsert)[] = [];

  for (const { rec, n } of norm) {
    const base: RowOutcome = { rowNumber: rec.rowNumber, raw: serializeRaw(rec.values), status: "invalid", issues: [] };
    if (n.fatal) {
      outcomes.push({ ...base, issues: [n.fatal, ...n.issues] });
      continue;
    }
    const d = n.data;
    let target: MsgState | null = (d.messageId && byExt.get(d.messageId)) || findByPhone(d);
    let wasCreated = false;
    if (!target) {
      if (!d.phone.key) {
        outcomes.push({ ...base, status: "invalid", issues: [...n.issues, "Message ID not found and no mobile number to match"] });
        continue;
      }
      const key = messageDedupeKey(d);
      target = created.get(key) ?? null;
      if (!target) {
        const contact = contactRefs.get(d.phone.key)!;
        const [ins] = await ctx.tx
          .insert(schema.messages)
          .values({
            dataset: ctx.dataset,
            dedupeKey: key,
            externalId: d.messageId,
            contactId: contact.id,
            campaignId: campaignIds.get(d.campaignCode) ?? null,
            sentAt: d.sentAt,
            status: "unknown",
            template: d.template,
            sourceImportId: ctx.importId,
          })
          .onConflictDoNothing()
          .returning(select);
        if (!ins) {
          outcomes.push(outcomeFor(n, { ...base, entityType: "message" }, "duplicate", ["Already imported"]));
          continue;
        }
        target = toState(ins);
        created.set(key, target);
        if (d.messageId) byExt.set(d.messageId, target);
        wasCreated = true;
      }
    }

    if (d.optOut) optOuts.set(target.contactId, { reason: d.optOutReason ?? "Opt-out", at: d.failedAt ?? d.sentAt });
    collectEngagement(ctx, d, target.dedupeKey, target.contactId, target.campaignId, target.id, events);

    const next = d.status.status;
    const apply = shouldApplyStatus(target.status, next);
    const p = target.patch;
    let changed = false;
    if (apply) {
      target.status = next;
      p.status = next;
      p.rawStatus = d.rawStatus;
      changed = true;
    }
    const ts: [keyof MsgState["patch"], Date | null][] = [
      ["deliveredAt", d.deliveredAt ?? (next === "delivered" || next === "read" ? d.sentAt : null)],
      ["readAt", d.readAt],
      ["failedAt", d.failedAt ?? (next === "failed" ? d.sentAt : null)],
    ];
    for (const [k, v] of ts) {
      if (v && !p[k]) {
        (p as Record<string, unknown>)[k] = v;
        changed = true;
      }
    }
    if (d.failureReason && !p.failureReason && next === "failed") {
      p.failureReason = d.failureReason;
      changed = true;
    }
    if (!target.sentAt && d.sentAt) {
      p.sentAt = d.sentAt;
      target.sentAt = d.sentAt;
      changed = true;
    }
    if (changed) target.dirty = true;

    const extra = wasCreated ? ["No matching sent message – recorded from the delivery report"] : [];
    outcomes.push(
      outcomeFor(
        n,
        { ...base, entityType: "message", entityId: target.id },
        wasCreated ? "imported" : changed ? "updated" : "duplicate",
        wasCreated ? extra : changed ? [] : ["Status already recorded"],
      ),
    );
  }

  const all = new Map<string, MsgState>();
  for (const m of byExt.values()) all.set(m.id, m);
  for (const list of msgsByContact.values()) for (const m of list) all.set(m.id, m);
  for (const m of created.values()) all.set(m.id, m);
  const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : null);
  const patches = [...all.values()]
    .filter((m) => m.dirty)
    .map((m) => ({
      id: m.id,
      status: m.patch.status ?? null,
      raw_status: m.patch.rawStatus ?? null,
      sent_at: iso(m.patch.sentAt),
      delivered_at: iso(m.patch.deliveredAt),
      read_at: iso(m.patch.readAt),
      failed_at: iso(m.patch.failedAt),
      failure_reason: m.patch.failureReason ?? null,
    }));
  // One set-based UPDATE per chunk; timestamps only fill gaps, never overwrite.
  for (const part of chunks(patches, 1000)) {
    await ctx.tx.execute(sql`
      UPDATE messages AS t SET
        status = coalesce(r.status, t.status),
        raw_status = CASE WHEN r.status IS NOT NULL THEN r.raw_status ELSE t.raw_status END,
        sent_at = coalesce(t.sent_at, r.sent_at),
        delivered_at = coalesce(t.delivered_at, r.delivered_at),
        read_at = coalesce(t.read_at, r.read_at),
        failed_at = coalesce(t.failed_at, r.failed_at),
        failure_reason = coalesce(t.failure_reason, r.failure_reason),
        delivery_import_id = ${ctx.importId}::uuid,
        updated_at = now()
      FROM jsonb_to_recordset(${JSON.stringify(part)}::jsonb) AS r(
        id uuid, status text, raw_status text, sent_at timestamptz, delivered_at timestamptz,
        read_at timestamptz, failed_at timestamptz, failure_reason text)
      WHERE t.id = r.id`);
  }
  await insertEngagement(ctx, events);
  await applyOptOuts(ctx, optOuts);
  return outcomes;
}

// ---------------------------------------------------------------------------
// Broker registration report
// ---------------------------------------------------------------------------

async function importRegistrations(ctx: Ctx, table: SheetTable, mapping: Mapping, order: DateOrder): Promise<RowOutcome[]> {
  const norm = table.records.map((r) => ({ rec: r, n: normalizeRegistrationRow(getterFor(mapping, r.values), order) }));
  const outcomes: RowOutcome[] = [];
  const seen = new Map<string, number>();
  for (const part of chunks(norm)) {
    const keys = part.filter((x) => !x.n.fatal).map((x) => registrationDedupeKey(x.n.data));
    const existing = new Map<string, typeof schema.registrations.$inferSelect>();
    if (keys.length) {
      const got = await ctx.tx
        .select()
        .from(schema.registrations)
        .where(and(eq(schema.registrations.dataset, ctx.dataset), inArray(schema.registrations.dedupeKey, keys)));
      for (const g of got) existing.set(g.dedupeKey, g);
    }
    const inserts: (typeof schema.registrations.$inferInsert)[] = [];
    const idx: { key: string; i: number }[] = [];
    for (const { rec, n } of part) {
      const base: RowOutcome = { rowNumber: rec.rowNumber, raw: serializeRaw(rec.values), status: "invalid", issues: [] };
      if (n.fatal) {
        outcomes.push({ ...base, issues: [n.fatal, ...n.issues] });
        continue;
      }
      const d = n.data;
      const key = registrationDedupeKey(d);
      if (seen.has(key)) {
        outcomes.push(outcomeFor(n, { ...base, entityType: "registration" }, "duplicate", [`Duplicate of row ${seen.get(key)} in this file`]));
        continue;
      }
      seen.set(key, rec.rowNumber);
      const ex = existing.get(key);
      if (ex) {
        const set: Partial<typeof schema.registrations.$inferInsert> = { lastSeenImportId: ctx.importId };
        const changes: string[] = [];
        if (d.accountStatus && d.accountStatus !== ex.accountStatus) {
          set.accountStatus = d.accountStatus;
          set.statusCategory = d.statusCategory;
          changes.push(`status "${ex.accountStatus ?? "—"}" → "${d.accountStatus}"`);
        }
        if (d.registrationDate && !ex.registrationDate) {
          set.registrationDate = d.registrationDate;
          changes.push("registration date added");
        }
        if (d.phone.valid && !ex.phoneValid) {
          set.phoneKey = d.phone.key;
          set.phoneOriginal = d.phone.original;
          set.phoneValid = true;
          changes.push("mobile number added");
        }
        if (d.referralCode && !ex.referralCode) set.referralCode = d.referralCode;
        await ctx.tx
          .update(schema.registrations)
          .set({ ...set, updatedAt: new Date() })
          .where(eq(schema.registrations.id, ex.id));
        outcomes.push(
          changes.length
            ? outcomeFor(n, { ...base, entityType: "registration", entityId: ex.id }, "updated", [`Already imported – ${changes.join(", ")}`])
            : outcomeFor(n, { ...base, entityType: "registration", entityId: ex.id }, "duplicate", ["Already imported in an earlier report"]),
        );
        continue;
      }
      idx.push({ key, i: outcomes.length });
      outcomes.push(outcomeFor(n, { ...base, entityType: "registration" }, "imported"));
      inserts.push({
        dataset: ctx.dataset,
        dedupeKey: key,
        externalId: d.externalId,
        name: d.name,
        phoneOriginal: d.phone.original || null,
        phoneKey: d.phone.key,
        phoneValid: d.phone.valid,
        broker: d.broker,
        registrationDate: d.registrationDate,
        accountStatus: d.accountStatus,
        statusCategory: d.statusCategory,
        referralCode: d.referralCode,
        campaignRef: d.campaignRef,
        sourceImportId: ctx.importId,
        lastSeenImportId: ctx.importId,
      });
    }
    if (inserts.length) {
      const ret = await ctx.tx
        .insert(schema.registrations)
        .values(inserts)
        .returning({ id: schema.registrations.id, key: schema.registrations.dedupeKey });
      const byKey = new Map(ret.map((r) => [r.key, r.id]));
      for (const { key, i } of idx) outcomes[i].entityId = byKey.get(key);
    }
  }
  return outcomes;
}

// ---------------------------------------------------------------------------

export async function writeImport(
  dataset: Dataset,
  importId: string,
  fileName: string,
  type: ReportType,
  table: SheetTable,
  mapping: Mapping,
  order: DateOrder,
): Promise<ImportSummary> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const ctx: Ctx = { tx, dataset, importId, fileName };
    const outcomes =
      type === "message"
        ? await importMessages(ctx, table, mapping, order)
        : type === "delivery"
          ? await importDelivery(ctx, table, mapping, order)
          : await importRegistrations(ctx, table, mapping, order);

    for (const part of chunks(outcomes)) {
      await tx.insert(schema.importRows).values(
        part.map((o) => ({
          importId,
          rowNumber: o.rowNumber,
          raw: o.raw,
          status: o.status,
          issues: o.issues,
          entityType: o.entityType ?? null,
          entityId: o.entityId ?? null,
        })),
      );
    }
    const count = (s: RowStatus) => outcomes.filter((o) => o.status === s).length;
    return {
      total: outcomes.length,
      imported: count("imported"),
      updated: count("updated"),
      duplicate: count("duplicate"),
      invalid: count("invalid"),
      review: count("review"),
      blank: table.blankRows,
    };
  });
}

// ---------------------------------------------------------------------------
// Dry run used by the mapping step (no writes)
// ---------------------------------------------------------------------------

export interface PreviewResult {
  total: number;
  valid: number;
  invalid: number;
  review: number;
  duplicateInFile: number;
  alreadyImported: number;
  blank: number;
  topIssues: { issue: string; count: number }[];
  sample: { rowNumber: number; fields: Record<string, string | null>; issues: string[]; fatal: string | null }[];
}

function displayValue(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object" && v && "key" in v) return (v as PhoneResult).key;
  if (typeof v === "object" && v && "status" in v) return (v as { status: string }).status;
  if (typeof v === "object" && v && "flag" in v) {
    const f = v as unknown as { flag: boolean; text: string | null };
    return f.flag ? (f.text ?? "yes") : null;
  }
  return String(v);
}

export async function previewImport(
  dataset: Dataset,
  type: ReportType,
  table: SheetTable,
  mapping: Mapping,
  order: DateOrder,
): Promise<PreviewResult> {
  const db = await getDb();
  const norm =
    type === "registration"
      ? table.records.map((r) => ({ r, n: normalizeRegistrationRow(getterFor(mapping, r.values), order) as NormalizedRow<MessageRowData | RegistrationRowData> }))
      : table.records.map((r) => ({ r, n: normalizeMessageRow(getterFor(mapping, r.values), order, type) as NormalizedRow<MessageRowData | RegistrationRowData> }));

  const keyOf = (d: MessageRowData | RegistrationRowData) =>
    type === "registration" ? registrationDedupeKey(d as RegistrationRowData) : messageDedupeKey(d as MessageRowData);

  const seen = new Set<string>();
  let dupFile = 0;
  const keys: string[] = [];
  for (const x of norm) {
    if (x.n.fatal) continue;
    const k = keyOf(x.n.data);
    if (seen.has(k)) dupFile++;
    else {
      seen.add(k);
      keys.push(k);
    }
  }
  let already = 0;
  for (const part of chunks(keys, 1000)) {
    if (type === "registration") {
      const [r] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.registrations)
        .where(and(eq(schema.registrations.dataset, dataset), inArray(schema.registrations.dedupeKey, part)));
      already += r.n;
    } else if (type === "message") {
      const [r] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.messages)
        .where(and(eq(schema.messages.dataset, dataset), inArray(schema.messages.dedupeKey, part)));
      already += r.n;
    }
  }
  if (type === "delivery") {
    const ids = norm.map((x) => (x.n.data as MessageRowData).messageId).filter(Boolean) as string[];
    for (const part of chunks([...new Set(ids)], 1000)) {
      const [r] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.messages)
        .where(and(eq(schema.messages.dataset, dataset), inArray(schema.messages.externalId, part)));
      already += r.n;
    }
  }

  const issueCounts = new Map<string, number>();
  for (const x of norm) {
    for (const i of [x.n.fatal, ...x.n.issues].filter(Boolean) as string[]) {
      const k = i.replace(/"[^"]*"/g, '"…"');
      issueCounts.set(k, (issueCounts.get(k) ?? 0) + 1);
    }
  }
  const invalid = norm.filter((x) => x.n.fatal).length;
  return {
    total: norm.length,
    valid: norm.length - invalid,
    invalid,
    review: norm.filter((x) => !x.n.fatal && x.n.review).length,
    duplicateInFile: dupFile,
    alreadyImported: already,
    blank: table.blankRows,
    topIssues: [...issueCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([issue, count]) => ({ issue, count })),
    sample: norm.slice(0, 12).map((x) => ({
      rowNumber: x.r.rowNumber,
      fields: Object.fromEntries(
        Object.entries(x.n.data as unknown as Record<string, unknown>)
          .filter(([k]) => !["campaignCode", "statusCategory", "optOutReason"].includes(k))
          .map(([k, v]) => [k, displayValue(v)]),
      ),
      issues: x.n.issues,
      fatal: x.n.fatal,
    })),
  };
}
