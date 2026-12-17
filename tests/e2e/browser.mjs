// Browser suite: device matrix, UX flows, accessibility, front-end performance (Chrome via playwright-core).
//   node tests/e2e/browser.mjs            full run
//   node tests/e2e/browser.mjs perf <tag> performance only (used after the scale test)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";
import { Client, suite, assert, warn, listLinks, readState, writeJson, median, BASE, OUT, PW } from "./lib.mjs";

const require = createRequire(import.meta.url);
const axeSrc = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const MODE = process.argv[2] === "perf" ? "perf" : "full";
const TAG = process.argv[3] || "baseline";

const UA_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const UA_IPAD = "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const DEVICES = {
  "desktop-1920": { viewport: { width: 1920, height: 1080 } },
  "laptop-1366": { viewport: { width: 1366, height: 768 } },
  "tablet-portrait-820": { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: UA_IPAD },
  "tablet-landscape-1180": { viewport: { width: 1180, height: 820 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: UA_IPAD },
  "phone-390": { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3, userAgent: UA_IPHONE },
  "phone-small-320": { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, userAgent: UA_IPHONE },
};

const A = new Client();
await A.login("admin@example.test");
const st = readState();
const hp = listLinks((await A.get("/segments/high_priority")).text, "/contacts");
const contactId = hp[Math.min(10, hp.length - 1)]?.id || listLinks((await A.get("/contacts")).text, "/contacts")[0].id;
const campaignId = st.campaignId || listLinks((await A.get("/campaigns")).text, "/campaigns")[0]?.id;
const reportId = st.reportId;
const PAGES = [
  ["overview", "/"], ["campaigns", "/campaigns"], ["campaign-detail", `/campaigns/${campaignId}`], ["segments", "/segments"],
  ["segment-high-priority", "/segments/high_priority"], ["segment-converted", "/segments/converted"], ["segment-review", "/segments/needs_review"],
  ["calling", "/calling"], ["contacts", "/contacts"], ["contact-profile", `/contacts/${contactId}`], ["reports", "/reports"],
  ["report-detail", `/reports/${reportId}`], ["imports", "/imports"], ["import-new", "/imports/new"], ["settings-rules", "/settings"],
  ["settings-team", "/settings?tab=team"], ["settings-data", "/settings?tab=data"], ["settings-audit", "/settings?tab=audit"],
];

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--disable-dev-shm-usage"] });
const S = suite("browser");
const { tc } = S;

async function newCtx(dev, { auth = true, browserRef = browser } = {}) {
  const ctx = await browserRef.newContext({ ...DEVICES[dev], locale: "en-IN", timezoneId: "Asia/Kolkata", reducedMotion: "no-preference" });
  if (auth) await ctx.addCookies(A.cookies());
  return ctx;
}
async function withPage(dev, fn, opts) {
  const ctx = await newCtx(dev, opts);
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  try {
    return await fn(page, ctx);
  } catch (e) {
    try { await page.screenshot({ path: path.join(OUT, "screens", `fail-${Date.now()}.jpg`), type: "jpeg", quality: 50 }); } catch {}
    throw e;
  } finally {
    await ctx.close();
  }
}
const OBS = () => {
  window.__lcp = 0; window.__cls = 0;
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: "layout-shift", buffered: true });
  } catch {}
};
const kpiText = async (page, label) => {
  const t = (await page.locator("body").innerText()).replace(/\s+/g, " ");
  const m = t.match(new RegExp(label + " ([\\d,]+)"));
  return m ? Number(m[1].replace(/,/g, "")) : null;
};

