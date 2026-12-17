# Hosting on Vercel + Supabase – what is ready, what is missing, how to finish

**Audience:** the person who will deploy and own the hosted app (developer or technical lead).
**Short answer:** the app can run on Vercel (web) + Supabase (PostgreSQL and file storage), but **it is not "push and go"**. The database part is ready. Four things were built for a single always-on server and must be adapted for serverless hosting. They are listed in section 2, in the order to do them.

---

## 1. What already works as-is

| Area | Status | Notes |
|---|---|---|
| PostgreSQL | ✅ Ready | Set `DATABASE_URL`; the app switches from the embedded database to Postgres automatically. Migrations live in `./drizzle`. |
| TLS to the database | ✅ Ready | `DATABASE_SSL=true` |
| Pool size | ✅ Ready | `DATABASE_POOL_MAX` (see 3.2 for the right value on Vercel) |
| Secrets | ✅ Ready | Everything is read from environment variables; nothing is in code |
| Security headers, CSRF check, RBAC, audit log | ✅ Ready | Not host-dependent |
| AI narrative (optional) | ✅ Ready | Add `ANTHROPIC_API_KEY`; the app works without it |
| PDF / Excel generation | ✅ Ready | Pure JavaScript, no native binaries |

## 2. What must change before it is production-ready on Vercel

These are real gaps, found by reading the code against how Vercel works. Each one has a **symptom if ignored**.

### 2.1 Uploaded files cannot be stored on disk – *must fix*
- **Today:** `src/lib/server/storage.ts` writes uploads to `./storage` on the local disk and reads them back later (preview, re-processing, retention purge).
- **On Vercel:** the disk is read-only (except a temporary folder) and is wiped between requests. **Symptom:** imports fail, or the "preview then confirm" flow cannot find the file.
- **Fix:** store files in **Supabase Storage** (a private bucket, e.g. `uploads`). Keep the same functions (`storeUpload`, `readUpload`, `deleteUpload`, `sniffFileType`) and swap the first three to call Supabase Storage using the **service-role key (server only)**. Nothing else in the app needs to change, because everything goes through those functions.

### 2.2 Upload size limit – *must fix*
- **Today:** the app accepts files up to 25 MB (`MAX_UPLOAD_MB`).
- **On Vercel:** a function request body is limited to roughly **4.5 MB**. **Symptom:** larger uploads fail with a 413 before reaching the app. (Our tests used files of 40,000 rows, far above that.)
- **Fix:** upload **directly from the browser to Supabase Storage** using a short-lived signed upload URL, then call the app with only the file's path to start parsing. Flow: browser asks `/api/imports/upload-url` → uploads straight to Supabase → calls `/api/imports` with the stored path → the server reads it from storage and runs the existing validation (`sniffFileType` and the size check still apply server-side).

### 2.3 Long-running work and function time limits – *must fix*
Measured in our tests (27,000 contacts, 40,000 messages, embedded database – hosted Postgres should be similar or better):

| Job | Took | Risk on serverless |
|---|---|---|
| Import 40,000-row sending report | ~44 s | Can exceed the default time limit |
| Recalculate all segments/scores | ~14 s | Borderline |
| Export all contacts (CSV / Excel) | 36 s / 42 s | Can exceed |
| Weekly report | ~35 s | Can exceed |

- **Fix, minimum:** set `export const maxDuration = <seconds>` in the import, recompute, export and report route files, to the longest your Vercel plan allows (check current limits for your plan). Give those functions more memory (the Excel export grew the process from ~730 MB to ~780 MB).
- **Fix, recommended for large data:** make import and recompute **background jobs** (Supabase `pg_cron`, a Vercel Cron that processes a queue table, or a small worker). The screen then shows "processing…" and polls. Also speed up the exports (DEF-07) by streaming instead of building the whole file in memory.

### 2.4 In-memory locks and login throttling – *must fix (security + data integrity)*
- **Today:** two things live in the memory of one server process: (a) the lock that stops two imports/recalculations running at once (`src/lib/server/lock.ts`) and (b) the login-attempt counter that blocks brute-force attacks (`src/lib/server/auth.ts`).
- **On Vercel:** many separate instances run at the same time, each with its own memory. **Symptom:** two imports can run at once and corrupt segment results; an attacker gets many attempts per instance, so the lockout is easy to bypass.
- **Fix:** move both into Postgres.
  - Lock: `pg_try_advisory_xact_lock(hashtext('import:' || dataset))` inside a transaction (use the *transaction-level* advisory lock; session-level locks do not work through the Supabase transaction pooler).
  - Throttle: a small table `login_attempts(key, count, first_at)` updated with an atomic upsert.
  - Tests AUTH-08 (lockout), IMP-* (re-upload without double counting) and the integration tests already cover this behaviour, so rerun them to prove the change.

## 3. Setup guide

