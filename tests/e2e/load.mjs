// Load + scale suite. Run AFTER browser.mjs (it would skew browser timings).
//   node tests/e2e/load.mjs load     concurrency / throughput on the current data set
//   node tests/e2e/load.mjs scale    import 40k messages + 40k delivery rows, then re-measure
import autocannon from "autocannon";
import { Client, suite, assert, warn, listLinks, readState, writeJson, procInfo, sleep, median, pctile, BASE } from "./lib.mjs";

const MODE = process.argv[2] || "load";
const ROWS = Number(process.argv[3] || 40000);
const A = new Client();
await A.login("admin@example.test");
const S = suite("load-" + MODE);
const { tc } = S;
const M = { mode: MODE, rows: ROWS };
const cookie = Object.entries(A.jar).map(([k, v]) => `${k}=${v}`).join("; ");
const contactId = listLinks((await A.get("/segments/high_priority")).text, "/contacts")[0]?.id;

async function bench(url, connections, duration) {
  const r = await autocannon({ url: BASE + url, connections, duration, headers: { cookie }, timeout: 60 });
  return {
    url, connections, duration, rps: Math.round(r.requests.average), p50: r.latency.p50, p97: r.latency.p97_5, p99: r.latency.p99, max: r.latency.max,
    ok2xx: r["2xx"], non2xx: r.non2xx, errors: r.errors, timeouts: r.timeouts, mbps: Number((r.throughput.average / 1048576).toFixed(2)),
  };
}
async function ttfb(url, n = 5) {
  const xs = [];
  for (let i = 0; i < n; i++) xs.push((await A.get(url)).ms);
  return { url, median: median(xs), max: Math.max(...xs), min: Math.min(...xs), kb: Math.round((await A.get(url)).buf.length / 1024) };
}

if (MODE === "load") {
  M.procBefore = procInfo();
  const pages = ["/", "/contacts", "/campaigns", "/segments", "/calling", "/segments/high_priority", `/contacts/${contactId}`];
  M.single = [];
  await tc("LOAD-01", "Load", "Single-user server response time per screen (median of 5, HTML)", async () => {
    for (const p of pages) M.single.push(await ttfb(p));
    const slow = M.single.filter((x) => x.median > 1500);
    if (slow.length) warn(`slow (>1.5s median): ${slow.map((x) => `${x.url} ${x.median}ms`).join(", ")}`);
    return M.single.map((x) => `${x.url.slice(0, 18)}=${x.median}ms`).join(" ");
  });
  M.pages = [];
  await tc("LOAD-02", "Load", "10 concurrent users × 8 s on each screen: no errors, non-2xx or timeouts", async () => {
    for (const p of pages) M.pages.push(await bench(p, 10, 8));
    const bad = M.pages.filter((r) => r.errors || r.timeouts || r.non2xx || r.rps < 5 || r.p99 > 5000);
    assert(!bad.length, bad.map((r) => `${r.url}: ${r.errors} err ${r.timeouts} timeouts ${r.non2xx} non-2xx`).join("; "));
    const slow = M.pages.filter((r) => r.p99 > 5000);
    if (slow.length) warn(`p99 > 5 s on ${slow.map((r) => r.url).join(", ")}`);
    return M.pages.map((r) => `${r.url.slice(0, 14)} ${r.rps}rps p99 ${r.p99}ms`).join(" | ");
  });
  M.ramp = [];
  await tc("LOAD-03", "Load", "Ramp on Overview (heaviest screen): 1 → 5 → 10 → 25 → 50 concurrent users", async () => {
    for (const c of [1, 5, 10, 25, 50]) M.ramp.push(await bench("/", c, 8));
    const bad = M.ramp.filter((r) => r.errors || r.timeouts || r.non2xx || r.rps < 1 || r.p99 > 10000);
    assert(!bad.length, bad.map((r) => `${r.connections} users: ${r.errors} err/${r.timeouts} timeouts/${r.non2xx} non-2xx`).join("; "));
    const last = M.ramp[M.ramp.length - 1];
    if (last.p99 > 8000) warn(`at 50 users p99 is ${last.p99}ms`);
    return M.ramp.map((r) => `${r.connections}u: ${r.rps}rps p99 ${r.p99}ms`).join(" | ");
  });
  await tc("LOAD-04", "Load", "Mixed read + write traffic: 20 users reading while calls are being logged", async () => {
    const reads = bench("/contacts", 20, 10);
    let ok = 0, fail = 0;
    const end = Date.now() + 10000;
    while (Date.now() < end) {
      const r = await A.post(`/api/contacts/${contactId}/notes`, { body: "load " + Date.now() });
      r.status === 200 ? ok++ : fail++;
    }
    const rd = await reads;
    M.mixed = { reads: rd, writesOk: ok, writesFail: fail };
    assert(fail === 0 && !rd.errors && !rd.non2xx && rd.rps >= 5 && ok >= 10, `${ok} writes and ${rd.rps} reads/s completed in 10 s (${fail} failed)`);
    return `${ok} writes ok while ${rd.rps} reads/s`;
  });
  await tc("LOAD-05", "Load", "Memory stays bounded after the load run", async () => {
    M.procAfter = procInfo();
    if (!M.procBefore || !M.procAfter) warn("process info unavailable");
    const growth = M.procAfter.rssMB - M.procBefore.rssMB;
    if (growth > 400) warn(`server memory grew ${growth} MB (${M.procBefore.rssMB}→${M.procAfter.rssMB} MB)`);
    return `${M.procBefore.rssMB} MB → ${M.procAfter.rssMB} MB`;
  });
}

