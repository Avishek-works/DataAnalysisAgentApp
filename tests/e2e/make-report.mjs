// Builds docs/TEST-REPORT.md from the JSON results written by the suites.
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const D = path.resolve("docs/test-report");
const rd = (n, d = null) => { try { return JSON.parse(fs.readFileSync(path.join(D, n), "utf8")); } catch { return d; } };
const fn = rd("results-functional.json", []), br = rd("results-browser.json", []), ld = rd("results-load-load.json", []), sc = rd("results-load-scale.json", []);
const mf = rd("metrics-functional.json", {}), ml = rd("metrics-load.json", {}), ms = rd("metrics-scale.json", {});
const layout = rd("layout.json", []), axe = rd("axe.json", []);
const perfB = rd("perf-baseline.json", []), perfS = rd("perf-scale.json", []);
const unit = rd("unit.json", null), stat = rd("static.json", {});
const findings = fs.existsSync(path.join(D, "findings.md")) ? fs.readFileSync(path.join(D, "findings.md"), "utf8") : "_No findings file._";

const ICON = { PASS: "✅", WARN: "⚠️", FAIL: "❌", SKIP: "⏭️" };
const esc = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
const sec = (ms) => (ms == null ? "—" : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);
const all = [...fn, ...br, ...ld, ...sc];
const count = (rs) => rs.reduce((a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a), { PASS: 0, WARN: 0, FAIL: 0, SKIP: 0 });
const total = count(all);
const cv = (() => { try { return execSync('powershell -NoProfile -Command "(Get-Item \'C:/Program Files/Google/Chrome/Application/chrome.exe\').VersionInfo.ProductVersion"', { encoding: "utf8" }).trim(); } catch { return "n/a"; } })();

let unitCount = { pass: 0, fail: 0, groups: [] };
if (unit) {
  const g = {};
  for (const f of unit.testResults) for (const a of f.assertionResults) {
    const k = `${path.basename(f.name)} › ${a.ancestorTitles.join(" › ")}`;
    (g[k] ||= []).push(a);
    a.status === "passed" ? unitCount.pass++ : unitCount.fail++;
  }
  unitCount.groups = Object.entries(g);
}

const out = [];
const P = (s = "") => out.push(s);
const areaTable = (rs) => {
  P("| ID | What was checked | Result | Evidence / note |");
  P("|---|---|:---:|---|");
  for (const r of rs) P(`| ${r.id} | ${esc(r.title)} | ${ICON[r.status]} | ${esc(r.note) || "—"} |`);
  P();
};
const byArea = (rs) => rs.reduce((m, r) => ((m[r.area] ||= []).push(r), m), {});

