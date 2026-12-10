import { istDayKey, parseDateValue, type DateOrder } from "./dates";
import type { Mapping } from "./fields";
import { normalizePhone, type PhoneResult } from "./phone";
import {
  cellText,
  isOptOutText,
  normalizeCode,
  normalizeMessageStatus,
  normalizeName,
  parseFlag,
  regStatusCategory,
  type FlagResult,
  type StatusResult,
} from "./values";

export interface MessageRowData {
  phone: PhoneResult;
  name: string | null;
  sentAt: Date | null;
  template: string | null;
  campaignName: string | null;
  campaignCode: string;
  influencer: string | null;
  broker: string | null;
  referralLink: string | null;
  referralCode: string | null;
  status: StatusResult;
  rawStatus: string | null;
  messageId: string | null;
  deliveredAt: Date | null;
  readAt: Date | null;
  failedAt: Date | null;
  failureReason: string | null;
  clicked: FlagResult;
  replied: FlagResult;
  optOut: boolean;
  optOutReason: string | null;
}

export interface RegistrationRowData {
  phone: PhoneResult;
  name: string | null;
  registrationDate: Date | null;
  accountStatus: string | null;
  statusCategory: ReturnType<typeof regStatusCategory>;
  externalId: string | null;
  referralCode: string | null;
  campaignRef: string | null;
  broker: string | null;
}

export interface NormalizedRow<T> {
  data: T;
  issues: string[];
  /** Reason the row cannot be imported at all. */
  fatal: string | null;
  /** Imported, but flagged for manual review. */
  review: boolean;
}

export const UNASSIGNED_CAMPAIGN = "unassigned";

type Getter = (field: string) => unknown;

export function getterFor(mapping: Mapping, values: Record<string, unknown>): Getter {
  return (field) => {
    const col = mapping[field];
    return col ? values[col] ?? null : null;
  };
}

function date(get: Getter, field: string, order: DateOrder, issues: string[], label: string): Date | null {
  const v = get(field);
  if (v === null || v === undefined || v === "") return null;
  const d = parseDateValue(v, order);
  if (!d) issues.push(`Unreadable ${label} "${cellText(v)}"`);
  return d;
}

/** WhatsApp sending report row, and delivery report rows (same shape, fewer columns). */
export function normalizeMessageRow(get: Getter, order: DateOrder, type: "message" | "delivery"): NormalizedRow<MessageRowData> {
  const issues: string[] = [];
  const phone = normalizePhone(get("phone"));
  const messageId = cellText(get("messageId"));
  let fatal: string | null = null;
  let review = false;

  if (!phone.key) {
    if (type === "delivery" && messageId) issues.push("Missing mobile number – matched by message ID only");
    else fatal = "Missing mobile number";
  } else if (!phone.valid) {
    issues.push(phone.issue ?? "Invalid mobile number");
    review = true;
  } else if (phone.issue) {
    issues.push(phone.issue);
    review = true;
  }

  const sentAt = date(get, "sentAt", order, issues, "sent date");
  const deliveredAt = date(get, "deliveredAt", order, issues, "delivered date");
  const readAt = date(get, "readAt", order, issues, "read date");
  const failedAt = date(get, "failedAt", order, issues, "failed date");
  const rawStatus = cellText(get("status"));
  let status = normalizeMessageStatus(rawStatus);
  const failureReason = cellText(get("failureReason"));

  // Infer status from timestamps when the vendor omits a status column.
  if (status.status === "unknown") {
    if (readAt) status = { ...status, status: "read" };
    else if (deliveredAt) status = { ...status, status: "delivered" };
    else if (failedAt || failureReason) status = { ...status, status: "failed" };
  }
  if (type === "delivery" && status.status === "unknown" && !fatal) {
    issues.push(rawStatus ? `Unrecognised delivery status "${rawStatus}"` : "No delivery status or timestamps");
    review = true;
  }
  if (type === "message" && !sentAt && !fatal) {
    issues.push("Missing sent date – excluded from time-based charts");
  }

  const clicked = parseFlag(get("clicked"), false);
  const replied = parseFlag(get("replied"));
  const optFlag = parseFlag(get("optOut"), false);
  let optOut = false;
  let optOutReason: string | null = null;
  if (optFlag.flag) {
    optOut = true;
    optOutReason = "Opt-out flag in WhatsApp report";
  } else if (isOptOutText(replied.text)) {
    optOut = true;
    optOutReason = `Replied "${replied.text?.slice(0, 40)}"`;
  } else if (status.optOut) {
    optOut = true;
    optOutReason = `Message status "${rawStatus}"`;
  }

  const campaignName = cellText(get("campaign"));
  return {
    data: {
      phone,
      name: cellText(get("name")),
      sentAt,
      template: cellText(get("template"))?.slice(0, 1000) ?? null,
      campaignName,
      campaignCode: normalizeCode(campaignName) ?? UNASSIGNED_CAMPAIGN,
      influencer: cellText(get("influencer")),
      broker: cellText(get("broker")),
      referralLink: cellText(get("referralLink")),
      referralCode: cellText(get("referralCode")),
      status,
      rawStatus,
      messageId,
      deliveredAt,
      readAt,
      failedAt,
      failureReason,
      clicked,
      replied: isOptOutText(replied.text) ? { flag: false, text: replied.text, at: null } : replied,
      optOut,
      optOutReason,
    },
    issues,
    fatal,
    review,
  };
}

