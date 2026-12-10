import {
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Every business table carries a `dataset` column ("live" | "demo").
 * Demo records are generated only by the demo generator and are never mixed
 * with imported records: every query filters by dataset.
 */
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

// ---------------------------------------------------------------------------
// Identity & access
// ---------------------------------------------------------------------------

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: text("role").notNull(), // admin | analyst | caller
  passwordHash: text("password_hash").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastLoginAt: ts("last_login_at"),
});

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(), // sha256(token) – raw token only lives in the cookie
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    expiresAt: ts("expires_at").notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  updatedBy: uuid("updated_by"),
});

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: uuid("user_id"),
    userEmail: text("user_email"),
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    details: jsonb("details"),
    ip: text("ip"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("audit_created_idx").on(t.createdAt)],
);

// ---------------------------------------------------------------------------
// Imports (upload history + preserved source rows)
// ---------------------------------------------------------------------------

export const imports = pgTable(
  "imports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dataset: text("dataset").notNull(),
    fileName: text("file_name").notNull(),
    fileHash: text("file_hash").notNull(),
    fileSize: integer("file_size").notNull(),
    storedPath: text("stored_path"),
    reportType: text("report_type"), // message | delivery | registration
    sheetName: text("sheet_name"),
    headerRow: integer("header_row"),
    sheets: jsonb("sheets"), // [{ name, rowCount, headerRow, columns }]
    mapping: jsonb("mapping"), // { field: columnName }
    status: text("status").notNull().default("uploaded"), // uploaded | processing | completed | failed
    totalRows: integer("total_rows").notNull().default(0),
    importedRows: integer("imported_rows").notNull().default(0),
    updatedRows: integer("updated_rows").notNull().default(0),
    duplicateRows: integer("duplicate_rows").notNull().default(0),
    invalidRows: integer("invalid_rows").notNull().default(0),
    reviewRows: integer("review_rows").notNull().default(0),
    blankRows: integer("blank_rows").notNull().default(0),
    error: text("error"),
    uploadedBy: uuid("uploaded_by"),
    createdAt: ts("created_at").notNull().defaultNow(),
    startedAt: ts("started_at"),
    completedAt: ts("completed_at"),
    filePurgedAt: ts("file_purged_at"),
  },
  (t) => [index("imports_dataset_idx").on(t.dataset, t.createdAt)],
);

export const importRows = pgTable(
  "import_rows",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    importId: uuid("import_id")
      .notNull()
      .references(() => imports.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),
    raw: jsonb("raw"), // original cell values keyed by source column (null once redacted/purged)
    status: text("status").notNull(), // imported | updated | duplicate | invalid | review
    issues: jsonb("issues").$type<string[]>().notNull().default([]),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
  },
  (t) => [index("import_rows_import_idx").on(t.importId, t.status)],
);

// ---------------------------------------------------------------------------
// Core business entities
// ---------------------------------------------------------------------------

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dataset: text("dataset").notNull(),
    code: text("code").notNull(), // normalised identifier from source files
    name: text("name").notNull(),
    influencer: text("influencer"),
    broker: text("broker"),
    referralLink: text("referral_link"),
    referralCode: text("referral_code"),
    template: text("template"),
    incentive: text("incentive"),
    status: text("status").notNull().default("active"), // active | paused | completed | draft
    startDate: ts("start_date"),
    endDate: ts("end_date"),
    datesManual: boolean("dates_manual").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    sourceImportId: uuid("source_import_id"),
  },
  (t) => [uniqueIndex("campaigns_dataset_code_uq").on(t.dataset, t.code)],
);

