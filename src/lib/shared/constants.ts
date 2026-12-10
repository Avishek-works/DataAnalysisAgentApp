// Client-safe constants shared by server logic and UI.

export const DATASETS = ["live", "demo"] as const;
export type Dataset = (typeof DATASETS)[number];

export const ROLES = ["admin", "analyst", "caller"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABELS: Record<Role, string> = {
  admin: "Administrator",
  analyst: "Analyst",
  caller: "Calling team",
};

export const PERMISSIONS = {
  "import:write": ["admin", "analyst"],
  "data:delete": ["admin"],
  "settings:write": ["admin"],
  "users:manage": ["admin"],
  "report:generate": ["admin", "analyst"],
  "campaign:edit": ["admin", "analyst"],
  "contact:edit": ["admin", "analyst", "caller"],
  "contact:assign": ["admin", "analyst"],
  "contact:verify": ["admin", "analyst"],
  "review:resolve": ["admin", "analyst"],
  "export:calling": ["admin", "analyst", "caller"],
  "export:data": ["admin", "analyst"],
  "phone:reveal": ["admin", "analyst", "caller"],
  "demo:manage": ["admin"],
  "audit:read": ["admin"],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | undefined | null, permission: Permission): boolean {
  if (!role) return false;
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

// ---------------------------------------------------------------------------
// Segments
// ---------------------------------------------------------------------------

export const SEGMENTS = [
  "converted",
  "high_priority",
  "potential",
  "engaged",
  "delivery_failure",
  "needs_review",
  "opted_out",
] as const;
export type SegmentKey = (typeof SEGMENTS)[number];

export const SEGMENT_META: Record<
  SegmentKey,
  { letter: string; label: string; short: string; color: string; description: string }
> = {
  converted: {
    letter: "A",
    label: "Converted users",
    short: "Converted",
    color: "#0a8f1f",
    description: "Matched to a broking registration (or verified by the team).",
  },
  high_priority: {
    letter: "B",
    label: "High-priority follow-ups",
    short: "High priority",
    color: "#c8102e",
    description:
      "Reached the delivered-message threshold, no matched registration, not opted out, valid number.",
  },
  potential: {
    letter: "C",
    label: "Potential leads",
    short: "Potential",
    color: "#257de0",
    description: "Below the delivered-message threshold, not registered, not opted out. Nurture first.",
  },
  engaged: {
    letter: "D",
    label: "Engaged but not converted",
    short: "Engaged",
    color: "#6a4ce2",
    description:
      "Tracked engagement evidence (click, reply, partial or rejected registration) but no completed registration.",
  },
  delivery_failure: {
    letter: "E",
    label: "Delivery failures",
    short: "Delivery failure",
    color: "#b26b00",
    description: "Every message failed, or the mobile number is invalid. Kept out of calling lists.",
  },
  needs_review: {
    letter: "F",
    label: "Unmatched / needs verification",
    short: "Needs verification",
    color: "#d0581b",
    description: "Low-confidence matches, missing phone numbers, conflicting data or unlinked registrations.",
  },
  opted_out: {
    letter: "G",
    label: "Opted out / do not contact",
    short: "Opted out",
    color: "#6b6b76",
    description: "Requested no further promotional contact. Excluded from every follow-up list.",
  },
};

export function isSegment(v: string | null | undefined): v is SegmentKey {
  return !!v && (SEGMENTS as readonly string[]).includes(v);
}

// ---------------------------------------------------------------------------
// Calling
// ---------------------------------------------------------------------------

export const PRIORITY_TIERS = ["high", "medium", "low", "not_eligible"] as const;
export type PriorityTier = (typeof PRIORITY_TIERS)[number];
export const PRIORITY_LABELS: Record<PriorityTier, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
  not_eligible: "Not eligible",
};

export const CALL_OUTCOMES = [
  "interested",
  "will_register_later",
  "already_registered",
  "not_interested",
  "unable_to_reach",
  "number_unavailable",
  "requested_callback",
  "do_not_contact",
  "other",
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export const CALL_OUTCOME_LABELS: Record<CallOutcome, string> = {
  interested: "Interested",
  will_register_later: "Will register later",
  already_registered: "Already registered (claims)",
  not_interested: "Not interested",
  unable_to_reach: "Unable to reach",
  number_unavailable: "Number unavailable",
  requested_callback: "Requested callback",
  do_not_contact: "Do not contact",
  other: "Other",
};

// ---------------------------------------------------------------------------
// Messages, registrations, attribution
// ---------------------------------------------------------------------------

export const MESSAGE_STATUSES = ["pending", "sent", "delivered", "read", "failed", "unknown"] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const REG_STATUS_CATEGORIES = ["complete", "partial", "rejected", "unknown"] as const;
export type RegStatusCategory = (typeof REG_STATUS_CATEGORIES)[number];

export const ATTRIBUTION_TYPES = ["confirmed", "probable", "ambiguous", "unattributed"] as const;
export type AttributionType = (typeof ATTRIBUTION_TYPES)[number];
export const ATTRIBUTION_LABELS: Record<AttributionType, string> = {
  confirmed: "Confirmed",
  probable: "Probable",
  ambiguous: "Ambiguous",
  unattributed: "Unattributed",
};

export const MATCH_CONFIDENCE = ["high", "medium", "low", "none"] as const;
export type MatchConfidence = (typeof MATCH_CONFIDENCE)[number];

export const REPORT_TYPES = ["message", "delivery", "registration"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export const REPORT_TYPE_LABELS: Record<ReportType, string> = {
  message: "WhatsApp message report",
  delivery: "WhatsApp delivery / failure report",
  registration: "Broker registration report",
};

export const REVIEW_KINDS = {
  unmatched_registration: "Registration not linked to any WhatsApp contact",
  missing_phone: "Registration without a usable mobile number",
  low_confidence_match: "Possible match by name only",
  name_conflict: "Name differs between WhatsApp and broker records",
  identifier_conflict: "Same platform identifier with different mobile numbers",
} as const;
export type ReviewKind = keyof typeof REVIEW_KINDS;

export const DATASET_COOKIE = "ia_dataset";
export const SESSION_COOKIE = "ia_session";
