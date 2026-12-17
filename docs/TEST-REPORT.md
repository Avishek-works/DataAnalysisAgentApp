# Investohrapher – Campaign Intelligence Agent
## Test report: functionality, performance and user experience

**Test date:** 2026-12-17  ·  **Build tested:** production build (`next build` + `next start`)  ·  **Result:** 4 failing check(s) – see section 2

> This report is written for the product / operations team. Technical detail is kept in the evidence columns; each section starts with a plain-language summary.

## 1. Scorecard

| Area | Checks | ✅ Passed | ⚠️ Warnings | ❌ Failed |
|---|---:|---:|---:|---:|
| Functionality, data integrity & security (API level) | 85 | 83 | 2 | 0 |
| Devices, screens, accessibility & user flows (real browser) | 37 | 30 | 7 | 0 |
| Speed under load | 5 | 2 | 0 | 3 |
| Large data volume (scale) | 8 | 4 | 3 | 1 |
| Automated unit & integration tests (business rules) | 49 | 49 | 0 | 0 |
| **Total (excluding unit tests)** | **135** | **119** | **12** | **4** |

**How to read the icons:** ✅ works as intended · ⚠️ works, but something deserves attention · ❌ does not meet the requirement.

## 2. What you need to know

### Verdict in one paragraph

The core product works: every business rule held across all ~2,800 test contacts (one segment per contact, converted and opted-out people never reach a calling list, failed messages never counted as delivered, no double counting on re-uploads, no merging on name alone), permissions and security probes passed, exports/reports are valid, and the app is fast for **one** user on desktop and on a throttled phone (screens appear in 0.2–1.8 s). **Status after two fix rounds:** the login page (DEF-01), phone/tablet layout (DEF-03) and the smaller defects DEF-04/05/06/12 are fixed and re-tested. **One high-priority item remains before heavy use:** the Overview screen is too heavy for more than a handful of simultaneous users or very large data (DEF-02) – to be re-measured on hosted PostgreSQL (see `docs/DEPLOY-VERCEL-SUPABASE.md`).

### Defects found, most important first

| ID | Severity | Problem (plain language) | Who is affected | Evidence | Suggested fix |
|---|---|---|---|---|---|
| **DEF-01** | 🔴 High | **The Sign-in page cannot be reached after installation.** The page was “frozen” when the app was built (before any user existed), so it sends everyone to the first-time-setup page forever; the setup page also keeps showing its form. Signing in by API still works, which is why earlier smoke tests missed it. | Every user of a fresh production deployment | UX-01, UX-02, UX-21; `/login` answers `307 → /setup` with `Cache-Control: s-maxage=31536000` | Mark `/login` and `/setup` as always-dynamic (one line each, e.g. `export const dynamic = "force-dynamic"`) and make sure the build never reads the database **✅ FIXED & re-tested (2026-12-17)** |
| **DEF-02** | 🔴 High | **Overview is slow and does not scale.** One request takes ≈0.6 s with 2,800 contacts and ≈5 s with 27,000; requests are processed one after another, so 10 users wait ≈5.5 s each and with 25+ users nothing finishes inside 8 s. Other screens are fine (11–31 requests/s). | Everyone once several people use the app together or data grows | LOAD-02, LOAD-03, LOAD-04, SCALE-pages, SCALE-load | Cache the Overview numbers per dataset and refresh them after each import/recalculation; merge the many small queries; add indexes; **re-test on a hosted PostgreSQL** (this test used the embedded database, which handles one query at a time, so real numbers should be better – but the cost per request is the root cause) |
| **DEF-03** | 🟠 Medium | **Screens spill sideways on phones and tablets.** Contact profile (495 px too wide on a phone, 151 px even on a laptop), Reports (313 px phone, 175 px tablet landscape), Overview (58 px phone – a chart is 405 px wide on a 390 px screen). At 200 % text zoom Overview, Contacts and the profile all scroll sideways. | Calling team on phones/tablets; low-vision users | DEV-laptop, DEV-tablet-*, DEV-phone-*, DEV-charts, UX-23 | Let grid children shrink (`min-w-0`), put wide tables inside the scrolling wrapper, and give chart containers `min-w-0`; re-run the device matrix **✅ FIXED & re-tested (2026-12-17)** |
| **DEF-04** | 🟠 Medium | **Double-clicking “Record call” saves the call twice.** | Calling team (fast clickers, touch screens) | UX-22 | Guard against re-submission immediately on click (ref/lock) and ignore duplicate requests on the server **✅ FIXED & re-tested (2026-12-17)** |
| **DEF-05** | 🟠 Medium | **A bad campaign filter in the address bar shows the “page could not be loaded” error screen** (e.g. `/?campaign=abc`) instead of ignoring it. | Anyone with an old/edited link | UX-19 | Validate IDs in the filter parser and ignore invalid ones **✅ FIXED & re-tested (2026-12-17)** |
| **DEF-06** | 🟠 Medium | **Malformed IDs in API calls return “500 server error”** instead of “400/404” (no sensitive data leaked). | Integrations, support | SEC-06 (9 endpoints) | Validate the ID format once in the shared API wrapper **✅ FIXED & re-tested (2026-12-17)** |
| **DEF-07** | 🟡 Low–Med | **Large exports and reports are slow:** full contact export 36 s (CSV) / 42 s (Excel) and weekly report 34 s at 27,000 contacts; they work but feel hung. | Analysts with big data | SCALE-export, SCALE-report | Stream exports in bigger batches; report: reuse the cached Overview numbers; show progress |
| **DEF-08** | 🟡 Low–Med | **Accessibility:** low-contrast grey text on 202 elements (serious), one scrollable table not reachable by keyboard, no “skip to content” link (keyboard users Tab through 8 menu links on every page), some empty table headers and heading-order issues. | Low-vision and keyboard users | A11Y-*, UX-24 | Darken muted text colours (≥ 4.5:1), add `tabindex=0` to scroll wrappers, add a skip link |
| **DEF-09** | ⚪ Low | “Not found” pages answer with HTTP 200 (the friendly message is shown, but the status is wrong). | Monitoring/support | found while running REP-07 | Use the framework’s not-found status for streamed pages |
| **DEF-10** | ⚪ Low | Rows that were imported **with a warning** (e.g. unreadable date “yesterday”) are not listed in the downloadable issue report, so a user cannot see them. | Data stewards | IMP-13 | Include “imported with warnings” rows in the report |
| **DEF-11** | ⚪ Low | Mobile touch targets: many controls are smaller than the 44 px comfort size (see section 5.1). | Phone users | Touch-target table | Increase padding on mobile |

