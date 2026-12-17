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