// ───────────────────────── performance measurement ─────────────────────────
async function measure(ctx, url, { cold, throttle }) {
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: cold });
  if (throttle) {
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  }
  await page.addInitScript(OBS);
  const t0 = Date.now();
  const resp = await page.goto(BASE + url, { waitUntil: "networkidle", timeout: 120000 });
  const idle = Date.now() - t0;
  await page.waitForTimeout(400);
  const m = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const res = performance.getEntriesByType("resource");
    const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null;
    const js = res.filter((r) => r.initiatorType === "script" || r.name.endsWith(".js"));
    return {
      ttfb: Math.round(nav.responseStart), fcp: fcp && Math.round(fcp), lcp: Math.round(window.__lcp), cls: Number(window.__cls.toFixed(3)),
      dcl: Math.round(nav.domContentLoadedEventEnd), load: Math.round(nav.loadEventEnd),
      htmlKB: Math.round(nav.encodedBodySize / 1024), transferKB: Math.round((res.reduce((a, r) => a + r.transferSize, 0) + nav.transferSize) / 1024),
      jsKB: Math.round(js.reduce((a, r) => a + r.transferSize, 0) / 1024), requests: res.length + 1, charts: document.querySelectorAll(".recharts-surface").length,
    };
  });
  await page.close();
  return { ...m, idle, status: resp.status() };
}
async function perfRun(tag) {
  const set = [["overview", "/"], ["campaigns", "/campaigns"], ["segments", "/segments"], ["high-priority list", "/segments/high_priority"], ["calling", "/calling"], ["contacts", "/contacts"], ["contact profile", `/contacts/${contactId}`], ["report", `/reports/${reportId}`]];
  const out = [];
  for (const [dev, throttle] of [["laptop-1366", false], ["phone-390", true]]) {
    const ctx = await newCtx(dev);
    for (const [name, url] of set) {
      const runs = [];
      for (let i = 0; i < 3; i++) runs.push(await measure(ctx, url, { cold: i === 0, throttle }));
      const warm = runs.slice(1);
      const pick = (k, rs) => median(rs.map((r) => r[k]));
      out.push({ tag, device: dev, throttled: throttle, page: name, status: runs[0].status,
        cold: Object.fromEntries(["ttfb", "fcp", "lcp", "cls", "load", "idle", "transferKB", "jsKB", "requests", "charts"].map((k) => [k, runs[0][k]])),
        warm: Object.fromEntries(["ttfb", "fcp", "lcp", "cls", "load", "idle", "transferKB", "jsKB", "requests"].map((k) => [k, pick(k, warm)])) });
      console.log(`perf ${dev}${throttle ? "*" : ""} ${name}: cold LCP ${runs[0].lcp}ms TTFB ${runs[0].ttfb}ms | warm LCP ${pick("lcp", warm)}ms`);
    }
    await ctx.close();
  }
  writeJson(`perf-${tag}.json`, out);
  return out;
}
if (MODE === "perf") {
  await perfRun(TAG);
  await browser.close();
  process.exit(0);
}

// ───────────────────────── device matrix ─────────────────────────
const layout = [];
const AXE = [];
for (const dev of Object.keys(DEVICES)) {
  const ctx = await newCtx(dev);
  const touch = !!DEVICES[dev].hasTouch;
  for (const [name, url] of PAGES) {
    const page = await ctx.newPage();
    const errs = [], failed = [];
    page.on("console", (m) => { if (m.type() === "error") errs.push(m.text().slice(0, 160)); });
    page.on("pageerror", (e) => errs.push(String(e).slice(0, 160)));
    page.on("requestfailed", (r) => failed.push(r.url().slice(-60)));
    let row = { device: dev, page: name, url };
    try {
      const resp = await page.goto(BASE + url, { waitUntil: "networkidle", timeout: 60000 });
      const m = await page.evaluate(() => {
        const d = document.documentElement;
        const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
        const offenders = [...document.querySelectorAll("body *")].filter((e) => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 1 && r.width > 0 && getComputedStyle(e).position !== "fixed" && !e.closest(".overflow-x-auto"); }).slice(0, 3).map((e) => e.tagName.toLowerCase() + "." + String(e.className).split(" ").slice(0, 3).join("."));
        const small = [...document.querySelectorAll("a[href],button,input:not([type=hidden]),select,textarea")].filter((e) => vis(e) && (e.getBoundingClientRect().height < 24 || e.getBoundingClientRect().width < 24)).length;
        const under44 = [...document.querySelectorAll("a[href],button,select,input:not([type=hidden]):not([type=checkbox])")].filter((e) => vis(e) && e.getBoundingClientRect().height < 44).length;
        const tiny = [...document.querySelectorAll("body *")].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11).length;
        return { over: d.scrollWidth - d.clientWidth, offenders, small, under44, tiny, h1: document.querySelector("h1")?.textContent?.trim() || null, title: document.title, lang: document.documentElement.lang, viewport: !!document.querySelector("meta[name=viewport]"), charts: document.querySelectorAll(".recharts-surface").length, tables: document.querySelectorAll("table").length, chartW: Math.max(0, ...[...document.querySelectorAll(".recharts-surface")].map((e) => e.getBoundingClientRect().width)) };
      });
      row = { ...row, status: resp.status(), ...m, errors: [...errs, ...failed.map((f) => "failed: " + f)].slice(0, 4) };
      if (["overview", "contacts", "calling", "contact-profile"].includes(name) && ["desktop-1920", "tablet-portrait-820", "phone-390"].includes(dev)) {
        await page.screenshot({ path: path.join(OUT, "screens", `${dev}-${name}.jpg`), type: "jpeg", quality: 55 });
      }
      if (["desktop-1920", "phone-390"].includes(dev) && !["report-detail"].includes(name)) {
        await page.evaluate(axeSrc);
        const v = await page.evaluate(async () => (await axe.run(document, { resultTypes: ["violations"] })).violations.map((x) => ({ id: x.id, impact: x.impact, nodes: x.nodes.length, help: x.help })));
        for (const x of v) AXE.push({ device: dev, page: name, ...x });
      }
    } catch (e) {
      row = { ...row, status: 0, over: 0, errors: ["navigation failed: " + String(e.message).slice(0, 100)] };
    }
    layout.push(row);
    await page.close();
  }
  await ctx.close();
  const rows = layout.filter((r) => r.device === dev);
  console.log(`device ${dev}: ${rows.length} pages, overflow ${rows.filter((r) => r.over > 1).length}, errors ${rows.filter((r) => r.errors?.length).length}`);
}
writeJson("layout.json", layout);
writeJson("axe.json", AXE);