### Things to be aware of (not defects)

* Deleting a **sending** report also deletes its messages and the delivery statuses attached to them (the safety guard only protects the opposite direction, e.g. deleting a delivery report that updated earlier messages). The confirmation dialog explains what is removed.
* The “last administrator cannot be removed” rule could not be driven from outside (the admin id is shortened in the audit screen); it is covered by code review and unit logic only.
* Speed numbers come from one Windows machine with the embedded database; re-run `tests/e2e` against your real PostgreSQL and hosting before committing to capacity numbers.
* Only Chromium-based browsers (Chrome, Edge) and emulated devices were available – Safari/iOS and Firefox are untested.

### What worked well

* **Data integrity:** all 6,446 sent + 6,444 delivery + 533 broker rows accounted for; cumulative weekly broker files counted each registration once (285 unique); re-uploading a file changed nothing; messy numbers (`+91 98111-11101`, `(098111) 11102`, scientific notation, foreign numbers) handled; STOP reply became an opt-out; hostile names (`<img onerror>`, `=HYPERLINK(...)`) were escaped in screens and neutralised in exports.
* **Security:** brute-force lock-out (not bypassable with spoofed IP headers), cross-site requests blocked, role permissions enforced on every endpoint tested, demo and live data fully isolated, erasure removes the person from issue reports, no stack traces in errors.
* **Speed for one user:** desktop pages draw in 0.2–0.8 s (Overview 0.9–1.8 s); on a throttled phone (Fast-3G, 4× slower CPU) pages draw in 0.6–1.4 s; first-visit payload only 31–376 KB.
* **Large imports:** 40,000 messages imported in 44 s (≈920 rows/s) and 40,000 delivery rows in 36 s; full recalculation of 26,827 contacts in 14 s; memory stayed under 800 MB.
* **Workflows:** call logging, follow-ups, bulk assignment, opt-out, verified conversion, review-queue resolution, filters, sorting, paging, import wizard, settings, report generation and PDF download all worked from the browser.


## Fix round 1 (DEF-01, 04, 05, 06) – re-test result

| Item | What changed | Re-test |
|---|---|---|
| DEF-01 | `/login` and `/setup` forced dynamic | Login page reachable on fresh install; login UX tests pass |
| DEF-04 | Submit lock in `useMutation` (contact-actions) | UX-22 passes (double-click = same count as single click; test now compares against a single-click baseline) |
| DEF-05 | Filter parser ignores non-UUID `campaign` | SEC-03 / UX-19 pass |
| DEF-06 | API wrapper returns 404 for non-UUID `*id` path params; contact/report pages guard bad IDs | SEC-06 passes |
| **DEF-12 (new, fixed)** | Wrong password gave **no message**: the shared fetch helper treated the login 401 as "session expired" and reloaded the page. Only visible once DEF-01 was fixed. Login form now opts out (`noAuthRedirect`). | UX-01 passes |

Re-run totals: unit 49/49; functional 83 pass / 2 warn / 0 fail (was 82/2/1); browser 27 pass / 3 warn / 7 fail (was 22/3/12). Remaining browser fails are all DEF-03 (phone/tablet overflow) – not in this round.
Note: the brute-force test locks the test machine's IP, so the server is restarted between the functional and browser suites.


## Fix round 2 – DEF-03 (phone / tablet sideways scroll)

**Cause:** grids and flex rows let their children grow to the width of their content (wide tables, long timeline text, fixed-width filters), which pushed the whole page wider than the screen.
**Fix:** (1) global safety net in `globals.css` – grid columns default to `minmax(0,1fr)`, grid/flex children may shrink, long words wrap; (2) page grids on the contact profile and reports use `minmax(0,1fr)`; (3) filter bar, pagination, timeline rows wrap; (4) filter dropdowns and search box never exceed the screen (`max-w-[min(Xrem,100%)]`); (5) buttons and bar-chart labels can no longer force width.
**Re-test:** all 18 screens × 6 devices (320 px phone to 1920 px desktop) have **zero** horizontal overflow; charts fit every screen; the 200 % text-size test (UX-23) passes. Functional suite unchanged (83 pass / 2 warn / 0 fail).
**Browser suite now:** 30 pass / 7 warn / 0 fail (was 22/3/12 at first run). Warnings left: colour contrast, small touch targets, no skip link, scrollable-region focus (DEF-08, DEF-11).