P("# Investohrapher – Campaign Intelligence Agent");
P("## Test report: functionality, performance and user experience");
P();
P(`**Test date:** ${new Date().toISOString().slice(0, 10)}  ·  **Build tested:** production build (\`next build\` + \`next start\`)  ·  **Result:** ${total.FAIL === 0 ? "no blocking failures" : `${total.FAIL} failing check(s) – see section 2`}`);
P();
P("> This report is written for the product / operations team. Technical detail is kept in the evidence columns; each section starts with a plain-language summary.");
P();
P("## 1. Scorecard");
P();
P("| Area | Checks | ✅ Passed | ⚠️ Warnings | ❌ Failed |");
P("|---|---:|---:|---:|---:|");
const groups = [["Functionality, data integrity & security (API level)", fn], ["Devices, screens, accessibility & user flows (real browser)", br], ["Speed under load", ld], ["Large data volume (scale)", sc]];
for (const [n, rs] of groups) { const c = count(rs); P(`| ${n} | ${rs.length} | ${c.PASS} | ${c.WARN} | ${c.FAIL} |`); }
if (unit) P(`| Automated unit & integration tests (business rules) | ${unitCount.pass + unitCount.fail} | ${unitCount.pass} | 0 | ${unitCount.fail} |`);
P(`| **Total (excluding unit tests)** | **${all.length}** | **${total.PASS}** | **${total.WARN}** | **${total.FAIL}** |`);
P();
P("**How to read the icons:** ✅ works as intended · ⚠️ works, but something deserves attention · ❌ does not meet the requirement.");
P();
P("## 2. What you need to know");
P();
P(findings);
P();
P("## 3. How we tested");
P();
P("| Item | Detail |");
P("|---|---|");
P(`| Application | Next.js 16 production build, single instance, embedded PostgreSQL (PGlite) – the same query code used with a hosted PostgreSQL |`);
P(`| Machine | Windows 11, Node ${process.version}, Chrome ${cv}, Microsoft Edge (smoke test) |`);
P("| Data | Four realistic but fictional sample files (WhatsApp sending report ≈6.4k rows, delivery report, two cumulative weekly broker reports), a hand-built “messy” file (odd headers, bad numbers, duplicates, STOP reply, script/formula injection, Hindi names), and a generated 40,000-message file for the scale test |");
P("| Users | Administrator, Analyst and Calling-team accounts, so permissions could be verified per role |");
P("| Devices | Chrome emulating: desktop 1920×1080, laptop 1366×768, tablet portrait 820×1180, tablet landscape 1180×820, phone 390×844, small phone 320×568 (touch, device pixel ratio, mobile user-agent). Edge on desktop. |");
P("| Network / CPU | Phone speed tests use “Fast 3G” (1.6 Mbit/s, 150 ms latency) and 4× slower CPU |");
P("| Load | autocannon (HTTP load generator): 10 concurrent users per screen, ramp 1→50 users, mixed read/write |");
P("| Accessibility | axe-core automated scan (WCAG A/AA rules) on desktop and phone for every screen |");
P();
P("**Not covered (limits of this test):** real phones/tablets and Safari/Firefox (only Chromium-based browsers were available – emulation approximates layout, touch and speed but not iOS/Android quirks); a hosted PostgreSQL server (numbers come from the embedded database on one machine); the AI narrative with a live API key (the safe fallback path was tested); manual screen-reader testing; penetration testing; legal/regulatory compliance.");
P();
P("**Pass criteria used:** pages load without console/network errors and without page-wide sideways scrolling; no critical accessibility violations; largest content paint ≤ 2.5 s on desktop and ≤ 4 s on a throttled phone (⚠️ up to 6 s); server answers ≤ 0.8 s typical; no errors under 10–50 concurrent users; every imported row accounted for; business rules (one segment per contact, opt-outs/converted never callable, failed ≠ delivered) hold across the whole data set.");
P();

P("## 4. Functional results");
P();
P("Plain-language summary: sign-in, permissions, imports, de-duplication, segmentation rules, calling workflow, exports, reports and security checks were all exercised against the running application.");
P();
const labels = { Auth: "4.1 Sign-in & sessions", Access: "4.2 Roles & permissions", Data: "4.3 First run", Import: "4.4 Data import", Demo: "4.5 Demo data isolation", Segments: "4.6 Segmentation rules (checked across every contact)", Attribution: "4.7 Campaign attribution", Calling: "4.8 Calling workflow", Review: "4.9 Manual review queue", Settings: "4.10 Settings", Export: "4.11 Exports", Report: "4.12 Weekly report (PDF / Excel)", Security: "4.13 Security probes" };
const fa = byArea(fn);
for (const [k, label] of Object.entries(labels)) if (fa[k]) { P(`### ${label}`); P(); areaTable(fa[k]); }