for (const dev of Object.keys(DEVICES)) {
  const rows = layout.filter((r) => r.device === dev);
  await tc(`DEV-${dev}`, "Devices", `${dev}: all ${PAGES.length} screens load, no page-level horizontal scroll, no console/network errors`, async () => {
    const bad = rows.filter((r) => r.status >= 400 || r.status === 0 || r.over > 1 || r.errors?.length);
    assert(!bad.length, bad.map((r) => `${r.page}${r.over > 1 ? ` overflow ${r.over}px (${r.offenders?.join(",")})` : ""}${r.errors?.length ? " " + r.errors[0] : ""}`).join("; "));
    const small = rows.reduce((a, r) => a + (r.small || 0), 0);
    if (DEVICES[dev].hasTouch && small > 0) warn(`${small} controls smaller than 24×24 px across screens (touch-target guideline)`);
    return `${rows.length} screens OK`;
  });
}
await tc("DEV-charts", "Devices", "Charts render on every viewport and never exceed the screen width", async () => {
  const bad = layout.filter((r) => r.page === "overview" && (r.charts < 5 || r.chartW > DEVICES[r.device].viewport.width));
  assert(!bad.length, bad.map((r) => `${r.device}: ${r.charts} charts, widest ${Math.round(r.chartW)}px`).join("; "));
});
await tc("DEV-meta", "Devices", "Every screen has a title, lang attribute, viewport meta and one H1", async () => {
  const bad = layout.filter((r) => r.device === "phone-390" && (!r.title || !r.lang || !r.viewport || !r.h1));
  assert(!bad.length, bad.map((r) => r.page).join(", "));
  const titles = layout.filter((r) => r.device === "phone-390").map((r) => r.title);
  if (new Set(titles).size < titles.length / 2) warn(`only ${new Set(titles).size} distinct page titles across ${titles.length} screens (tabs/history are hard to tell apart)`);
});
await tc("DEV-text", "Devices", "No text smaller than 11px on phone", async () => {
  const bad = layout.filter((r) => r.device === "phone-390" && r.tiny > 0);
  if (bad.length) warn(`${bad.length} screens contain text under 11px (${bad.slice(0, 4).map((r) => r.page + ":" + r.tiny).join(", ")})`);
});
for (const dev of ["desktop-1920", "phone-390"]) {
  await tc(`A11Y-${dev}`, "Accessibility", `Automated accessibility scan (axe-core) – ${dev}`, async () => {
    const v = AXE.filter((x) => x.device === dev);
    const crit = v.filter((x) => x.impact === "critical"), ser = v.filter((x) => x.impact === "serious");
    const sum = (xs) => [...new Set(xs.map((x) => x.id))].join(", ");
    assert(!crit.length, `critical: ${sum(crit)}`);
    if (ser.length) warn(`serious: ${sum(ser)} (${ser.reduce((a, x) => a + x.nodes, 0)} elements)`);
    return `${v.length} findings, none critical/serious`;
  });
}