## 3. How we tested

| Item | Detail |
|---|---|
| Application | Next.js 16 production build, single instance, embedded PostgreSQL (PGlite) – the same query code used with a hosted PostgreSQL |
| Machine | Windows 11, Node v24.16.0, Chrome 158.0.8127.108, Microsoft Edge (smoke test) |
| Data | Four realistic but fictional sample files (WhatsApp sending report ≈6.4k rows, delivery report, two cumulative weekly broker reports), a hand-built “messy” file (odd headers, bad numbers, duplicates, STOP reply, script/formula injection, Hindi names), and a generated 40,000-message file for the scale test |
| Users | Administrator, Analyst and Calling-team accounts, so permissions could be verified per role |
| Devices | Chrome emulating: desktop 1920×1080, laptop 1366×768, tablet portrait 820×1180, tablet landscape 1180×820, phone 390×844, small phone 320×568 (touch, device pixel ratio, mobile user-agent). Edge on desktop. |
| Network / CPU | Phone speed tests use “Fast 3G” (1.6 Mbit/s, 150 ms latency) and 4× slower CPU |
| Load | autocannon (HTTP load generator): 10 concurrent users per screen, ramp 1→50 users, mixed read/write |
| Accessibility | axe-core automated scan (WCAG A/AA rules) on desktop and phone for every screen |

**Not covered (limits of this test):** real phones/tablets and Safari/Firefox (only Chromium-based browsers were available – emulation approximates layout, touch and speed but not iOS/Android quirks); a hosted PostgreSQL server (numbers come from the embedded database on one machine); the AI narrative with a live API key (the safe fallback path was tested); manual screen-reader testing; penetration testing; legal/regulatory compliance.

**Pass criteria used:** pages load without console/network errors and without page-wide sideways scrolling; no critical accessibility violations; largest content paint ≤ 2.5 s on desktop and ≤ 4 s on a throttled phone (⚠️ up to 6 s); server answers ≤ 0.8 s typical; no errors under 10–50 concurrent users; every imported row accounted for; business rules (one segment per contact, opt-outs/converted never callable, failed ≠ delivered) hold across the whole data set.

## 4. Functional results

Plain-language summary: sign-in, permissions, imports, de-duplication, segmentation rules, calling workflow, exports, reports and security checks were all exercised against the running application.

### 4.1 Sign-in & sessions

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| AUTH-01 | Signed-out visitor is redirected to /login | ✅ | — |
| AUTH-02 | Every API route rejects anonymous callers (401) | ✅ | 12 endpoints checked |
| AUTH-03 | First-run setup rejects weak passwords | ✅ | — |
| AUTH-04 | First-run setup creates administrator and signs in | ✅ | — |
| AUTH-05 | Setup page is disabled after first admin (409) | ✅ | — |
| AUTH-06 | Session cookie is HttpOnly, SameSite=Lax, Secure | ✅ | — |
| AUTH-07 | Wrong password and unknown user give the same generic message | ✅ | — |
| AUTH-08 | Brute force is throttled (429 after repeated failures) | ✅ | — |
| AUTH-09 | Lock-out cannot be bypassed by spoofing X-Forwarded-For | ✅ | — |
| AUTH-10 | Cross-origin / cross-site state changes are blocked (403) | ✅ | — |
| AUTH-11 | Security headers present, no X-Powered-By | ✅ | — |
| AUTH-12 | Logout invalidates the session server-side | ✅ | — |

### 4.2 Roles & permissions

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| RBAC-00 | Admin creates analyst and calling-team users | ✅ | — |
| RBAC-01 | Calling-team role: can export calling list, cannot import/export data/settings/users/delete | ✅ | 11 permission checks |
| RBAC-02 | Analyst role: can import/export/report, cannot change settings, users, delete | ✅ | 8 permission checks |
| RBAC-03 | Pages respect roles (caller cannot open Data Imports > new) | ✅ | — |
| RBAC-04 | Admin password reset revokes that user's sessions | ✅ | — |
| RBAC-05 | Last active administrator cannot be demoted or disabled | ⚠️ | admin id is truncated in the audit UI, so the last-admin guard could not be driven from outside; verified by code review only |

### 4.3 First run

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| DATA-00 | Fresh live dataset shows a clear empty state (no fake data) | ✅ | — |

### 4.4 Data import

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| IMP-01 | Report type auto-detected (confident) for all 4 sample files | ✅ | — |
| IMP-02 | Header row found below title rows (row 4 in broker files) | ✅ | — |
| IMP-03 | Column mapping proposed for required fields (phone present in all) | ✅ | sending maps 9 fields |
| IMP-04 | Sending report imports; every row accounted for (nothing silently dropped) | ✅ | 6446 rows: 6311 imported, 135 flagged for review, 0 invalid in 5.1s |
| IMP-05 | Delivery report matches messages by Message ID (no new messages created) | ✅ | 6444/6444 matched in 3.1s |
| IMP-06 | Cumulative weekly broker reports: only new/changed rows counted | ✅ | 285 unique registrations across two overlapping reports |
| IMP-07 | Re-uploading the same file warns and adds nothing (no double count) | ✅ | messages stayed at 6446 |
| IMP-08 | Invalid uploads rejected with clear status (html-as-csv, txt, empty, fake xlsx, legacy xls, >25MB) | ✅ | — |
| IMP-09 | Hostile file name is sanitised (path traversal) | ✅ | — |
| IMP-10 | Messy CSV: unusual headers auto-mapped, type detected | ✅ | — |
| IMP-11 | Messy CSV: dry-run preview counts match what the import then does | ✅ | — |
| IMP-12 | Messy CSV: import outcome (1 missing-phone invalid, 1 duplicate, bad numbers flagged for review) | ✅ | imported 11, review 2, invalid 1, duplicate 1 |
| IMP-13 | Error report downloads (CSV + Excel) and lists rejected/duplicate rows | ⚠️ | row with unreadable date ('yesterday') was imported but is NOT listed in the issue report (imported-with-warning rows are hidden) |
| IMP-14 | Required field must be mapped before import (400); wrong mapping flagged in preview | ✅ | — |
| IMP-15 | Import status endpoint: unknown id returns 404 | ✅ | — |
| IMP-16 | Deleting a delivery report that updated earlier messages is refused (409) | ✅ | — |
| IMP-17 | Deleting an independent import removes its records and orphan contacts | ✅ | — |
| IMP-18 | Import blocked in demo mode (409) | ✅ | — |

