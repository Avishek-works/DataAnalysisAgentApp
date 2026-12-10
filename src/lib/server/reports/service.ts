import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { SEGMENT_META } from "@/lib/shared/constants";
import { formatPercent } from "@/lib/shared/format";
import type { Dataset } from "@/lib/shared/constants";
import { parseIsoDay } from "@/lib/domain/dates";
import { getDb, schema } from "../db";
import { aiConfigured, getSettings } from "../settings";
import { buildXlsx, type SheetSpec } from "../export/tabular";
import { buildReport, metricRows, type ReportContent, type ReportRequest } from "./build";
import { aiNarrative } from "./llm";

export async function generateReport(dataset: Dataset, req: ReportRequest, userId: string, useAi: boolean) {
  const s = await getSettings();
  const content = await buildReport(dataset, req, s);
  if (useAi) {
    content.ai.requested = true;
    if (!s.aiNarrativeEnabled || !aiConfigured()) {
      content.ai.note = "AI narrative is not enabled; the rule-based narrative is shown.";
    } else {
      const r = await aiNarrative(content);
      content.ai.model = r.model;
      content.ai.note = r.note;
      if (r.ok && r.narrative) {
        content.ai.used = true;
        content.narrative = { ...r.narrative, source: "ai" };
      }
    }
  }
  const db = await getDb();
  const [rec] = await db
    .insert(schema.reports)
    .values({
      dataset,
      title: `${content.title} · ${content.periodLabel}`,
      periodStart: parseIsoDay(req.from)!,
      periodEnd: parseIsoDay(req.to)!,
      filters: { campaign: req.campaign ?? null, influencer: req.influencer ?? null, broker: req.broker ?? null, scope: content.scope },
      content,
      aiUsed: content.ai.used,
      aiModel: content.ai.used ? content.ai.model : null,
      generatedBy: userId,
    })
    .returning({ id: schema.reports.id });
  return rec.id;
}

export async function getReport(dataset: Dataset, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const db = await getDb();
  const [r] = await db
    .select()
    .from(schema.reports)
    .where(and(eq(schema.reports.id, id), eq(schema.reports.dataset, dataset)))
    .limit(1);
  return r ? { ...r, content: r.content as ReportContent } : null;
}

export async function listReports(dataset: Dataset) {
  const db = await getDb();
  return db
    .select({
      id: schema.reports.id,
      title: schema.reports.title,
      periodStart: schema.reports.periodStart,
      periodEnd: schema.reports.periodEnd,
      filters: schema.reports.filters,
      aiUsed: schema.reports.aiUsed,
      createdAt: schema.reports.createdAt,
      by: schema.users.name,
    })
    .from(schema.reports)
    .leftJoin(schema.users, eq(schema.users.id, schema.reports.generatedBy))
    .where(eq(schema.reports.dataset, dataset))
    .orderBy(desc(schema.reports.createdAt))
    .limit(100);
}

export async function reportXlsx(c: ReportContent): Promise<Buffer> {
  type Row = Record<string, string | number | null>;
  const sheets: SheetSpec<Row>[] = [
    {
      name: "Key metrics",
      note: `${c.title} – ${c.periodLabel} – ${c.scope}`,
      columns: [
        { header: "Metric", value: (r) => r.label, width: 40 },
        { header: "This period", value: (r) => r.current, width: 16 },
        { header: `Previous (${c.previousLabel})`, value: (r) => r.previous, width: 30 },
        { header: "Change", value: (r) => r.change, width: 14 },
      ],
      rows: metricRows(c) as unknown as Row[],
    },
    {
      name: "Campaigns",
      columns: [
        { header: "Campaign", value: (r) => r.name, width: 30 },
        { header: "Influencer", value: (r) => r.influencer },
        { header: "Broker", value: (r) => r.broker },
        { header: "Reached contacts", value: (r) => r.reached },
        { header: "Messages", value: (r) => r.messages },
        { header: "Failed", value: (r) => r.failed },
        { header: "Attributed registrations", value: (r) => r.registrations },
        { header: "Conversion rate", value: (r) => r.conversionRate },
        { header: "Failure rate", value: (r) => r.failureRate },
        { header: "High-priority non-converters", value: (r) => r.highPriority },
        { header: "Low sample", value: (r) => r.lowSample },
      ],
      rows: c.campaigns.map((x) => ({
        ...x,
        conversionRate: formatPercent(x.conversionRate),
        failureRate: formatPercent(x.failureRate),
        lowSample: x.lowSample ? "yes" : "",
      })) as unknown as Row[],
    },
    {
      name: "Segments",
      columns: [
        { header: "Segment", value: (r) => r.label, width: 40 },
        { header: "Contacts", value: (r) => r.count },
      ],
      rows: [
        ...c.segments.map((s) => ({ label: `${SEGMENT_META[s.segment].letter}. ${SEGMENT_META[s.segment].label}`, count: s.count })),
        { label: "Registrations not linked to a WhatsApp contact", count: c.unmatchedRegistrations },
      ],
    },
    {
      name: "Calling priorities",
      note: "Mobile numbers are masked in reports. Use the Calling Intelligence export for working lists.",
      columns: [
        { header: "Contact", value: (r) => r.name, width: 24 },
        { header: "Mobile (masked)", value: (r) => r.phone, width: 18 },
        { header: "Priority", value: (r) => r.tier },
        { header: "Score", value: (r) => r.score },
        { header: "Why", value: (r) => r.reason, width: 50 },
        { header: "Next action", value: (r) => r.nextAction, width: 40 },
        { header: "Campaign", value: (r) => r.campaign, width: 24 },
      ],
      rows: c.calling.top as unknown as Row[],
    },
    {
      name: "Narrative",
      columns: [
        { header: "Section", value: (r) => r.section, width: 22 },
        { header: "Text", value: (r) => r.text, width: 120 },
      ],
      rows: [
        { section: "Executive summary", text: c.narrative.executiveSummary },
        ...c.narrative.recommendations.map((t) => ({ section: "Recommendation", text: t })),
        ...c.insights.map((i) => ({ section: "Observation", text: `${i.title}: ${i.detail}` })),
        ...c.dataNotes.map((n) => ({ section: "Data note", text: n })),
      ],
    },
  ];
  return buildXlsx(sheets);
}
