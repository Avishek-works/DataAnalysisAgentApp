import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ia-pglite-"));
process.env.PGLITE_DIR = dir;
delete process.env.DATABASE_URL;

const USER = "00000000-0000-4000-8000-000000000001";

describe("end-to-end pipeline on the demo dataset", () => {
  let seeded: { contacts: number };
  beforeAll(async () => {
    const { seedDemo } = await import("@/lib/server/demo");
    const t = Date.now();
    seeded = await seedDemo(USER);
    console.log(`seeded ${seeded.contacts} contacts in ${Date.now() - t} ms`);
  });

  it("creates deduplicated contacts with exactly one segment each", async () => {
    const { getDb } = await import("@/lib/server/db");
    const { sql } = await import("drizzle-orm");
    const db = await getDb();
    const segs = (await db.execute(sql`SELECT segment, count(*)::int n FROM contacts WHERE dataset='demo' GROUP BY 1 ORDER BY 1`)).rows;
    console.table(segs);
    const total = segs.reduce((a: number, r: Record<string, unknown>) => a + Number(r.n), 0);
    expect(total).toBe(seeded.contacts);
    const dupes = (await db.execute(sql`SELECT phone_key, count(*) FROM contacts WHERE dataset='demo' GROUP BY 1 HAVING count(*) > 1`)).rows;
    expect(dupes.length).toBe(0);
    // converted contacts never carry a calling priority
    const bad = (await db.execute(sql`SELECT count(*)::int n FROM contacts WHERE dataset='demo' AND segment IN ('converted','opted_out','delivery_failure') AND priority_tier <> 'not_eligible'`)).rows;
    expect(Number((bad[0] as Record<string, unknown>).n)).toBe(0);
    const attr = (await db.execute(sql`SELECT attribution_type, match_status, count(*)::int n FROM registrations WHERE dataset='demo' GROUP BY 1,2 ORDER BY 1,2`)).rows;
    console.table(attr);
    const imports = (await db.execute(sql`SELECT file_name, report_type, total_rows, imported_rows, updated_rows, duplicate_rows, invalid_rows, review_rows FROM imports WHERE dataset='demo' ORDER BY created_at`)).rows;
    console.table(imports);
    const reviews = (await db.execute(sql`SELECT kind, status, count(*)::int n FROM review_items WHERE dataset='demo' GROUP BY 1,2`)).rows;
    console.table(reviews);
    const tiers = (await db.execute(sql`SELECT priority_tier, count(*)::int n FROM contacts WHERE dataset='demo' GROUP BY 1`)).rows;
    console.table(tiers);
  });

  it("re-importing the same rows does not double count", async () => {
    const { generateDemoData } = await import("@/lib/demo/generate");
    const { writeImport } = await import("@/lib/server/ingest/importer");
    const { proposeMapping } = await import("@/lib/domain/mapping");
    const { getDb, schema } = await import("@/lib/server/db");
    const { sql } = await import("drizzle-orm");
    const db = await getDb();
    const before = (await db.execute(sql`SELECT count(*)::int n FROM messages WHERE dataset='demo'`)).rows[0] as Record<string, unknown>;
    const data = generateDemoData(new Date());
    // the generator is deterministic for a given day
    const t = data.sent;
    const [rec] = await db.insert(schema.imports).values({ dataset: "demo", fileName: "again.xlsx", fileHash: "x", fileSize: 0, status: "processing" }).returning({ id: schema.imports.id });
    const sheet = { name: "S", headerRow: 0, columns: t.columns, records: t.rows.map((values, i) => ({ rowNumber: i + 2, values })), blankRows: 0 };
    const summary = await writeImport("demo", rec.id, "again.xlsx", "message", sheet, proposeMapping("message", t.columns).mapping, "DMY");
    console.log(summary);
    const after = (await db.execute(sql`SELECT count(*)::int n FROM messages WHERE dataset='demo'`)).rows[0] as Record<string, unknown>;
    expect(Number(after.n)).toBe(Number(before.n));
    expect(summary.imported).toBe(0);
  });

  it("computes analytics, campaign insights and a weekly report with PDF/XLSX", async () => {
    const { parseFilters } = await import("@/lib/server/analytics/filters");
    const { getKpis, getOverviewCharts } = await import("@/lib/server/analytics/overview");
    const { getCampaignPerf } = await import("@/lib/server/analytics/campaigns");
    const { campaignInsights } = await import("@/lib/domain/insights");
    const { DEFAULT_SETTINGS } = await import("@/lib/domain/settings");
    const { buildReport } = await import("@/lib/server/reports/build");
    const { renderReportPdf } = await import("@/lib/server/reports/pdf");
    const { reportXlsx } = await import("@/lib/server/reports/service");
    const { validateNumbers, aiFacts } = await import("@/lib/server/reports/llm");
    const { istDayKey } = await import("@/lib/domain/dates");

    const f = await parseFilters("demo", {});
    const k = await getKpis("demo", f, DEFAULT_SETTINGS);
    console.log(k);
    expect(k.contactsReached).toBeGreaterThan(0);
    expect(k.registrations).toBeGreaterThan(0);
    const charts = await getOverviewCharts("demo", f, DEFAULT_SETTINGS);
    expect(charts.messages.length).toBeGreaterThan(0);
    console.log(charts.granularity, charts.segments, charts.messagesBeforeConversion, charts.daysToRegistration);

    const f30 = await parseFilters("demo", { range: "30d" });
    const k30 = await getKpis("demo", f30, DEFAULT_SETTINGS);
    expect(k30.messages).toBeLessThanOrEqual(k.messages);

    const perf = await getCampaignPerf("demo", f, DEFAULT_SETTINGS);
    console.table(perf.map((p) => ({ name: p.name, reached: p.reached, regs: p.registrations, amb: p.ambiguous, fail: p.failed, msgs: p.messages, hp: p.highPriority })));
    const ins = campaignInsights(perf, 30);
    for (const i of ins) console.log(`[${i.kind}] ${i.title} — ${i.detail}`);
    expect(ins.length).toBeGreaterThan(0);

    const now = new Date();
    const to = istDayKey(new Date(now.getTime() - 86400000));
    const from = istDayKey(new Date(now.getTime() - 7 * 86400000));
    const report = await buildReport("demo", { from, to }, DEFAULT_SETTINGS);
    console.log(report.narrative.executiveSummary);
    for (const r of report.narrative.recommendations) console.log(" -", r);
    expect(validateNumbers(aiFacts(report), "Reached 0 contacts")).toEqual([]);
    expect(validateNumbers(aiFacts(report), "Conversion improved by 987654 points")).toEqual(["987654"]);
    const pdf = await renderReportPdf(report, "demo");
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    const xlsx = await reportXlsx(report);
    expect(xlsx.length).toBeGreaterThan(1000);
    fs.writeFileSync(path.join(dir, "report.pdf"), pdf);
    console.log("pdf at", path.join(dir, "report.pdf"));
  });

  it("previews an upload table with mapping, duplicates and issues", async () => {
    const { generateDemoData } = await import("@/lib/demo/generate");
    const { previewImport } = await import("@/lib/server/ingest/importer");
    const { proposeMapping } = await import("@/lib/domain/mapping");
    const t = generateDemoData(new Date()).registrations[1];
    const sheet = { name: "S", headerRow: 0, columns: t.columns, records: t.rows.map((values, i) => ({ rowNumber: i + 2, values })), blankRows: 0 };
    const p = await previewImport("demo", "registration", sheet, proposeMapping("registration", t.columns).mapping, "DMY");
    console.log({ ...p, sample: p.sample.length });
    expect(p.alreadyImported).toBeGreaterThan(0);
  });
});