### 4.5 Demo data isolation

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| DEMO-01 | Admin generates labelled demo dataset (separate from live) | ✅ | 2839 demo contacts in 8.1s |
| DEMO-02 | Live and demo data never mix (counts differ; live contact list has no demo contact) | ✅ | — |

### 4.6 Segmentation rules (checked across every contact)

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| SEG-01 | Contacts export: every mobile appears once (deduplicated master list) | ✅ | 2825 unique contacts |
| SEG-02 | Segment counts: each contact in exactly one of the 7 segments; page totals equal export | ✅ | Opted=51 Engaged=421 Converted=181 High-priority=1189 Potential=678 Delivery=282 Unmatched=23 |
| SEG-03 | Converted/opted-out/failed/needs-review contacts are never calling-eligible | ✅ | — |
| SEG-04 | A converted contact is never in a follow-up segment (Registered=yes ⇔ Converted) | ✅ | — |
| SEG-05 | Failed deliveries never count as delivered (failure segment has 0 delivered) | ✅ | — |
| SEG-06 | High-priority = ≥2 delivered; Potential < 2 delivered (default threshold) | ✅ | — |
| SEG-07 | Message and delivered totals reconcile with the dashboard KPIs | ✅ | 6459 messages, 5641 delivered |
| SEG-08 | Calling export excludes opted-out, converted, invalid contacts; priorities only High/Medium/Low | ✅ | 2288 eligible contacts, sorted by score |
| SEG-09 | Messy import: STOP reply → opted out; bad numbers flagged; foreign number kept foreign | ✅ | — |

### 4.7 Campaign attribution

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| ATT-01 | Converted export shows confirmed / probable / ambiguous / unattributed; ambiguous never forced to one campaign | ✅ | {"confirmed":131,"probable":46,"ambiguous":4} |
| ATT-02 | Registration date kept separate from import date (profile shows both) | ✅ | — |

### 4.8 Calling workflow

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| CALL-01 | Opt-out removes contact from calling list instantly and shows 'Do not contact' | ✅ | — |
| CALL-02 | Reversing an opt-out requires analyst/admin with reason (caller refused) | ✅ | — |
| CALL-03 | Calling-team user can log a call; outcome appears in history and changes priority | ✅ | score 55 → 70 |
| CALL-04 | Outcome rules: not-interested / number-unavailable / already-registered → not eligible | ✅ | — |
| CALL-05 | 'Do not contact' call outcome opts the contact out automatically | ✅ | — |
| CALL-06 | Repeated 'unable to reach' lowers then removes from calling list (max attempts) | ✅ | — |
| CALL-07 | Mark converted (verified) moves contact to Converted and out of calling list; undo works | ✅ | — |
| CALL-08 | Assignment: bulk assign (analyst), caller can only assign to self | ✅ | — |
| CALL-09 | Scheduled follow-up date can be set and cleared | ✅ | — |
| CALL-10 | Notes can be added; empty / oversized notes rejected | ✅ | — |
| CALL-11 | Contact profile explains the segment from real records | ✅ | — |
| CALL-12 | Phone numbers masked in lists; reveal is audit-logged | ✅ | — |

### 4.9 Manual review queue

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| REV-01 | Unlinked registrations appear in the review queue with open items | ✅ | 25 open items on page 1: low_confidence_match, unmatched_registration |
| REV-02 | Review item can be resolved ('not a WhatsApp contact') and reopened; analyst only | ✅ | — |
| REV-03 | Name-only match is queued, never auto-merged (candidates listed for a human) | ✅ | — |

### 4.10 Settings

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| SET-01 | Settings validate input (medium ≥ high rejected; out-of-range rejected; analyst forbidden) | ✅ | — |
| SET-02 | Raising the high-priority threshold re-segments contacts automatically (2→3→2) | ✅ | HP 1189→601, Potential 677→1265; recalculation 4657ms (incl. demo) |
| SET-03 | 'Mask phones in exports' setting masks contact export but not calling list | ✅ | — |

### 4.11 Exports

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| EXP-01 | CSV opens cleanly in Excel (UTF-8 BOM) with expected columns | ✅ | — |
| EXP-02 | Formula-injection names (=, +, @) are neutralised; phone numbers untouched | ✅ | — |
| EXP-03 | Excel export opens and matches the CSV row count | ✅ | — |
| EXP-04 | Campaign analysis export works; exports are audit-logged | ✅ | — |