export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dataset: text("dataset").notNull(),
    name: text("name"),
    altNames: jsonb("alt_names").$type<string[]>().notNull().default([]),
    /** E.164 for valid numbers, `invalid:<digits>` for unusable ones. */
    phoneKey: text("phone_key").notNull(),
    phoneOriginal: text("phone_original"),
    phoneValid: boolean("phone_valid").notNull().default(true),
    firstSeenAt: ts("first_seen_at"),
    lastActivityAt: ts("last_activity_at"),
    optedOut: boolean("opted_out").notNull().default(false),
    optedOutAt: ts("opted_out_at"),
    optOutSource: text("opt_out_source"),
    assignedTo: uuid("assigned_to"),
    nextFollowUpAt: ts("next_follow_up_at"),
    verifiedConverted: boolean("verified_converted").notNull().default(false),
    verifiedConvertedAt: ts("verified_converted_at"),
    verifiedConvertedBy: uuid("verified_converted_by"),
    sourceImportId: uuid("source_import_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),

    // ---- derived by the recompute engine (never edited directly) ----
    segment: text("segment").notNull().default("potential"),
    segmentReason: text("segment_reason"),
    messageCount: integer("message_count").notNull().default(0),
    deliveredCount: integer("delivered_count").notNull().default(0),
    failedCount: integer("failed_count").notNull().default(0),
    readCount: integer("read_count").notNull().default(0),
    engagementCount: integer("engagement_count").notNull().default(0),
    campaignCount: integer("campaign_count").notNull().default(0),
    firstMessageAt: ts("first_message_at"),
    lastMessageAt: ts("last_message_at"),
    lastDeliveredAt: ts("last_delivered_at"),
    primaryCampaignId: uuid("primary_campaign_id"),
    converted: boolean("converted").notNull().default(false),
    registrationDate: ts("registration_date"),
    messagesBeforeConversion: integer("messages_before_conversion"),
    matchConfidence: text("match_confidence"), // high | medium | low | none
    priorityTier: text("priority_tier").notNull().default("not_eligible"),
    priorityScore: integer("priority_score").notNull().default(0),
    priorityReason: text("priority_reason"),
    nextAction: text("next_action"),
    lastCallOutcome: text("last_call_outcome"),
    lastCallAt: ts("last_call_at"),
    callAttempts: integer("call_attempts").notNull().default(0),
  },
  (t) => [
    uniqueIndex("contacts_dataset_phone_uq").on(t.dataset, t.phoneKey),
    index("contacts_segment_idx").on(t.dataset, t.segment),
    index("contacts_priority_idx").on(t.dataset, t.priorityTier, t.priorityScore),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dataset: text("dataset").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    externalId: text("external_id"),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    sentAt: ts("sent_at"),
    status: text("status").notNull().default("unknown"), // pending | sent | delivered | read | failed | unknown
    rawStatus: text("raw_status"),
    deliveredAt: ts("delivered_at"),
    readAt: ts("read_at"),
    failedAt: ts("failed_at"),
    failureReason: text("failure_reason"),
    template: text("template"),
    sourceImportId: uuid("source_import_id"),
    deliveryImportId: uuid("delivery_import_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("messages_dataset_dedupe_uq").on(t.dataset, t.dedupeKey),
    index("messages_external_idx").on(t.dataset, t.externalId),
    index("messages_contact_idx").on(t.contactId),
    index("messages_campaign_idx").on(t.campaignId),
    index("messages_sent_idx").on(t.dataset, t.sentAt),
  ],
);

export const engagementEvents = pgTable(
  "engagement_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dataset: text("dataset").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    messageId: uuid("message_id").references(() => messages.id, { onDelete: "set null" }),
    type: text("type").notNull(), // click | reply | partial_registration | registration_rejected | opt_out
    occurredAt: ts("occurred_at"),
    detail: text("detail"),
    sourceImportId: uuid("source_import_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("engagement_dataset_dedupe_uq").on(t.dataset, t.dedupeKey),
    index("engagement_contact_idx").on(t.contactId),
  ],
);