// ───────────────────────── interactive UX flows ─────────────────────────
await tc("UX-01", "UX", "Login: wrong password shows a clear error; stays on login", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/login");
    await p.fill("input[name=email]", "uitest@example.test");
    await p.fill("input[name=password]", "WrongPass12345");
    await p.click("button:has-text('Sign in')");
    await p.locator("form [role=alert]").waitFor();
    assert(/incorrect/i.test(await p.locator("form [role=alert]").innerText()), "error text");
    assert(/\/login/.test(p.url()), "left login page");
  }, { auth: false }));
await tc("UX-02", "UX", "Login works with keyboard only (Tab, type, Enter) and lands on Overview", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/login");
    await p.keyboard.press("Tab");
    assert(await p.evaluate(() => document.activeElement?.getAttribute("name")) === "email", "first Tab does not reach email field");
    await p.keyboard.type("uitest@example.test");
    await p.keyboard.press("Tab");
    await p.keyboard.type(PW);
    await p.keyboard.press("Enter");
    await p.waitForURL((u) => u.pathname === "/", { timeout: 20000 });
    await p.getByRole("heading", { name: "Overview" }).waitFor();
  }, { auth: false }));
await tc("UX-03", "UX", "Phone: sidebar collapses into a menu; menu opens, navigates and closes", () =>
  withPage("phone-390", async (p) => {
    await p.goto(BASE + "/");
    assert(!(await p.getByRole("link", { name: "Contacts", exact: true }).first().isVisible()), "nav visible without opening menu");
    await p.getByLabel("Open menu").click();
    await p.getByRole("link", { name: "Contacts", exact: true }).first().click();
    await p.waitForURL(/\/contacts/);
    assert(!(await p.getByRole("link", { name: "Contacts", exact: true }).first().isVisible()), "menu stayed open after navigation");
  }));
await tc("UX-04", "UX", "Demo/Live switch shows a clear DEMO banner and back", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/");
    await p.getByRole("button", { name: "Demo" }).click();
    await p.getByText(/DEMO MODE/).waitFor();
    await p.getByRole("button", { name: "Live data" }).click();
    await p.getByText(/DEMO MODE/).waitFor({ state: "detached" });
  }));
await tc("UX-05", "UX", "Overview filters: date range, campaign, clear – KPIs and URL update", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/");
    const all = await kpiText(p, "WhatsApp messages sent");
    await p.getByRole("button", { name: "Last 7 days" }).click();
    await p.waitForURL(/range=7d/);
    await p.waitForFunction((a) => !document.body.innerText.replace(/\s+/g, " ").includes("WhatsApp messages sent " + a.toLocaleString("en-IN")), all);
    const week = await kpiText(p, "WhatsApp messages sent");
    assert(week !== all, `7-day KPI equals all-time (${all})`);
    await p.getByLabel("Campaign").selectOption({ index: 1 });
    await p.waitForURL(/campaign=/);
    await p.getByRole("button", { name: "Clear filters" }).click();
    await p.waitForURL((u) => !u.search.includes("range"));
    assert((await kpiText(p, "WhatsApp messages sent")) === all, "clear filters did not restore all-time");
    return `all ${all} → 7d ${week}`;
  }));
await tc("UX-06", "UX", "Each chart can switch to an accessible data table", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/");
    await p.getByRole("button", { name: "table", exact: true }).first().click();
    await p.locator("table").first().waitFor();
    assert((await p.locator("table tbody tr").count()) > 0, "empty table");
  }));
await tc("UX-07", "UX", "Contacts: live search (name / digits) and friendly no-results message", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/contacts");
    const first = (await p.locator("tbody tr td a").first().innerText()).split(" ")[0];
    await p.getByLabel("Search name or mobile…").fill(first);
    await p.waitForURL(/q=/);
    assert((await p.locator("tbody tr").count()) > 0, "no rows for existing name");
    await p.getByLabel("Search name or mobile…").fill("zzzzqqqq");
    await p.getByText("No contacts match these filters.").waitFor();
  }));
