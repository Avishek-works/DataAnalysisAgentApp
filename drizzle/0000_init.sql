CREATE TABLE "audit_logs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"user_email" text,
	"action" text NOT NULL,
	"entity_type" text,
	"entity_id" text,
	"details" jsonb,
	"ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "call_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dataset" text NOT NULL,
	"contact_id" uuid NOT NULL,
	"user_id" uuid,
	"outcome" text NOT NULL,
	"notes" text,
	"called_at" timestamp with time zone DEFAULT now() NOT NULL,
	"follow_up_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dataset" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"influencer" text,
	"broker" text,
	"referral_link" text,
	"referral_code" text,
	"template" text,
	"incentive" text,
	"status" text DEFAULT 'active' NOT NULL,
	"start_date" timestamp with time zone,
	"end_date" timestamp with time zone,
	"dates_manual" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source_import_id" uuid
);
--> statement-breakpoint
CREATE TABLE "contact_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dataset" text NOT NULL,
	"contact_id" uuid NOT NULL,
	"user_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dataset" text NOT NULL,
	"name" text,
	"alt_names" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"phone_key" text NOT NULL,
	"phone_original" text,
	"phone_valid" boolean DEFAULT true NOT NULL,
	"first_seen_at" timestamp with time zone,
	"last_activity_at" timestamp with time zone,
	"opted_out" boolean DEFAULT false NOT NULL,
	"opted_out_at" timestamp with time zone,
	"opt_out_source" text,
	"assigned_to" uuid,
	"next_follow_up_at" timestamp with time zone,
	"verified_converted" boolean DEFAULT false NOT NULL,
	"verified_converted_at" timestamp with time zone,
	"verified_converted_by" uuid,
	"source_import_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"segment" text DEFAULT 'potential' NOT NULL,
	"segment_reason" text,
	"message_count" integer DEFAULT 0 NOT NULL,
	"delivered_count" integer DEFAULT 0 NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"read_count" integer DEFAULT 0 NOT NULL,
	"engagement_count" integer DEFAULT 0 NOT NULL,
	"campaign_count" integer DEFAULT 0 NOT NULL,
	"first_message_at" timestamp with time zone,
	"last_message_at" timestamp with time zone,
	"last_delivered_at" timestamp with time zone,
	"primary_campaign_id" uuid,
	"converted" boolean DEFAULT false NOT NULL,
	"registration_date" timestamp with time zone,
	"messages_before_conversion" integer,
	"match_confidence" text,
	"priority_tier" text DEFAULT 'not_eligible' NOT NULL,
	"priority_score" integer DEFAULT 0 NOT NULL,
	"priority_reason" text,
	"next_action" text,
	"last_call_outcome" text,
	"last_call_at" timestamp with time zone,
	"call_attempts" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "engagement_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dataset" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"contact_id" uuid NOT NULL,
	"campaign_id" uuid,
	"message_id" uuid,
	"type" text NOT NULL,
	"occurred_at" timestamp with time zone,
	"detail" text,
	"source_import_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_rows" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"import_id" uuid NOT NULL,
	"row_number" integer NOT NULL,
	"raw" jsonb,
	"status" text NOT NULL,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"entity_type" text,
	"entity_id" text
);
--> statement-breakpoint
CREATE TABLE "imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dataset" text NOT NULL,
	"file_name" text NOT NULL,
	"file_hash" text NOT NULL,
	"file_size" integer NOT NULL,
	"stored_path" text,
	"report_type" text,
	"sheet_name" text,
	"header_row" integer,
	"sheets" jsonb,
	"mapping" jsonb,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"total_rows" integer DEFAULT 0 NOT NULL,
	"imported_rows" integer DEFAULT 0 NOT NULL,
	"updated_rows" integer DEFAULT 0 NOT NULL,
	"duplicate_rows" integer DEFAULT 0 NOT NULL,
	"invalid_rows" integer DEFAULT 0 NOT NULL,
	"review_rows" integer DEFAULT 0 NOT NULL,
	"blank_rows" integer DEFAULT 0 NOT NULL,
	"error" text,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"file_purged_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dataset" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"external_id" text,
	"contact_id" uuid NOT NULL,
	"campaign_id" uuid,
	"sent_at" timestamp with time zone,
	"status" text DEFAULT 'unknown' NOT NULL,
	"raw_status" text,
	"delivered_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"failure_reason" text,
	"template" text,
	"source_import_id" uuid,
	"delivery_import_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "registrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dataset" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"external_id" text,
	"name" text,
	"phone_original" text,
	"phone_key" text,
	"phone_valid" boolean DEFAULT false NOT NULL,
	"broker" text,
	"registration_date" timestamp with time zone,
	"account_status" text,
	"status_category" text DEFAULT 'unknown' NOT NULL,
	"referral_code" text,
	"campaign_ref" text,
	"source_import_id" uuid,
	"last_seen_import_id" uuid,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"manual_contact_id" uuid,
	"manual_no_match" boolean DEFAULT false NOT NULL,
	"contact_id" uuid,
	"match_method" text,
	"match_confidence" text DEFAULT 'none' NOT NULL,
	"match_status" text DEFAULT 'unmatched' NOT NULL,
	"attribution_type" text DEFAULT 'unattributed' NOT NULL,
	"attributed_campaign_id" uuid,
	"candidate_campaign_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"attribution_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dataset" text NOT NULL,
	"title" text NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"filters" jsonb,
	"content" jsonb NOT NULL,
	"ai_used" boolean DEFAULT false NOT NULL,
	"ai_model" text,
	"generated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"dataset" text NOT NULL,
	"auto_key" text NOT NULL,
	"kind" text NOT NULL,
	"blocking" boolean DEFAULT true NOT NULL,
	"registration_id" uuid,
	"contact_id" uuid,
	"candidate_contact_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"title" text NOT NULL,
	"details" jsonb,
	"status" text DEFAULT 'open' NOT NULL,
	"resolution" text,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip" text,
	"user_agent" text
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"password_hash" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_login_at" timestamp with time zone,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "call_logs" ADD CONSTRAINT "call_logs_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_notes" ADD CONSTRAINT "contact_notes_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engagement_events" ADD CONSTRAINT "engagement_events_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engagement_events" ADD CONSTRAINT "engagement_events_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "engagement_events" ADD CONSTRAINT "engagement_events_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_import_id_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "registrations" ADD CONSTRAINT "registrations_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_registration_id_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "public"."registrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_items" ADD CONSTRAINT "review_items_contact_id_contacts_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contacts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_created_idx" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "call_logs_contact_idx" ON "call_logs" USING btree ("contact_id","called_at");--> statement-breakpoint
CREATE UNIQUE INDEX "campaigns_dataset_code_uq" ON "campaigns" USING btree ("dataset","code");--> statement-breakpoint
CREATE INDEX "contact_notes_contact_idx" ON "contact_notes" USING btree ("contact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_dataset_phone_uq" ON "contacts" USING btree ("dataset","phone_key");--> statement-breakpoint
CREATE INDEX "contacts_segment_idx" ON "contacts" USING btree ("dataset","segment");--> statement-breakpoint
CREATE INDEX "contacts_priority_idx" ON "contacts" USING btree ("dataset","priority_tier","priority_score");--> statement-breakpoint
CREATE UNIQUE INDEX "engagement_dataset_dedupe_uq" ON "engagement_events" USING btree ("dataset","dedupe_key");--> statement-breakpoint
CREATE INDEX "engagement_contact_idx" ON "engagement_events" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "import_rows_import_idx" ON "import_rows" USING btree ("import_id","status");--> statement-breakpoint
CREATE INDEX "imports_dataset_idx" ON "imports" USING btree ("dataset","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_dataset_dedupe_uq" ON "messages" USING btree ("dataset","dedupe_key");--> statement-breakpoint
CREATE INDEX "messages_external_idx" ON "messages" USING btree ("dataset","external_id");--> statement-breakpoint
CREATE INDEX "messages_contact_idx" ON "messages" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "messages_campaign_idx" ON "messages" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "messages_sent_idx" ON "messages" USING btree ("dataset","sent_at");--> statement-breakpoint
CREATE UNIQUE INDEX "registrations_dataset_dedupe_uq" ON "registrations" USING btree ("dataset","dedupe_key");--> statement-breakpoint
CREATE INDEX "registrations_phone_idx" ON "registrations" USING btree ("dataset","phone_key");--> statement-breakpoint
CREATE INDEX "registrations_contact_idx" ON "registrations" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "registrations_date_idx" ON "registrations" USING btree ("dataset","registration_date");--> statement-breakpoint
CREATE INDEX "reports_dataset_idx" ON "reports" USING btree ("dataset","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "review_dataset_key_uq" ON "review_items" USING btree ("dataset","auto_key");--> statement-breakpoint
CREATE INDEX "review_status_idx" ON "review_items" USING btree ("dataset","status");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");