### 4.12 Weekly report (PDF / Excel)

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| REP-01 | Weekly report generates with all required sections | ✅ | generated in 495ms |
| REP-02 | Report numbers match the dashboard for the same date range | ✅ | — |
| REP-03 | PDF download is a valid, multi-section PDF | ✅ | 4 pages, 14 KB, 172ms |
| REP-04 | Excel download has metrics, campaigns, segments, calling, narrative sheets | ✅ | — |
| REP-05 | AI narrative requested but not configured → falls back to rule-based text, says so | ✅ | — |
| REP-06 | Report can be filtered by campaign / influencer / broker | ✅ | — |
| REP-07 | Bad periods rejected (400); deleted report returns 404 | ✅ | — |

### 4.13 Security probes

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| SEC-01 | XSS: script/HTML in imported names is escaped everywhere | ✅ | — |
| SEC-02 | SQL-injection style input in search/sort/direction/page is harmless | ✅ | — |
| SEC-03 | Malformed IDs in filters do not crash pages (campaign=not-a-uuid) | ✅ | — |
| SEC-04 | Error responses never leak stack traces / SQL / file paths | ✅ | — |
| SEC-06 | Malformed IDs in API paths give 4xx, not 500 | ✅ | — |
| SEC-05 | Right-to-erasure removes contact, history and source-row copies | ✅ | — |

## 5. Devices, screens and user flows

### 5.1 Screen × device matrix

Each cell: ✅ loads cleanly, no sideways page scroll and no errors · ❌ problem (overflow in pixels or error) · The 18 screens are every page a user can open.

| Screen | desktop-1920 | laptop-1366 | tablet-portrait-820 | tablet-landscape-1180 | phone-390 | phone-small-320 |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| overview | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| campaigns | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| campaign-detail | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| segments | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| segment-high-priority | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| segment-converted | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| segment-review | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| calling | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| contacts | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| contact-profile | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| reports | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| report-detail | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| imports | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| import-new | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| settings-rules | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| settings-team | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| settings-data | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| settings-audit | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

**Touch-target and text-size audit** (controls smaller than 24×24 px, text under 11 px, controls shorter than the 44 px comfort size, per device across all screens):

| Device | Controls < 24 px | Controls < 44 px tall | Text < 11 px (elements) |
|---|---:|---:|---:|
| desktop-1920 | 352 | 738 | 0 |
| laptop-1366 | 294 | 732 | 0 |
| tablet-portrait-820 | 220 | 556 | 0 |
| tablet-landscape-1180 | 229 | 729 | 0 |
| phone-390 | 268 | 467 | 0 |
| phone-small-320 | 268 | 464 | 0 |

### 5.2 Checks per device, interaction flows and accessibility

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| DEV-desktop-1920 | desktop-1920: all 18 screens load, no page-level horizontal scroll, no console/network errors | ✅ | 18 screens OK |
| DEV-laptop-1366 | laptop-1366: all 18 screens load, no page-level horizontal scroll, no console/network errors | ✅ | 18 screens OK |
| DEV-tablet-portrait-820 | tablet-portrait-820: all 18 screens load, no page-level horizontal scroll, no console/network errors | ⚠️ | 220 controls smaller than 24×24 px across screens (touch-target guideline) |
| DEV-tablet-landscape-1180 | tablet-landscape-1180: all 18 screens load, no page-level horizontal scroll, no console/network errors | ⚠️ | 229 controls smaller than 24×24 px across screens (touch-target guideline) |
| DEV-phone-390 | phone-390: all 18 screens load, no page-level horizontal scroll, no console/network errors | ⚠️ | 268 controls smaller than 24×24 px across screens (touch-target guideline) |
| DEV-phone-small-320 | phone-small-320: all 18 screens load, no page-level horizontal scroll, no console/network errors | ⚠️ | 268 controls smaller than 24×24 px across screens (touch-target guideline) |
| DEV-charts | Charts render on every viewport and never exceed the screen width | ✅ | — |
| DEV-meta | Every screen has a title, lang attribute, viewport meta and one H1 | ✅ | — |
| DEV-text | No text smaller than 11px on phone | ✅ | — |

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| UX-01 | Login: wrong password shows a clear error; stays on login | ✅ | — |
| UX-02 | Login works with keyboard only (Tab, type, Enter) and lands on Overview | ✅ | — |
| UX-03 | Phone: sidebar collapses into a menu; menu opens, navigates and closes | ✅ | — |
| UX-04 | Demo/Live switch shows a clear DEMO banner and back | ✅ | — |
| UX-05 | Overview filters: date range, campaign, clear – KPIs and URL update | ✅ | all 6458 → 7d 0 |
| UX-06 | Each chart can switch to an accessible data table | ✅ | — |
| UX-07 | Contacts: live search (name / digits) and friendly no-results message | ✅ | — |
| UX-08 | Table sorting: click header toggles descending/ascending correctly | ✅ | — |
| UX-09 | Pagination: Next/Prev change rows and keep sort/filter | ✅ | — |
| UX-10 | Segmentation: clicking a category card opens its own detailed list | ✅ | — |
| UX-11 | Contact profile: reveal number, record a call, history updates | ✅ | — |
| UX-12 | Calling list: select rows, bulk-assign to a team member | ✅ | — |
| UX-13 | Review queue: resolve an item from the UI; list shrinks | ✅ | — |
| UX-14 | Import wizard (browser): upload → mapping → validate → import → summary | ✅ | — |
| UX-15 | Settings: change threshold, save, value persists after reload | ✅ | — |
| UX-16 | Reports: generate from the UI, view, download PDF | ✅ | — |
| UX-17 | Print view hides navigation chrome (report page) | ✅ | — |
| UX-18 | Network failure on save shows an error message (never silent) | ✅ | — |
| UX-19 | Unknown record shows a friendly 'not found' page (no crash screen) | ✅ | — |
| UX-20 | Browser Back keeps filters (history works) | ✅ | — |
| UX-21 | Session expiry sends user to login; sign-in returns to the app | ✅ | — |
| UX-22 | Double-click on 'Record call' submits only once | ✅ | — |
| UX-23 | 200% text zoom on phone: no page-level horizontal scroll (Overview, Contacts, Profile) | ✅ | — |
| UX-24 | Keyboard: Tab order reaches nav, controls show a visible focus ring | ⚠️ | no 'skip to content' link: keyboard users tab through all 8 nav links on every page |
| UX-25 | Slow network (Fast-3G + 4× CPU): Overview shows content within 10 s | ✅ | KPIs visible after 2.0s |
| UX-26 | Microsoft Edge smoke test: sign in and load 10 key screens without errors | ✅ | — |