export const registrations = pgTable(
  "registrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dataset: text("dataset").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    externalId: text("external_id"),
    name: text("name"),
    phoneOriginal: text("phone_original"),
    phoneKey: text("phone_key"),
    phoneValid: boolean("phone_valid").notNull().default(false),
    broker: text("broker"),
    registrationDate: ts("registration_date"),
    accountStatus: text("account_status"),
    statusCategory: text("status_category").notNull().default("unknown"), // complete | partial | rejected | unknown
    referralCode: text("referral_code"),
    campaignRef: text("campaign_ref"),
    sourceImportId: uuid("source_import_id"),
    lastSeenImportId: uuid("last_seen_import_id"),
    importedAt: ts("imported_at").notNull().defaultNow(),
    // manual resolution (survives recompute)
    manualContactId: uuid("manual_contact_id"),
    manualNoMatch: boolean("manual_no_match").notNull().default(false),
    // derived by the recompute engine
    contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "set null" }),
    matchMethod: text("match_method"), // phone | platform_id | manual
    matchConfidence: text("match_confidence").notNull().default("none"),
    matchStatus: text("match_status").notNull().default("unmatched"), // matched | review | unmatched | no_match
    attributionType: text("attribution_type").notNull().default("unattributed"),
    attributedCampaignId: uuid("attributed_campaign_id"),
    candidateCampaignIds: jsonb("candidate_campaign_ids").$type<string[]>().notNull().default([]),
    attributionReason: text("attribution_reason"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("registrations_dataset_dedupe_uq").on(t.dataset, t.dedupeKey),
    index("registrations_phone_idx").on(t.dataset, t.phoneKey),
    index("registrations_contact_idx").on(t.contactId),
    index("registrations_date_idx").on(t.dataset, t.registrationDate),
  ],
);

export const callLogs = pgTable(
  "call_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dataset: text("dataset").notNull(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    userId: uuid("user_id"),
    outcome: text("outcome").notNull(),
    notes: text("notes"),
    calledAt: ts("called_at").notNull().defaultNow(),
    followUpAt: ts("follow_up_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("call_logs_contact_idx").on(t.contactId, t.calledAt)],
);

export const contactNotes = pgTable(
  "contact_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dataset: text("dataset").notNull(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    userId: uuid("user_id"),
    body: text("body").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("contact_notes_contact_idx").on(t.contactId)],
);

export const reviewItems = pgTable(
  "review_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dataset: text("dataset").notNull(),
    autoKey: text("auto_key").notNull(),
    kind: text("kind").notNull(), // unmatched_registration | missing_phone | low_confidence_match | name_conflict | identifier_conflict
    blocking: boolean("blocking").notNull().default(true),
    registrationId: uuid("registration_id").references(() => registrations.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id").references(() => contacts.id, { onDelete: "cascade" }),
    candidateContactIds: jsonb("candidate_contact_ids").$type<string[]>().notNull().default([]),
    title: text("title").notNull(),
    details: jsonb("details"),
    status: text("status").notNull().default("open"), // open | resolved | dismissed
    resolution: text("resolution"),
    resolvedBy: uuid("resolved_by"),
    resolvedAt: ts("resolved_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("review_dataset_key_uq").on(t.dataset, t.autoKey),
    index("review_status_idx").on(t.dataset, t.status),
  ],
);

export const reports = pgTable(
  "reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dataset: text("dataset").notNull(),
    title: text("title").notNull(),
    periodStart: ts("period_start").notNull(),
    periodEnd: ts("period_end").notNull(),
    filters: jsonb("filters"),
    content: jsonb("content").notNull(),
    aiUsed: boolean("ai_used").notNull().default(false),
    aiModel: text("ai_model"),
    generatedBy: uuid("generated_by"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("reports_dataset_idx").on(t.dataset, t.createdAt)],
);

export type User = typeof users.$inferSelect;
export type Contact = typeof contacts.$inferSelect;
export type Campaign = typeof campaigns.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type Registration = typeof registrations.$inferSelect;
export type ImportRecord = typeof imports.$inferSelect;
export type ReviewItem = typeof reviewItems.$inferSelect;
export type CallLog = typeof callLogs.$inferSelect;
export type ReportRecord = typeof reports.$inferSelect;