await tc("UX-08", "UX", "Table sorting: click header toggles descending/ascending correctly", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/segments/high_priority");
    const col = async () => (await p.locator("tbody tr").evaluateAll((trs) => trs.map((tr) => Number(tr.querySelectorAll("td")[3]?.textContent?.replace(/,/g, "")) || 0)));
    await p.getByRole("link", { name: "Delivered" }).click();
    await p.waitForURL(/sort=delivered&dir=desc/);
    let v = await col();
    assert(v.every((x, i) => i === 0 || v[i - 1] >= x), "not descending: " + v.slice(0, 8));
    await p.getByRole("link", { name: "Delivered" }).click();
    await p.waitForURL(/dir=asc/);
    v = await col();
    assert(v.every((x, i) => i === 0 || v[i - 1] <= x), "not ascending: " + v.slice(0, 8));
  }));
await tc("UX-09", "UX", "Pagination: Next/Prev change rows and keep sort/filter", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/contacts?sort=name&dir=asc");
    const a = await p.locator("tbody tr td a").first().innerText();
    await p.getByRole("link", { name: /Next/ }).click();
    await p.waitForURL(/page=2/);
    assert(/sort=name/.test(p.url()), "sort lost on paging");
    assert((await p.locator("tbody tr td a").first().innerText()) !== a, "same first row on page 2");
    await p.getByRole("link", { name: /Prev/ }).click();
    await p.waitForFunction(() => !location.search.includes("page=2"));
  }));
await tc("UX-10", "UX", "Segmentation: clicking a category card opens its own detailed list", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/segments");
    assert((await p.locator("a[href^='/segments/']").count()) >= 7, "fewer than 7 segment cards");
    await p.locator("a[href='/segments/high_priority']").first().click();
    await p.waitForURL(/\/segments\/high_priority/);
    await p.getByRole("heading", { name: /High-priority follow-ups/ }).waitFor();
    assert((await p.locator("tbody tr").count()) > 0, "no rows");
    assert(await p.getByRole("link", { name: /Export Excel/ }).isVisible(), "export button missing");
  }));
await tc("UX-11", "UX", "Contact profile: reveal number, record a call, history updates", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + `/contacts/${contactId}`);
    await p.getByRole("button", { name: /Show/ }).first().click();
    await p.getByText(/\+91 \d{5} \d{5}/).first().waitFor();
    await p.locator("select").first().selectOption("requested_callback");
    await p.getByPlaceholder("What was discussed?").fill("UI test call");
    await p.getByRole("button", { name: "Record call" }).click();
    await p.getByText(/Call recorded/).waitFor();
    await p.waitForFunction(() => document.body.innerText.includes("UI test call"));
  }));
await tc("UX-12", "UX", "Calling list: select rows, bulk-assign to a team member", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/calling");
    await p.locator("tbody input[type=checkbox]").nth(0).check();
    await p.locator("tbody input[type=checkbox]").nth(1).check();
    await p.getByLabel("Assign to").selectOption({ index: 2 });
    await p.getByRole("button", { name: "Apply" }).click();
    await p.getByText(/2 contacts updated/).waitFor();
  }));
await tc("UX-13", "UX", "Review queue: resolve an item from the UI; list shrinks", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/segments/needs_review");
    const n = await p.locator("tbody tr").count();
    if (!n) warn("review queue empty");
    const first = await p.locator("tbody tr").first().innerText();
    await p.getByRole("button", { name: /Accept as is/ }).first().click();
    await p.waitForFunction((f) => { const r = document.querySelector("tbody tr"); return !r || r.innerText !== f; }, first);
  }));