### 3.1 Create the Supabase project
1. Create a project; **choose the region closest to your users and to your Vercel region** (database and functions in the same region is the biggest single speed factor).
2. **Database → Connection string**: copy the **Transaction pooler** string (port `6543`) for the app, and the **Direct** string (port `5432`) for running migrations.
3. **Storage:** create a **private** bucket named `uploads`. No public access, no public policies.
4. **Security – important:** Supabase exposes tables to the internet through its REST API by default. This app talks to the database directly and never uses that API, so **turn on Row Level Security for every table and add no policies** (the app's own database role bypasses it; the public API key then gets nothing). Do this after migrations. Never put the `service_role` key in any `NEXT_PUBLIC_*` variable.

```sql
-- run once after migrations, in the Supabase SQL editor
do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;
```

### 3.2 Database connection settings for serverless
- Use the **pooler** URL as `DATABASE_URL`, with `DATABASE_SSL=true`.
- Set **`DATABASE_POOL_MAX=1`** (or 2). Every serverless instance has its own pool; with the default of 10, a traffic burst would exhaust the database's connection limit.
- **Run migrations from your machine or CI, not at app start.** Today the app applies migrations the first time it connects (`migrate(...)` in `src/lib/server/db/index.ts`). On serverless that runs on every cold start. Add a deploy step instead: `DATABASE_URL=<direct url> npx drizzle-kit migrate`, and skip the automatic migration when an env flag such as `SKIP_MIGRATE=true` is set.
- The app does not use named prepared statements, so it is compatible with the transaction pooler.

### 3.3 Vercel project
1. Import the Git repository. Framework: Next.js (auto-detected). Node 20+.
2. **Region:** set the function region to match Supabase.
3. **Environment variables** (Production and Preview; keep Preview on a *separate* Supabase project so test data never touches real data):

| Variable | Value |
|---|---|
| `DATABASE_URL` | Supabase transaction-pooler URL |
| `DATABASE_SSL` | `true` |
| `DATABASE_POOL_MAX` | `1` |
| `TRUST_PROXY` | `true` (Vercel sets the real client address; needed for a correct per-IP lockout) |
| `SETUP_TOKEN` | a long random string – **required** for an internet-facing app |
| `SESSION_TTL_HOURS` | `168` (or shorter) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | for the storage adapter (server only) |
| `STORAGE_BUCKET` | `uploads` |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | optional |

4. Deploy. Open `/setup`, enter the `SETUP_TOKEN`, create the first administrator. The page disables itself afterwards.
5. **Scheduled retention:** the app only purges old uploads and raw rows when someone calls `POST /api/data/purge`. Add a **Vercel Cron** (`vercel.json`) that calls a protected route daily, guarded by a `CRON_SECRET` header, so the retention promised in Settings is actually enforced.
6. Custom domain and HTTPS are automatic.

### 3.4 Bundle hygiene (small but worth doing)
The embedded database (PGlite) is only for local use. Exclude it from the deployed bundle with `outputFileTracingExcludes` in `next.config.ts` to keep functions small and cold starts fast. The build also shows one warning about file tracing in `storage.ts`; it goes away once storage moves to Supabase.

## 4. Verify the hosted copy (reuse the test suite)

The test suites in `tests/e2e/` can be pointed at a **staging** deployment (never production – they create and delete data):

| Step | Command | Pass when |
|---|---|---|
| 1 | `npx vitest run` (local, against a Supabase *staging* `DATABASE_URL`) | 49/49 |
| 2 | `node tests/e2e/functional.mjs` | no FAIL; AUTH-08 passes with several simultaneous instances |
| 3 | `node tests/e2e/browser.mjs` | device matrix and UX flows pass |
| 4 | `node tests/e2e/load.mjs load` | Overview ≥ 5 requests/s at 10 users, no failures at 25–50 users (this is the real measure of DEF-02; the local run used a single-connection embedded database, so hosted Postgres should improve it a lot) |
| 5 | `node tests/e2e/load.mjs scale 40000` | import, recalculation, export and report each finish inside the function time limit |
| 6 | Manual | upload a file over 5 MB (proves 2.2), start two imports at once (proves 2.4), run the purge cron |

> The suites currently have `http://localhost:3124` fixed in `tests/e2e/lib.mjs`. Change `BASE` to read an environment variable before using them against a hosted URL. The reset script (`reset.ps1`) is local-only; for staging, clear data through the app instead.

## 5. Go-live checklist

- [ ] Supabase and Vercel in the same region
- [ ] Storage adapter in place; files go to a **private** bucket (2.1)
- [ ] Browser-to-Storage upload working for large files (2.2)
- [ ] `maxDuration` set, or jobs moved to the background (2.3)
- [ ] Locks and login throttling in Postgres (2.4)
- [ ] RLS enabled on every table, no public policies (3.1)
- [ ] `DATABASE_POOL_MAX=1`, pooler URL, migrations run in CI (3.2)
- [ ] `SETUP_TOKEN`, `TRUST_PROXY=true`, secrets only in Vercel env settings (3.3)
- [ ] Retention cron scheduled (3.3)
- [ ] Separate Supabase project for Preview/staging
- [ ] Supabase backups confirmed for your plan; one restore tested
- [ ] Test steps 1–6 above all green on staging
- [ ] Privacy review: this app stores personal data (names, mobile numbers). The project does **not** claim legal compliance; your legal/compliance team must confirm hosting region, retention periods and consent handling before real data is loaded.

## 6. Effort estimate (rough)

| Work | Size |
|---|---|
| Storage adapter (2.1) | small (a few hours) |
| Direct-to-storage upload (2.2) | medium (about a day, includes a UI change) |
| `maxDuration` + memory (2.3 minimum) | small |
| Background jobs for import/recalculation (2.3 recommended) | medium to large (1–3 days) |
| Postgres locks + throttle (2.4) | small to medium (about a day, plus retest) |
| Supabase/Vercel setup, RLS, cron, CI migrations | small to medium (about a day) |

## 7. Alternative if the work above is not wanted now
The app runs unchanged on a **single always-on server** (a small VM or a container platform) with Supabase as the database: local disk for uploads and the in-memory lock and throttle are all fine there. Vercel + Supabase is the better fit once you want automatic scaling and no server upkeep.
