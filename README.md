# Investohrapher – Campaign Intelligence Agent

Campaign intelligence and lead prioritisation for WhatsApp referral campaigns that promote broking-account registrations.
The app joins three kinds of reports into one de-duplicated contact database, segments every contact, attributes
registrations to campaigns without forcing attribution, ranks follow-up calls with explainable scores, and writes a
weekly intelligence report.

It is a workflow and intelligence tool: **it never places calls or sends messages.**

---

## Quick start (local)

```bash
npm install
cp .env.example .env.local        # optional – defaults work locally
npm run dev                        # http://localhost:3000
```

1. Open `http://localhost:3000` → **/setup** creates the first administrator (disabled once a user exists; set
   `SETUP_TOKEN` for internet-facing deployments).
2. To explore with synthetic data: **Settings → Data → Generate demo data**, then switch the header toggle to **Demo**.
   Demo records live in a separate dataset and are never mixed with imported records.
3. To try the real import flow: `npm run samples` writes messy, fictional sample files to `./samples`; upload them from
   **Data Imports → Import a report** in order (sending report, delivery report, broker reports).

Without `DATABASE_URL` the app uses an embedded PostgreSQL (PGlite) in `./data/pglite` – single process, for development
and evaluation. For production set `DATABASE_URL` to PostgreSQL 14+ (Supabase works); `docker compose up -d` starts a
local one. SQL migrations in `./drizzle` are applied automatically on start.

| Command | Purpose |
|---|---|
| `npm run dev` / `build` / `start` | Next.js development / production build / production server |
| `npm test` | Unit tests (rules) + end-to-end pipeline test on an embedded database |
| `npm run typecheck`, `npm run lint` | Static checks |
| `npm run db:generate` | Create a migration after changing `src/lib/server/db/schema.ts` |
| `npm run samples` | Generate sample upload files |

---

## How it works

```
Upload (.xlsx/.csv) ─► detect report type & header row ─► propose column mapping ─► user corrects ─► dry-run validation
      │                                                                                                    │
      ▼                                                                                                    ▼
stored file (retention-limited)                                     background import in one transaction (de-duplicated)
                                                                                                           │
                                                                                                           ▼
                        recompute: registration matching → attribution → contact facts → segment → explanation → priority → review queue
```

### Data model (PostgreSQL, Drizzle ORM)
`contacts` (one per normalised mobile number per dataset), `campaigns`, `messages`, `engagement_events` (clicks/replies),
`registrations`, `call_logs`, `contact_notes`, `review_items` (manual resolution queue), `imports` + `import_rows`
(original source rows for audit), `reports`, `users`, `sessions`, `settings`, `audit_logs`.

### Identity & matching
* Mobile numbers are normalised to E.164 (`+91XXXXXXXXXX`), accepting `+91`, `0091`, leading `0`, spaces, hyphens,
  brackets, Excel numeric cells. Invalid numbers are kept (flagged) – never silently dropped.
* Registration → contact: verified phone match, then platform/client ID seen with a phone-matched row, then manual link.
  Name similarity is **only a hint**: name-only candidates go to the review queue; nothing is merged on name alone.

### Segments (exactly one per contact, in this order)
A Converted → G Opted out → F Needs verification → E Delivery failure → D Engaged (clicks, replies, partial/rejected
registration) → B High priority (≥ N delivered, configurable) → C Potential. Failed messages never count as delivered;
read receipts are not engagement unless enabled in Settings.

### Attribution
Referral code/link match or exact campaign identifier → **confirmed**; otherwise delivered messages inside the
attribution window (default 30 days, broker-compatible): one campaign → **probable**, several → **ambiguous** (not
forced), none → **unattributed**. Registration date and report import date are stored separately; charts use the
registration date.

### Calling priority
0–100 from delivered messages (capped – a follow-up signal, not intent), recency, verified engagement, campaign status,
previous call outcomes and due follow-ups. Converted, opted-out, undeliverable, unverified, "not interested" (cool-down),
"number unavailable" and repeatedly unreachable contacts are **not eligible**. Every score lists its factors.

### Campaign comparison
Rates always show sample size; campaigns below the minimum sample are not ranked; ranking uses the Wilson lower bound;
claims of difference require a two-proportion z-test at 95%.

### Weekly report & AI
Figures, comparisons and recommendations are computed deterministically. Optionally (admin enables it, and
`ANTHROPIC_API_KEY` is set), Claude (`ANTHROPIC_MODEL`, default `claude-opus-5-5`) rewrites the executive summary and
recommendations from **aggregated, anonymised facts only** (counts, rates, campaign/influencer/broker names – no contact
names or numbers). Any number in the AI text that is not in the computed facts causes the AI text to be rejected and the
rule-based narrative is used. Reports download as PDF and Excel.

---

## Security & privacy

* Session auth (httpOnly cookie, SHA-256 hashed tokens in DB, bcrypt passwords, login throttling); roles: administrator,
  analyst, calling team; permission checks in every API route and page; same-origin checks on mutations.
* Upload validation: extension allow-list, size limit, content sniffing; files stored outside the web root under
  server-generated names; legacy `.xls` must be re-saved as `.xlsx`/CSV.
* Phone numbers are masked in lists and reports; revealing a full number is audit-logged. Exports are audit-logged and
  protected against CSV formula injection.
* Opt-outs (flags, STOP replies, "do not contact" call outcomes, manual) are enforced in every list and score.
  Reversing an opt-out requires an analyst/admin and a recorded reason.
* Retention: uploaded files and raw source-row snapshots are purged after configurable periods; contacts can be erased
  (right to erasure) including redaction of preserved source rows.
* Audit log of logins, imports, exports, reveals, edits, settings and deletions.

**Compliance:** applicable Indian privacy law (DPDP Act 2023), SEBI/financial-promotion rules and WhatsApp Business
policies must be reviewed separately before production use. This software does not by itself make any process compliant.

## Deployment notes
* Run a single app instance per database (imports and recomputes are serialised in-process), or move imports to a queue
  worker before scaling horizontally. Use PostgreSQL (`DATABASE_URL`), not PGlite, in production.
* Put the app behind HTTPS (cookies are `Secure` in production).
* Known advisory: `exceljs` depends on `unzipper` (zip-slip advisory). The app only loads workbooks in memory
  (`workbook.xlsx.load`) and never extracts archives to disk, so the vulnerable path is not used.

## Known limitations
* A delivery report **without message IDs** imported *before* its sending report creates placeholder messages under
  "Unassigned campaign"; the later sending report then adds the real messages alongside them. Import sending reports
  first, or include message IDs.
* Re-uploading an identical delivery report is reported as "updated" rows rather than "duplicates" (no double counting
  occurs – only the summary wording is affected).
* Deleting an import whose rows were later updated by another import (delivery statuses, cumulative broker reports) is
  refused; delete the later imports first.
* Behind a reverse proxy set `TRUST_PROXY=true` so audit logs and login throttling use the real client IP.

## Extending
Integrations (WhatsApp Business API webhooks, broker APIs, Google Sheets, CRMs, scheduled reports, email) can write
through the same row normalisers (`src/lib/domain/rows.ts`) and importer (`src/lib/server/ingest/importer.ts`) and call
`recompute(dataset)` afterwards. Key folders: `src/lib/domain` (pure, tested business rules), `src/lib/server`
(database, ingestion, engine, analytics, reports), `src/app` (pages and API routes).