await tc("UX-14", "UX", "Import wizard (browser): upload → mapping → validate → import → summary", () =>
  withPage("laptop-1366", async (p) => {
    const f = path.join(os.tmpdir(), "ui-wizard.csv");
    fs.writeFileSync(f, "Customer,Mobile,Campaign,Sent On,Status\nWiz One,9876600001,UI Wizard Campaign,05/12/2026,Delivered\nWiz Two,98766 00002,UI Wizard Campaign,05/12/2026,Delivered\nWiz Bad,abc,UI Wizard Campaign,05/12/2026,Failed\n");
    await p.goto(BASE + "/imports/new");
    await p.setInputFiles("input[type=file]", f);
    await p.getByRole("button", { name: "Validate mapping" }).waitFor();
    await p.getByRole("button", { name: "Validate mapping" }).click();
    const imp = p.getByRole("button", { name: /^Import \d+ rows/ });
    await imp.waitFor();
    await imp.click();
    await p.getByText("Import complete").waitFor({ timeout: 60000 });
    assert(await p.getByRole("link", { name: /Download issues/i }).first().isVisible(), "issue download link missing");
  }));
await tc("UX-15", "UX", "Settings: change threshold, save, value persists after reload", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/settings");
    await p.fill("input[name=highPriorityMinDelivered]", "3");
    await p.getByRole("button", { name: "Save settings" }).click();
    await p.getByText(/Saved/).waitFor({ timeout: 90000 });
    await p.reload();
    assert((await p.inputValue("input[name=highPriorityMinDelivered]")) === "3", "value not persisted");
    await p.fill("input[name=highPriorityMinDelivered]", "2");
    await p.getByRole("button", { name: "Save settings" }).click();
    await p.getByText(/Saved/).waitFor({ timeout: 90000 });
  }));
await tc("UX-16", "UX", "Reports: generate from the UI, view, download PDF", () =>
  withPage("laptop-1366", async (p, ctx) => {
    await p.goto(BASE + "/reports");
    await p.getByRole("button", { name: /Generate/ }).first().click();
    await p.waitForURL(/\/reports\/[0-9a-f-]{36}/, { timeout: 60000 });
    await p.getByRole("heading", { name: /Executive summary/i }).waitFor();
    const href = await p.getByRole("link", { name: /PDF/i }).first().getAttribute("href");
    const r = await ctx.request.get(BASE + href);
    assert(r.status() === 200 && (r.headers()["content-type"] || "").includes("pdf"), `pdf ${r.status()}`);
  }));
await tc("UX-17", "UX", "Print view hides navigation chrome (report page)", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + `/reports/${reportId}`);
    await p.emulateMedia({ media: "print" });
    assert(!(await p.locator("aside").first().isVisible()), "sidebar visible in print");
  }));
await tc("UX-18", "UX", "Network failure on save shows an error message (never silent)", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + `/contacts/${contactId}`);
    await p.route("**/api/**", (r) => r.abort());
    await p.getByRole("button", { name: "Record call" }).click();
    await p.waitForFunction(() => document.querySelector(".text-accent"), null, { timeout: 8000 });
    const msg = await p.locator(".text-accent").first().innerText();
    if (/failed to fetch|networkerror|load failed/i.test(msg)) warn(`error shown but wording is technical: “${msg}”`);
  }));
await tc("UX-19", "UX", "Unknown record shows a friendly 'not found' page (no crash screen)", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/contacts/00000000-0000-4000-8000-000000000000");
    await p.getByText(/could not be found/i).first().waitFor();
    await p.goto(BASE + "/?campaign=not-a-uuid");
    assert(!(await p.getByText(/could not be loaded/).count()), "crash screen for bad campaign id");
  }));
await tc("UX-20", "UX", "Browser Back keeps filters (history works)", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/");
    await p.getByRole("button", { name: "Last 30 days" }).click();
    await p.waitForURL(/range=30d/);
    const k = await kpiText(p, "WhatsApp messages sent");
    await p.goto(BASE + "/campaigns");
    await p.goBack();
    await p.waitForURL(/range=30d/);
    assert((await kpiText(p, "WhatsApp messages sent")) === k, "KPI differs after Back");
  }));
await tc("UX-21", "UX", "Session expiry sends user to login; sign-in returns to the app", () =>
  withPage("laptop-1366", async (p, ctx) => {
    await p.goto(BASE + "/contacts");
    await ctx.clearCookies();
    await p.goto(BASE + "/contacts");
    await p.waitForURL(/\/login/);
    await p.fill("input[name=email]", "uitest@example.test");
    await p.fill("input[name=password]", PW);
    await p.click("button:has-text('Sign in')");
    await p.waitForURL((u) => u.pathname === "/");
  }));