if (MODE === "scale") {
  const rng = (() => { let a = 12345; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  const camps = ["Scale Campaign A", "Scale Campaign B", "Scale Campaign C", "Scale Campaign D", "Scale Campaign E"];
  const pad = (n) => String(n).padStart(2, "0");
  const ds = (d) => `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  const sendLines = ['"Customer Name","WhatsApp No.","Campaign","Influencer","Template Name","Referral Link","Sent On","Message ID","Status"'];
  const dlvLines = ['"Msg ID","Mobile","Delivery Status","Delivered At","Read At","Failed At","Failure Reason","Button Click","User Reply"'];
  const now = Date.now();
  for (let i = 0; i < ROWS; i++) {
    const phone = "9" + String(100000000 + Math.floor(i * 0.6)).slice(-9).padStart(9, "0"); // ~1.6 messages per contact
    const c = camps[i % 5];
    const sent = new Date(now - Math.floor(rng() * 60 * 864e5));
    const id = `wamid.SCALE${i}`;
    sendLines.push(`"Scale Person ${i}","${phone}","${c}","Influencer ${i % 5}","tpl_${i % 5}","https://broker.example/?ref=S${i % 5}","${ds(sent)}","${id}","Sent"`);
    const r = rng();
    dlvLines.push(r < 0.12
      ? `"${id}","${phone}","FAILED","","","${ds(sent)}","131026 – Message undeliverable","",""`
      : `"${id}","${phone}","${r < 0.5 ? "READ" : "Delivered"}","${ds(new Date(sent.getTime() + 60000))}","","","","${r < 0.55 ? "Yes" : ""}",""`);
  }
  const files = [["scale-sending-report.csv", "message", sendLines.join("\r\n")], ["scale-delivery-report.csv", "delivery", dlvLines.join("\r\n")]];
  M.procStart = procInfo();
  M.imports = {};
  for (const [name, type, body] of files) {
    await tc(`SCALE-${type}`, "Scale", `Import ${ROWS.toLocaleString("en-IN")}-row ${type} report (${(body.length / 1048576).toFixed(1)} MB)`, async () => {
      const fd = new FormData();
      fd.append("file", new Blob([Buffer.from(body)]), name);
      const t0 = Date.now();
      const up = await A.req("POST", "/api/imports", { form: fd });
      assert(up.status === 200, `upload ${up.status} ${up.text.slice(0, 100)}`);
      const upMs = Date.now() - t0;
      const a = up.json;
      assert(a.reportType === type, `detected ${a.reportType}`);
      const sh = a.sheets.find((s) => s.name === a.sheet);
      const t1 = Date.now();
      await A.post(`/api/imports/${a.importId}/commit`, { sheet: a.sheet, headerRow: sh.headerRow, reportType: type, mapping: a.mapping });
      let s;
      for (let i = 0; i < 1500; i++) { s = (await A.get(`/api/imports/${a.importId}`)).json; if (s.status !== "processing") break; await sleep(1000); }
      const ms = Date.now() - t1;
      M.imports[type] = { rows: s.totalRows, uploadAndPreviewMs: upMs, importMs: ms, rowsPerSec: Math.round(s.totalRows / (ms / 1000)), imported: s.importedRows, updated: s.updatedRows, review: s.reviewRows, duplicate: s.duplicateRows, invalid: s.invalidRows, proc: procInfo() };
      assert(s.status === "completed", s.error);
      assert(s.importedRows + s.updatedRows + s.duplicateRows + s.invalidRows + s.reviewRows === s.totalRows, "rows not fully accounted for");
      if (ms > 300000) warn(`import took ${(ms / 1000).toFixed(0)}s`);
      return `upload+preview ${(upMs / 1000).toFixed(1)}s, import+recalc ${(ms / 1000).toFixed(1)}s (${M.imports[type].rowsPerSec} rows/s)`;
    });
  }
  await tc("SCALE-recompute", "Scale", "Full recalculation of segments/scores after the big import", async () => {
    const t = Date.now();
    const r = await A.post("/api/data/recompute", {});
    assert(r.status === 200, r.text);
    M.recomputeMs = Date.now() - t;
    return `${(M.recomputeMs / 1000).toFixed(1)}s for ${r.json.contacts.toLocaleString("en-IN")} contacts`;
  });
  M.single = [];
  await tc("SCALE-pages", "Scale", "Screen response time with the large data set (single user, median of 5)", async () => {
    for (const p of ["/", "/campaigns", "/segments", "/calling", "/contacts", "/segments/high_priority", `/contacts/${contactId}`, "/contacts?q=Scale+Person+123"]) M.single.push(await ttfb(p));
    const slow = M.single.filter((x) => x.median > 3000);
    if (slow.length) warn(`>3 s: ${slow.map((x) => `${x.url} ${x.median}ms`).join(", ")}`);
    return M.single.map((x) => `${x.url.slice(0, 16)}=${x.median}ms`).join(" ");
  });
  await tc("SCALE-export", "Scale", "Export the full contact list (CSV and Excel)", async () => {
    const t = Date.now();
    const c = await A.get("/api/export?kind=contacts&format=csv");
    const csvMs = Date.now() - t;
    const t2 = Date.now();
    const x = await A.get("/api/export?kind=contacts&format=xlsx");
    const xlsxMs = Date.now() - t2;
    M.export = { csvMs, csvMB: Number((c.buf.length / 1048576).toFixed(1)), xlsxMs, xlsxMB: Number((x.buf.length / 1048576).toFixed(1)) };
    assert(c.status === 200 && x.status === 200, `${c.status}/${x.status}`);
    return `CSV ${(csvMs / 1000).toFixed(1)}s (${M.export.csvMB} MB), Excel ${(xlsxMs / 1000).toFixed(1)}s (${M.export.xlsxMB} MB)`;
  });
  await tc("SCALE-load", "Scale", "10 concurrent users on Overview and Contacts with the large data set", async () => {
    M.load = [await bench("/", 10, 10), await bench("/contacts", 10, 10)];
    const bad = M.load.filter((r) => r.errors || r.timeouts || r.non2xx || r.rps < 1);
    assert(!bad.length, bad.map((r) => `${r.url}: ${r.errors}/${r.timeouts}/${r.non2xx}`).join("; "));
    return M.load.map((r) => `${r.url} ${r.rps}rps p99 ${r.p99}ms`).join(" | ");
  });
  await tc("SCALE-report", "Scale", "Weekly report + PDF generation with the large data set", async () => {
    const t = Date.now();
    const r = await A.post("/api/reports", { from: "2026-10-01", to: "2026-12-16" });
    assert(r.status === 200, r.text);
    const gen = Date.now() - t;
    const t2 = Date.now();
    const pdf = await A.get(`/api/reports/${r.json.id}/pdf`);
    assert(pdf.status === 200, `pdf ${pdf.status}`);
    M.report = { genMs: gen, pdfMs: Date.now() - t2 };
    return `report ${(gen / 1000).toFixed(1)}s, PDF ${((Date.now() - t2) / 1000).toFixed(1)}s`;
  });
  M.procEnd = procInfo();
  await tc("SCALE-memory", "Scale", "Server memory after the large import and load", async () => {
    const g = M.procEnd.rssMB;
    if (g > 1500) warn(`${g} MB resident`);
    return `${M.procStart?.rssMB} MB before → ${g} MB after`;
  });
}

S.save();
writeJson(`metrics-${MODE}.json`, M);
const c = S.results.reduce((a, r) => ((a[r.status] = (a[r.status] || 0) + 1), a), {});
console.log("\nTOTAL", S.results.length, JSON.stringify(c));