P("## 5. Devices, screens and user flows");
P();
P("### 5.1 Screen × device matrix");
P();
P("Each cell: ✅ loads cleanly, no sideways page scroll and no errors · ❌ problem (overflow in pixels or error) · The 18 screens are every page a user can open.");
P();
const devs = [...new Set(layout.map((r) => r.device))];
const pages = [...new Set(layout.map((r) => r.page))];
P(`| Screen | ${devs.join(" | ")} |`);
P(`|---|${devs.map(() => ":---:").join("|")}|`);
for (const p of pages) {
  const cells = devs.map((d) => { const r = layout.find((x) => x.device === d && x.page === p); if (!r) return "—"; if (r.status >= 400 || r.status === 0) return `❌ HTTP ${r.status}`; if (r.over > 1) return `❌ +${r.over}px`; if (r.errors?.length) return "❌ error"; return "✅"; });
  P(`| ${p} | ${cells.join(" | ")} |`);
}
P();
P("**Touch-target and text-size audit** (controls smaller than 24×24 px, text under 11 px, controls shorter than the 44 px comfort size, per device across all screens):");
P();
P("| Device | Controls < 24 px | Controls < 44 px tall | Text < 11 px (elements) |");
P("|---|---:|---:|---:|");
for (const d of devs) { const rs = layout.filter((r) => r.device === d); P(`| ${d} | ${rs.reduce((a, r) => a + (r.small || 0), 0)} | ${rs.reduce((a, r) => a + (r.under44 || 0), 0)} | ${rs.reduce((a, r) => a + (r.tiny || 0), 0)} |`); }
P();
P("### 5.2 Checks per device, interaction flows and accessibility");
P();
areaTable(br.filter((r) => r.area === "Devices"));
areaTable(br.filter((r) => r.area === "UX"));
P("### 5.3 Accessibility details (automated scan)");
P();
areaTable(br.filter((r) => r.area === "Accessibility"));
if (axe.length) {
  const m = {};
  for (const a of axe) { const k = a.id; (m[k] ||= { impact: a.impact, help: a.help, desk: new Set(), ph: new Set(), nodes: 0 }); (a.device.startsWith("desktop") ? m[k].desk : m[k].ph).add(a.page); m[k].nodes += a.nodes; }
  P("| Rule | Impact | What it means | Screens (desktop) | Screens (phone) | Elements |");
  P("|---|---|---|---|---|---:|");
  for (const [k, v] of Object.entries(m).sort((a, b) => ["critical", "serious", "moderate", "minor"].indexOf(a[1].impact) - ["critical", "serious", "moderate", "minor"].indexOf(b[1].impact)))
    P(`| \`${k}\` | ${v.impact} | ${esc(v.help)} | ${[...v.desk].join(", ") || "—"} | ${[...v.ph].join(", ") || "—"} | ${v.nodes} |`);
  P();
} else P("_No accessibility violations were reported._\n");
P("### 5.4 Screenshots");
P();
const shots = ["overview", "contacts", "calling", "contact-profile"];
const sd = ["desktop-1920", "tablet-portrait-820", "phone-390"];
P(`| Screen | ${sd.join(" | ")} |`);
P(`|---|${sd.map(() => "---").join("|")}|`);
for (const s of shots) P(`| ${s} | ${sd.map((d) => (fs.existsSync(path.join(D, "screens", `${d}-${s}.jpg`)) ? `<img src="test-report/screens/${d}-${s}.jpg" width="${d.startsWith("desktop") ? 300 : d.startsWith("tablet") ? 170 : 110}">` : "—")).join(" | ")} |`);
P();