### 5.3 Accessibility details (automated scan)

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| A11Y-desktop-1920 | Automated accessibility scan (axe-core) – desktop-1920 | ⚠️ | serious: color-contrast (104 elements) |
| A11Y-phone-390 | Automated accessibility scan (axe-core) – phone-390 | ⚠️ | serious: color-contrast, scrollable-region-focusable (100 elements) |

| Rule | Impact | What it means | Screens (desktop) | Screens (phone) | Elements |
|---|---|---|---|---|---:|
| `color-contrast` | serious | Elements must meet minimum color contrast ratio thresholds | campaign-detail, segment-high-priority, calling, contacts, contact-profile, imports, settings-team | campaign-detail, segment-high-priority, calling, contacts, contact-profile, settings-team | 202 |
| `scrollable-region-focusable` | serious | Scrollable region must have keyboard access | — | contact-profile, settings-audit | 2 |
| `heading-order` | moderate | Heading levels should only increase by one | overview, campaign-detail | overview, campaign-detail | 4 |
| `landmark-unique` | moderate | Landmarks should have a unique role or role/label/title (i.e. accessible name) combination | contact-profile, import-new | — | 2 |
| `empty-table-header` | minor | Table header text should not be empty | campaigns, reports, settings-team | campaigns, reports, settings-team | 6 |

### 5.4 Screenshots

| Screen | desktop-1920 | tablet-portrait-820 | phone-390 |
|---|---|---|---|
| overview | <img src="test-report/screens/desktop-1920-overview.jpg" width="300"> | <img src="test-report/screens/tablet-portrait-820-overview.jpg" width="170"> | <img src="test-report/screens/phone-390-overview.jpg" width="110"> |
| contacts | <img src="test-report/screens/desktop-1920-contacts.jpg" width="300"> | <img src="test-report/screens/tablet-portrait-820-contacts.jpg" width="170"> | <img src="test-report/screens/phone-390-contacts.jpg" width="110"> |
| calling | <img src="test-report/screens/desktop-1920-calling.jpg" width="300"> | <img src="test-report/screens/tablet-portrait-820-calling.jpg" width="170"> | <img src="test-report/screens/phone-390-calling.jpg" width="110"> |
| contact-profile | <img src="test-report/screens/desktop-1920-contact-profile.jpg" width="300"> | <img src="test-report/screens/tablet-portrait-820-contact-profile.jpg" width="170"> | <img src="test-report/screens/phone-390-contact-profile.jpg" width="110"> |

## 6. Performance

Plain-language summary: how fast screens appear for one person (desktop and a throttled phone), how many people the server can serve at once, and what happens with a much larger data set.

### 6.1 Page speed – laptop (no throttling)

| Screen | Server reply (TTFB) | First paint | **Main content (LCP)** warm | LCP first visit (no cache) | Layout shift | Data downloaded | JS | Requests |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| overview | ⚠️ 1.0 s | 1.3 s | ✅ 1.6 s | ✅ 1.1 s | 0 | 376 KB | 286 KB | 35 |
| campaigns | ✅ 114 ms | 336 ms | ✅ 336 ms | ✅ 380 ms | 0 | 248 KB | 159 KB | 34 |
| segments | ✅ 69 ms | 256 ms | ✅ 256 ms | ✅ 244 ms | 0 | 251 KB | 159 KB | 40 |
| high-priority list | ✅ 90 ms | 276 ms | ✅ 276 ms | ✅ 288 ms | 0 | 263 KB | 159 KB | 47 |
| calling | ✅ 130 ms | 328 ms | ✅ 728 ms | ✅ 348 ms | 0 | 258 KB | 160 KB | 38 |
| contacts | ✅ 99 ms | 292 ms | ✅ 292 ms | ✅ 292 ms | 0 | 263 KB | 159 KB | 46 |
| contact profile | ✅ 51 ms | 264 ms | ✅ 264 ms | ✅ 264 ms | 0 | 251 KB | 161 KB | 35 |
| report | ✅ 89 ms | 328 ms | ✅ 328 ms | ✅ 552 ms | 0 | 250 KB | 157 KB | 31 |

### 6.2 Page speed – phone on a slow connection (Fast 3G, 4× slower CPU)

