import type { MessageStatus, RegStatusCategory } from "@/lib/shared/constants";

/** Convert any spreadsheet cell value to trimmed text (empty → null). */
export function cellText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  const s = String(v).replace(/\s+/g, " ").trim();
  return s ? s : null;
}

export interface StatusResult {
  status: MessageStatus;
  engagement: "click" | "reply" | null;
  optOut: boolean;
}

/** Map vendor-specific WhatsApp statuses (Gupshup, Interakt, Wati, Twilio, AiSensy …) to a canonical status. */
export function normalizeMessageStatus(raw: unknown): StatusResult {
  const s = (cellText(raw) ?? "").toLowerCase();
  if (!s) return { status: "unknown", engagement: null, optOut: false };
  if (/(opt(ed)?[\s_-]?out|unsubscrib|\bstop\b)/.test(s)) return { status: "failed", engagement: null, optOut: true };
  if (/(fail|undeliver|not[\s_-]?deliver|error|reject|expire|bounce|invalid|block|\bdnd\b|not on whatsapp|no whatsapp)/.test(s))
    return { status: "failed", engagement: null, optOut: false };
  if (/(click)/.test(s)) return { status: "read", engagement: "click", optOut: false };
  if (/(repl|respond|response)/.test(s)) return { status: "read", engagement: "reply", optOut: false };
  if (/(\bread\b|seen|opened|viewed)/.test(s)) return { status: "read", engagement: null, optOut: false };
  if (/deliver/.test(s)) return { status: "delivered", engagement: null, optOut: false };
  if (/(sent|submit|accept|dispatch|success|processed)/.test(s)) return { status: "sent", engagement: null, optOut: false };
  if (/(queue|pending|schedul|processing|en[\s_-]?route|enroute|waiting)/.test(s)) return { status: "pending", engagement: null, optOut: false };
  return { status: "unknown", engagement: null, optOut: false };
}

export const STATUS_RANK: Record<MessageStatus, number> = {
  unknown: 0,
  pending: 1,
  sent: 2,
  delivered: 3,
  read: 4,
  failed: 5,
};

/**
 * Decide whether a new delivery status should replace the stored one.
 * Progression only moves forward (sent → delivered → read). A failure replaces
 * any not-yet-delivered state; it never overrides a confirmed delivery.
 */
export function shouldApplyStatus(current: MessageStatus, next: MessageStatus): boolean {
  if (next === current || next === "unknown") return false;
  if (next === "failed") return current === "unknown" || current === "pending" || current === "sent";
  if (current === "failed") return next === "delivered" || next === "read"; // later confirmation wins
  return STATUS_RANK[next] > STATUS_RANK[current];
}

/** Broker "account opening status" → category. */
export function regStatusCategory(raw: unknown): RegStatusCategory {
  const s = (cellText(raw) ?? "").toLowerCase();
  if (!s) return "unknown";
  // Negated wording ("Not Activated", "KYC not completed", "Deactivated") must never read as complete.
  if (/deactiv|\b(closed|blocked)\b/.test(s)) return "rejected";
  if (/\b(not|non|yet to|un)\b|\bun(verif|regist|approv)/.test(s)) return /reject|declin|fail|cancel/.test(s) ? "rejected" : "partial";
  if (/(pending|in[\s-]?progress|incomplete|initiat|awaiting|under[\s-]?review|in[\s-]?process|draft|partial|started|on[\s-]?hold)/.test(s))
    return "partial";
  if (/(reject|declin|fail|cancel|closed|inactive|dormant|not[\s-]?eligible)/.test(s)) return "rejected";
  if (/(complete|activ|opened|approv|success|registered|done|funded|traded|live|account created|verified)/.test(s)) return "complete";
  if (/(kyc|document|esign|e-sign|ipv|bank|lead|signup|sign up)/.test(s)) return "partial";
  return "unknown";
}

export interface FlagResult {
  flag: boolean;
  text: string | null;
  at: Date | null;
}

/**
 * Interpret engagement / opt-out cells: yes/no, 1/0, counts, timestamps or free text.
 * Free text counts as a positive signal (e.g. the body of a reply).
 */
export function parseFlag(v: unknown, allowFreeText = true): FlagResult {
  if (v === null || v === undefined) return { flag: false, text: null, at: null };
  if (v instanceof Date) return { flag: !Number.isNaN(v.getTime()), text: null, at: v };
  if (typeof v === "boolean") return { flag: v, text: null, at: null };
  if (typeof v === "number") return { flag: v > 0, text: null, at: null };
  const s = String(v).trim();
  if (!s) return { flag: false, text: null, at: null };
  const l = s.toLowerCase();
  if (/^(no|n|false|0|-|none|na|n\/a|null)$/.test(l)) return { flag: false, text: null, at: null };
  // Negated or "subscribed" style values are never a positive signal.
  if (/^(no|not|non|never|un)\b|^no[\s-]|opted[\s-]?in|^subscribed|^active|not[\s-]?(clicked|replied|blocked)|no reply/.test(l))
    return { flag: false, text: null, at: null };
  if (/^(yes|y|true|1|clicked|replied|done|x|✓|✔|opted out|unsubscribed)$/.test(l)) return { flag: true, text: null, at: null };
  if (/^\d+$/.test(l)) return { flag: Number(l) > 0, text: null, at: null };
  return allowFreeText ? { flag: true, text: s.slice(0, 500), at: null } : { flag: false, text: s.slice(0, 500), at: null };
}

/** Reply text that asks to stop promotional messages. */
export function isOptOutText(text: string | null | undefined): boolean {
  if (!text) return false;
  return /^\s*(stop|unsubscribe|opt[\s-]?out|remove( me)?|cancel|no more( messages?)?|don'?t (message|msg|send|text)|dnd|block)\b/i.test(text);
}

/** Identifier normalisation for campaign codes, referral codes, broker names. */
export function normalizeCode(v: string | null | undefined): string | null {
  if (!v) return null;
  const s = v.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, "-");
  return s || null;
}

const TITLES = new Set(["mr", "mrs", "ms", "miss", "dr", "shri", "smt", "sri", "kumari", "md"]);

export function nameTokens(v: string | null | undefined): string[] {
  if (!v) return [];
  return v
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\s]+/gu, " ")
    .split(/\s+/)
    .filter((t) => t && !TITLES.has(t));
}

export function normalizeName(v: string | null | undefined): string | null {
  const t = nameTokens(v);
  return t.length ? t.join(" ") : null;
}

/**
 * True when two names clearly refer to different people: both present and no
 * token (or initial) in common. Used only as a supporting signal – never to merge.
 */
export function namesConflict(a: string | null | undefined, b: string | null | undefined): boolean {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (!ta.length || !tb.length) return false;
  for (const x of ta) {
    for (const y of tb) {
      if (x === y) return false;
      if ((x.length === 1 && y.startsWith(x)) || (y.length === 1 && x.startsWith(y))) return false;
      if (x.length >= 4 && y.length >= 4 && (x.startsWith(y) || y.startsWith(x))) return false;
    }
  }
  return true;
}

/** Strip a referral code out of a link (ref=, referral=, code=, c=, last path segment). */
export function referralCodeFromLink(link: string | null | undefined): string | null {
  if (!link) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`);
    for (const k of ["ref", "referral", "referral_code", "refcode", "code", "c", "invite", "partner", "utm_campaign"]) {
      const v = u.searchParams.get(k);
      if (v) return v.trim();
    }
    const seg = u.pathname.split("/").filter(Boolean).pop();
    return seg && /^[A-Za-z0-9_-]{4,40}$/.test(seg) ? seg : null;
  } catch {
    return null;
  }
}