export function normalizeRegistrationRow(get: Getter, order: DateOrder): NormalizedRow<RegistrationRowData> {
  const issues: string[] = [];
  const phone = normalizePhone(get("phone"));
  const name = cellText(get("name"));
  const externalId = cellText(get("externalId"));
  let fatal: string | null = null;
  let review = false;

  if (!phone.key) {
    if (!externalId && !name) fatal = "Row has no mobile number, client ID or name";
    else {
      issues.push("Missing mobile number – needs manual matching");
      review = true;
    }
  } else if (!phone.valid) {
    issues.push(`${phone.issue ?? "Invalid mobile number"} – needs manual matching`);
    review = true;
  } else if (phone.issue) {
    issues.push(phone.issue);
    review = true;
  }

  const registrationDate = date(get, "registrationDate", order, issues, "registration date");
  if (!get("registrationDate")) issues.push("No registration date – import date is used for attribution only");
  const accountStatus = cellText(get("accountStatus"));
  return {
    data: {
      phone,
      name,
      registrationDate,
      accountStatus,
      statusCategory: regStatusCategory(accountStatus),
      externalId,
      referralCode: cellText(get("referralCode")),
      campaignRef: cellText(get("campaign")),
      broker: cellText(get("broker")),
    },
    issues,
    fatal,
    review,
  };
}

// ---------------------------------------------------------------------------
// Stable de-duplication keys (identical re-uploads never double count)
// ---------------------------------------------------------------------------

function fnv(s: string): string {
  // 64-bit FNV-1a in two 32-bit halves – deterministic and dependency-free.
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x811c9dc5) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export function messageDedupeKey(d: MessageRowData): string {
  if (d.messageId) return `id:${d.messageId.trim()}`;
  const when = d.sentAt ? d.sentAt.toISOString().slice(0, 16) : "nodate";
  return `h:${fnv([d.phone.key, when, d.campaignCode, (d.template ?? "").slice(0, 200)].join("|"))}`;
}

export function registrationDedupeKey(d: RegistrationRowData): string {
  const broker = normalizeCode(d.broker) ?? "";
  if (d.externalId) return `ext:${broker}:${d.externalId.trim().toLowerCase()}`;
  // One registration per number per broker: a later report adding a date or a new status updates the same record.
  if (d.phone.key) return `ph:${d.phone.key}|${broker}`;
  const day = d.registrationDate ? istDayKey(d.registrationDate) : "nodate";
  return `nm:${fnv([normalizeName(d.name), day, broker, d.referralCode ?? ""].join("|"))}`;
}