| Screen | Server reply (TTFB) | First paint | **Main content (LCP)** warm | LCP first visit (no cache) | Layout shift | Data downloaded | JS | Requests |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| overview | ✅ 739 ms | 1.2 s | ✅ 1.2 s | ✅ 1.8 s | 0 | 362 KB | 286 KB | 17 |
| campaigns | ✅ 153 ms | 664 ms | ✅ 1.1 s | ✅ 1.1 s | 0 | 233 KB | 159 KB | 15 |
| segments | ✅ 153 ms | 556 ms | ✅ 992 ms | ✅ 980 ms | 0 | 237 KB | 159 KB | 23 |
| high-priority list | ✅ 156 ms | 736 ms | ✅ 1.1 s | ✅ 1.1 s | 0 | 248 KB | 159 KB | 30 |
| calling | ✅ 156 ms | 1.2 s | ✅ 1.2 s | ✅ 1.2 s | 0 | 240 KB | 160 KB | 15 |
| contacts | ✅ 153 ms | 624 ms | ✅ 1.1 s | ✅ 988 ms | 0 | 244 KB | 159 KB | 25 |
| contact profile | ✅ 153 ms | 704 ms | ✅ 1.2 s | ✅ 1.0 s | 0 | 237 KB | 161 KB | 17 |
| report | ✅ 156 ms | 872 ms | ✅ 872 ms | ✅ 1.2 s | 0 | 239 KB | 157 KB | 17 |

### 6.3 Page speed with the large data set (after importing 40,000 messages)

| Screen | Device | LCP before | LCP after | Server reply before | Server reply after |
|---|---|---:|---:|---:|---:|
| overview | laptop-1366 | 1.6 s | 6.0 s | 1.0 s | 5.4 s |
| campaigns | laptop-1366 | 336 ms | 1.1 s | 114 ms | 718 ms |
| segments | laptop-1366 | 256 ms | 304 ms | 69 ms | 116 ms |
| high-priority list | laptop-1366 | 276 ms | 308 ms | 90 ms | 117 ms |
| calling | laptop-1366 | 728 ms | 708 ms | 130 ms | 516 ms |
| contacts | laptop-1366 | 292 ms | 436 ms | 99 ms | 214 ms |
| contact profile | laptop-1366 | 264 ms | 272 ms | 51 ms | 66 ms |
| report | laptop-1366 | 328 ms | 256 ms | 89 ms | 52 ms |
| overview | phone-390 | 1.2 s | 5.6 s | 739 ms | 4.7 s |
| campaigns | phone-390 | 1.1 s | 1.6 s | 153 ms | 699 ms |
| segments | phone-390 | 992 ms | 596 ms | 153 ms | 153 ms |
| high-priority list | phone-390 | 1.1 s | 624 ms | 156 ms | 156 ms |
| calling | phone-390 | 1.2 s | 980 ms | 156 ms | 322 ms |
| contacts | phone-390 | 1.1 s | 636 ms | 153 ms | 208 ms |
| contact profile | phone-390 | 1.2 s | 640 ms | 153 ms | 157 ms |
| report | phone-390 | 872 ms | 1.2 s | 156 ms | 154 ms |

### 6.4 Server throughput and concurrency

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| LOAD-01 | Single-user server response time per screen (median of 5, HTML) | ✅ | /=601ms /contacts=83ms /campaigns=76ms /segments=41ms /calling=114ms /segments/high_pri=52ms /contacts/0b8557f2=32ms |
| LOAD-02 | 10 concurrent users × 8 s on each screen: no errors, non-2xx or timeouts | ❌ | Overview: only 1 request/s (10 users → median 5.5 s, slowest 1% 5.5 s). Other screens 11–31 req/s, no errors. [verdict re-evaluated from the raw measurements with the stricter rule: ≥5 req/s and slowest 1% ≤ 5 s at 10 users] |
| LOAD-03 | Ramp on Overview (heaviest screen): 1 → 5 → 10 → 25 → 50 concurrent users | ❌ | Overview ramp: 1 user 2 req/s · 5 users 1 req/s (median 2.7 s) · 10 users median 6.7 s · 25 and 50 users: no request finished within the 8 s window (queue builds up). [verdict re-evaluated from the raw measurements with the stricter rule: ≥5 req/s and slowest 1% ≤ 5 s at 10 users] |
| LOAD-04 | Mixed read + write traffic: 20 users reading while calls are being logged | ❌ | While 20 users were hitting Contacts, no read finished and only 1 write completed in 10 s – the server was saturated by the earlier Overview queue. [verdict re-evaluated from the raw measurements with the stricter rule: ≥5 req/s and slowest 1% ≤ 5 s at 10 users] |
| LOAD-05 | Memory stays bounded after the load run | ✅ | 634 MB → 728 MB |

**10 concurrent users on each screen (8 s each):**

| Screen | Requests / s | Median reply | Slowest 1 % | Errors / timeouts / non-2xx |
|---|---:|---:|---:|---|
| / | 1 | 5.5 s | 5.5 s | 0 / 0 / 0 |
| /contacts | 11 | 642 ms | 2.7 s | 0 / 0 / 0 |
| /campaigns | 14 | 683 ms | 765 ms | 0 / 0 / 0 |
| /segments | 26 | 368 ms | 537 ms | 0 / 0 / 0 |
| /calling | 11 | 864 ms | 1.6 s | 0 / 0 / 0 |
| /segments/high_priority | 19 | 481 ms | 963 ms | 0 / 0 / 0 |
| /contacts/{id} | 31 | 304 ms | 472 ms | 0 / 0 / 0 |