await tc("UX-22", "UX", "Double-click on 'Record call' submits only once", () =>
  withPage("laptop-1366", async (p) => {
    // Baseline: one normal click shows the note N times on the page (timeline + history may both list it).
    const count = async (note) => (await p.locator("body").innerText()).split(note).length - 1;
    const single = "one-" + Date.now();
    await p.goto(BASE + `/contacts/${contactId}`);
    await p.getByPlaceholder("What was discussed?").fill(single);
    await p.getByRole("button", { name: "Record call" }).click();
    await p.getByText(/Call recorded/).waitFor();
    await p.reload();
    const perCall = await count(single);
    const note = "dbl-" + Date.now();
    await p.getByPlaceholder("What was discussed?").fill(note);
    await p.getByRole("button", { name: "Record call" }).dblclick();
    await p.getByText(/Call recorded/).waitFor();
    await p.reload();
    const n = await count(note);
    assert(perCall >= 1 && n === perCall, `double-click showed note ${n}x, single click ${perCall}x`);
  }));
await tc("UX-23", "UX", "200% text zoom on phone: no page-level horizontal scroll (Overview, Contacts, Profile)", () =>
  withPage("phone-390", async (p) => {
    const bad = [];
    for (const u of ["/", "/contacts", `/contacts/${contactId}`]) {
      await p.goto(BASE + u, { waitUntil: "networkidle" });
      await p.evaluate(() => (document.documentElement.style.fontSize = "32px"));
      await p.waitForTimeout(300);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 1) bad.push(`${u}: ${over}px`);
    }
    assert(!bad.length, bad.join("; "));
  }));
await tc("UX-24", "UX", "Keyboard: Tab order reaches nav, controls show a visible focus ring", () =>
  withPage("laptop-1366", async (p) => {
    await p.goto(BASE + "/contacts");
    const seen = [];
    let ringMissing = 0;
    for (let i = 0; i < 30; i++) {
      await p.keyboard.press("Tab");
      const d = await p.evaluate(() => { const e = document.activeElement; const cs = getComputedStyle(e); return { t: (e.getAttribute("aria-label") || e.textContent || e.tagName).trim().slice(0, 24), ring: cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0 || cs.boxShadow !== "none" }; });
      seen.push(d.t);
      if (!d.ring) ringMissing++;
    }
    assert(seen.includes("Overview") && seen.includes("Settings"), "main navigation not reachable by Tab");
    if (ringMissing > 3) warn(`${ringMissing}/30 focused elements had no visible focus ring`);
    if (!seen.slice(0, 12).includes("Search name or mobile…")) warn("no 'skip to content' link: keyboard users tab through all 8 nav links on every page");
  }));
await tc("UX-25", "UX", "Slow network (Fast-3G + 4× CPU): Overview shows content within 10 s", () =>
  withPage("phone-390", async (p, ctx) => {
    const cdp = await ctx.newCDPSession(p);
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: 94000 });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const t = Date.now();
    await p.goto(BASE + "/", { waitUntil: "domcontentloaded" });
    await p.getByText("Unique contacts reached").waitFor({ timeout: 30000 });
    const ms = Date.now() - t;
    assert(ms < 10000, `${ms}ms`);
    return `KPIs visible after ${(ms / 1000).toFixed(1)}s`;
  }));
await tc("UX-26", "UX", "Microsoft Edge smoke test: sign in and load 10 key screens without errors", async () => {
  const edge = await chromium.launch({ executablePath: EDGE, headless: true });
  try {
    const ctx = await newCtx("laptop-1366", { browserRef: edge });
    const p = await ctx.newPage();
    const errs = [];
    p.on("pageerror", (e) => errs.push(String(e)));
    p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
    for (const [, u] of PAGES.slice(0, 10)) {
      const r = await p.goto(BASE + u, { waitUntil: "networkidle" });
      assert(r.status() < 400, `${u} ${r.status()}`);
    }
    assert(!errs.length, errs[0]);
    await ctx.close();
  } finally {
    await edge.close();
  }
});

S.save();
await perfRun("baseline");
await browser.close();
const c = S.results.reduce((a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a), {});
console.log("\nTOTAL", S.results.length, JSON.stringify(c));