P("## 6. Performance");
P();
P("Plain-language summary: how fast screens appear for one person (desktop and a throttled phone), how many people the server can serve at once, and what happens with a much larger data set.");
P();
const grade = (v, good, ok) => (v == null ? "—" : v <= good ? "✅" : v <= ok ? "⚠️" : "❌");
const perfTable = (rows, dev) => {
  P("| Screen | Server reply (TTFB) | First paint | **Main content (LCP)** warm | LCP first visit (no cache) | Layout shift | Data downloaded | JS | Requests |");
  P("|---|---:|---:|---:|---:|---:|---:|---:|---:|");
  const [g1, g2] = dev.startsWith("phone") ? [4000, 6000] : [2500, 4000];
  for (const r of rows.filter((x) => x.device === dev)) P(`| ${r.page} | ${grade(r.warm.ttfb, 800, 1800)} ${sec(r.warm.ttfb)} | ${sec(r.warm.fcp)} | ${grade(r.warm.lcp, g1, g2)} ${sec(r.warm.lcp)} | ${grade(r.cold.lcp, g1, g2)} ${sec(r.cold.lcp)} | ${r.cold.cls} | ${r.cold.transferKB} KB | ${r.cold.jsKB} KB | ${r.cold.requests} |`);
  P();
};
P("### 6.1 Page speed – laptop (no throttling)");
P();
perfTable(perfB, "laptop-1366");
P("### 6.2 Page speed – phone on a slow connection (Fast 3G, 4× slower CPU)");
P();
perfTable(perfB, "phone-390");
if (perfS.length) {
  P("### 6.3 Page speed with the large data set (after importing 40,000 messages)");
  P();
  P("| Screen | Device | LCP before | LCP after | Server reply before | Server reply after |");
  P("|---|---|---:|---:|---:|---:|");
  for (const r of perfS) { const b = perfB.find((x) => x.device === r.device && x.page === r.page); P(`| ${r.page} | ${r.device} | ${sec(b?.warm.lcp)} | ${sec(r.warm.lcp)} | ${sec(b?.warm.ttfb)} | ${sec(r.warm.ttfb)} |`); }
  P();
}
P("### 6.4 Server throughput and concurrency");
P();
areaTable(ld);
if (ml.pages?.length) {
  P("**10 concurrent users on each screen (8 s each):**");
  P();
  P("| Screen | Requests / s | Median reply | Slowest 1 % | Errors / timeouts / non-2xx |");
  P("|---|---:|---:|---:|---|");
  for (const r of ml.pages) P(`| ${r.url.replace(/[0-9a-f-]{36}/, "{id}")} | ${r.rps} | ${sec(r.p50)} | ${sec(r.p99)} | ${r.errors} / ${r.timeouts} / ${r.non2xx} |`);
  P();
}
if (ml.ramp?.length) {
  P("**Ramp on the Overview screen:**");
  P();
  P("| Concurrent users | Requests / s | Median reply | Slowest 1 % | Failures |");
  P("|---:|---:|---:|---:|---|");
  for (const r of ml.ramp) P(`| ${r.connections} | ${r.rps} | ${sec(r.p50)} | ${sec(r.p99)} | ${r.errors + r.timeouts + r.non2xx} |`);
  P();
}
P("### 6.5 Data-processing speed");
P();
P("| Operation | Size | Time |");
P("|---|---|---:|");
const im = mf.imports || {};
for (const [k, v] of Object.entries(im)) P(`| Import ${k} | ${v.rows?.toLocaleString("en-IN")} rows | ${sec(v.ms)} |`);
const t = mf.timings || {};
if (t.demoSeedMs) P(`| Generate demo data (4 imports + recalculation) | ≈2,800 contacts, 6,400 messages | ${sec(t.demoSeedMs)} |`);
if (t.settingsRecomputeMs) P(`| Change a setting → recalculate all segments & scores (live + demo) | ≈5,500 contacts | ${sec(t.settingsRecomputeMs)} |`);
if (t.reportGenMs) P(`| Generate weekly report | ≈2,800 contacts | ${sec(t.reportGenMs)} |`);
if (t.pdfMs) P(`| Render PDF | — | ${sec(t.pdfMs)} |`);
for (const [k, v] of Object.entries(ms.imports || {})) P(`| **Scale:** import ${k} report | ${v.rows?.toLocaleString("en-IN")} rows | ${sec(v.importMs)} (${v.rowsPerSec} rows/s) |`);
if (ms.recomputeMs) P(`| **Scale:** full recalculation | all contacts | ${sec(ms.recomputeMs)} |`);
if (ms.export) P(`| **Scale:** export all contacts | CSV ${ms.export.csvMB} MB / Excel ${ms.export.xlsxMB} MB | ${sec(ms.export.csvMs)} / ${sec(ms.export.xlsxMs)} |`);
if (ms.report) P(`| **Scale:** weekly report / PDF | — | ${sec(ms.report.genMs)} / ${sec(ms.report.pdfMs)} |`);
P();
if (sc.length) { P("### 6.6 Large-volume test details"); P(); areaTable(sc); }

P("## 7. Automated unit & integration tests");
P();
if (unit) {
  P(`${unitCount.pass} of ${unitCount.pass + unitCount.fail} automated tests pass. They cover the business rules directly (phone & date parsing, column mapping, segmentation, attribution, priority scoring, insight statistics) and an end-to-end pipeline on an embedded database.`);
  P();
  P("| Test group | Tests | Passed |");
  P("|---|---:|---:|");
  for (const [k, v] of unitCount.groups) P(`| ${esc(k)} | ${v.length} | ${v.filter((x) => x.status === "passed").length} |`);
  P();
}
if (stat.rows) { P("### Static checks"); P(); P("| Check | Result | Detail |"); P("|---|:---:|---|"); for (const r of stat.rows) P(`| ${r.name} | ${ICON[r.status]} | ${esc(r.note)} |`); P(); }

P("## 8. How to repeat these tests");
P();
P("```bash");
P("npm run build");
P("powershell -File tests/e2e/reset.ps1          # fresh database + production server on :3124");
P("node tests/e2e/functional.mjs                  # API / security / data integrity");
P("node tests/e2e/browser.mjs                     # devices, UX flows, accessibility, page speed");
P("node tests/e2e/load.mjs load                   # concurrency");
P("node tests/e2e/load.mjs scale 40000            # large-volume import");
P("node tests/e2e/browser.mjs perf scale          # page speed with large data");
P("npx vitest run                                 # unit + integration tests");
P("node tests/e2e/make-report.mjs                 # rebuild this report");
P("```");
P();
P("Test IDs in this report match the `id` field in `docs/test-report/results-*.json`. Raw measurements: `perf-*.json`, `layout.json`, `axe.json`, `metrics-*.json`.");
fs.writeFileSync(path.resolve("docs/TEST-REPORT.md"), out.join("\n"));
console.log("wrote docs/TEST-REPORT.md", out.length, "lines");