**Ramp on the Overview screen:**

| Concurrent users | Requests / s | Median reply | Slowest 1 % | Failures |
|---:|---:|---:|---:|---|
| 1 | 2 | 584 ms | 855 ms | 0 |
| 5 | 1 | 2.7 s | 2.9 s | 0 |
| 10 | 1 | 6.7 s | 6.7 s | 0 |
| 25 | 0 | 0 ms | 0 ms | 0 |
| 50 | 0 | 0 ms | 0 ms | 0 |

### 6.5 Data-processing speed

| Operation | Size | Time |
|---|---|---:|
| Import sending | 6,446 rows | 5.1 s |
| Import delivery | 6,444 rows | 3.1 s |
| Import reg1 | 248 rows | 1.3 s |
| Import reg2 | 285 rows | 1.5 s |
| Generate demo data (4 imports + recalculation) | ≈2,800 contacts, 6,400 messages | 7.5 s |
| Change a setting → recalculate all segments & scores (live + demo) | ≈5,500 contacts | 1.9 s |
| Generate weekly report | ≈2,800 contacts | 447 ms |
| Render PDF | — | 154 ms |
| **Scale:** import message report | 40,000 rows | 43.5 s (921 rows/s) |
| **Scale:** import delivery report | 40,000 rows | 35.5 s (1128 rows/s) |
| **Scale:** full recalculation | all contacts | 14.4 s |
| **Scale:** export all contacts | CSV 11 MB / Excel 1.8 MB | 36.2 s / 41.7 s |
| **Scale:** weekly report / PDF | — | 34.5 s / 131 ms |

### 6.6 Large-volume test details

| ID | What was checked | Result | Evidence / note |
|---|---|:---:|---|
| SCALE-message | Import 40,000-row message report (5.9 MB) | ✅ | upload+preview 1.9s, import+recalc 43.5s (921 rows/s) |
| SCALE-delivery | Import 40,000-row delivery report (3.1 MB) | ✅ | upload+preview 3.1s, import+recalc 35.5s (1128 rows/s) |
| SCALE-recompute | Full recalculation of segments/scores after the big import | ✅ | 14.4s for 26,827 contacts |
| SCALE-pages | Screen response time with the large data set (single user, median of 5) | ⚠️ | >3 s: / 5185ms |
| SCALE-export | Export the full contact list (CSV and Excel) | ⚠️ | CSV 36.2 s (11 MB), Excel 41.7 s (1.8 MB) for 26,827 contacts – works, but slow enough that a browser user will wonder if it hung. [verdict re-evaluated from the raw measurements with the stricter rule: ≥5 req/s and slowest 1% ≤ 5 s at 10 users] |
| SCALE-load | 10 concurrent users on Overview and Contacts with the large data set | ❌ | With 26,827 contacts the Overview takes ≈5 s per request, so 10 users completed 0 requests in 10 s (Contacts also starved by the queue). [verdict re-evaluated from the raw measurements with the stricter rule: ≥5 req/s and slowest 1% ≤ 5 s at 10 users] |
| SCALE-report | Weekly report + PDF generation with the large data set | ⚠️ | Report generation 34.5 s (PDF render only 0.1 s) with 26,827 contacts. [verdict re-evaluated from the raw measurements with the stricter rule: ≥5 req/s and slowest 1% ≤ 5 s at 10 users] |
| SCALE-memory | Server memory after the large import and load | ✅ | 729 MB before → 784 MB after |

## 7. Automated unit & integration tests

49 of 49 automated tests pass. They cover the business rules directly (phone & date parsing, column mapping, segmentation, attribution, priority scoring, insight statistics) and an end-to-end pipeline on an embedded database.

| Test group | Tests | Passed |
|---|---:|---:|
| domain.test.ts › normalizePhone | 14 | 14 |
| domain.test.ts › parseDateValue | 6 | 6 |
| domain.test.ts › status & value normalisation | 6 | 6 |
| domain.test.ts › column mapping & report detection | 3 | 3 |
| domain.test.ts › segmentation | 4 | 4 |
| domain.test.ts › attribution | 4 | 4 |
| domain.test.ts › calling priority | 3 | 3 |
| domain.test.ts › insights | 2 | 2 |
| domain.test.ts › review regressions | 3 | 3 |
| integration.test.ts › end-to-end pipeline on the demo dataset | 4 | 4 |

### Static checks

| Check | Result | Detail |
|---|:---:|---|
| TypeScript type-check | ✅ | 0 errors |
| Lint (src) | ⚠️ | 0 errors, 5 minor warnings (internal links using window.location, one unused import) |
| Production build | ✅ | next build compiles; 45 routes; one tracing warning in storage.ts |

## 8. How to repeat these tests

```bash
npm run build
powershell -File tests/e2e/reset.ps1          # fresh database + production server on :3124
node tests/e2e/functional.mjs                  # API / security / data integrity
node tests/e2e/browser.mjs                     # devices, UX flows, accessibility, page speed
node tests/e2e/load.mjs load                   # concurrency
node tests/e2e/load.mjs scale 40000            # large-volume import
node tests/e2e/browser.mjs perf scale          # page speed with large data
npx vitest run                                 # unit + integration tests
node tests/e2e/make-report.mjs                 # rebuild this report
```

Test IDs in this report match the `id` field in `docs/test-report/results-*.json`. Raw measurements: `perf-*.json`, `layout.json`, `axe.json`, `metrics-*.json`.