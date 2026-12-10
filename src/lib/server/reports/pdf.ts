import "server-only";
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { SEGMENT_META, PRIORITY_LABELS, type PriorityTier } from "@/lib/shared/constants";
import { formatDateTime, formatNumber, formatPercent } from "@/lib/shared/format";
import { metricRows, type ReportContent } from "./build";

const A4: [number, number] = [595.28, 841.89];
const M = 44;
const INK = rgb(0.1, 0.1, 0.11);
const MUTED = rgb(0.42, 0.42, 0.46);
const RULE = rgb(0.88, 0.88, 0.9);
const ACCENT = rgb(0.78, 0.06, 0.18);
const BAND = rgb(0.07, 0.07, 0.08);

/** Standard PDF fonts only cover WinAnsi; replace anything else. */
function clean(s: string): string {
  return s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/•/g, "-")
    .replace(/[×]/g, "x")
    .replace(/₹/g, "Rs ")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
}

class Writer {
  doc!: PDFDocument;
  page!: PDFPage;
  font!: PDFFont;
  bold!: PDFFont;
  y = 0;
  pages: PDFPage[] = [];

  static async create() {
    const w = new Writer();
    w.doc = await PDFDocument.create();
    w.font = await w.doc.embedFont(StandardFonts.Helvetica);
    w.bold = await w.doc.embedFont(StandardFonts.HelveticaBold);
    w.newPage();
    return w;
  }

  newPage() {
    this.page = this.doc.addPage(A4);
    this.pages.push(this.page);
    this.y = A4[1] - M;
  }

  ensure(h: number) {
    if (this.y - h < M + 24) this.newPage();
  }

  wrap(text: string, size: number, width: number, font = this.font): string[] {
    const words = clean(text).split(/\s+/);
    const lines: string[] = [];
    let line = "";
    for (const w of words) {
      const t = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(t, size) > width && line) {
        lines.push(line);
        line = w;
      } else line = t;
    }
    if (line) lines.push(line);
    return lines;
  }

  text(text: string, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; indent?: number; gap?: number } = {}) {
    const size = opts.size ?? 9.5;
    const font = opts.bold ? this.bold : this.font;
    const x = M + (opts.indent ?? 0);
    const lines = this.wrap(text, size, A4[0] - x - M, font);
    for (const l of lines) {
      this.ensure(size * 1.45);
      this.page.drawText(l, { x, y: this.y - size, size, font, color: opts.color ?? INK });
      this.y -= size * 1.45;
    }
    this.y -= opts.gap ?? 4;
  }

  heading(t: string) {
    this.ensure(40);
    this.y -= 10;
    this.page.drawRectangle({ x: M, y: this.y - 13, width: 3, height: 13, color: ACCENT });
    this.page.drawText(clean(t), { x: M + 9, y: this.y - 11.5, size: 12, font: this.bold, color: INK });
    this.y -= 22;
  }

  bullet(t: string) {
    const size = 9.5;
    const lines = this.wrap(t, size, A4[0] - 2 * M - 12);
    lines.forEach((l, i) => {
      this.ensure(size * 1.45);
      if (i === 0) this.page.drawText("-", { x: M + 2, y: this.y - size, size, font: this.bold, color: ACCENT });
      this.page.drawText(l, { x: M + 12, y: this.y - size, size, font: this.font, color: INK });
      this.y -= size * 1.45;
    });
    this.y -= 3;
  }

  table(headers: string[], rows: string[][], widths: number[], align: ("l" | "r")[] = []) {
    const size = 8.2;
    const total = widths.reduce((a, b) => a + b, 0);
    const scale = (A4[0] - 2 * M) / total;
    const ws = widths.map((w) => w * scale);
    const drawRow = (cells: string[], bold: boolean, shade: boolean) => {
      const wrapped = cells.map((c, i) => this.wrap(c, size, ws[i] - 8, bold ? this.bold : this.font).slice(0, 3));
      const h = Math.max(...wrapped.map((w) => w.length)) * size * 1.3 + 7;
      this.ensure(h);
      if (shade) this.page.drawRectangle({ x: M, y: this.y - h, width: A4[0] - 2 * M, height: h, color: rgb(0.965, 0.965, 0.97) });
      let x = M;
      wrapped.forEach((lines, i) => {
        lines.forEach((l, li) => {
          const font = bold ? this.bold : this.font;
          const tw = font.widthOfTextAtSize(l, size);
          const tx = align[i] === "r" ? x + ws[i] - 4 - tw : x + 4;
          this.page.drawText(l, { x: tx, y: this.y - 4 - size - li * size * 1.3, size, font, color: bold ? MUTED : INK });
        });
        x += ws[i];
      });
      this.y -= h;
      this.page.drawLine({ start: { x: M, y: this.y }, end: { x: A4[0] - M, y: this.y }, thickness: 0.5, color: RULE });
    };
    drawRow(headers, true, false);
    rows.forEach((r, i) => drawRow(r, false, i % 2 === 1));
    this.y -= 8;
  }

  finish(footer: string) {
    this.pages.forEach((p, i) => {
      p.drawLine({ start: { x: M, y: M - 6 }, end: { x: A4[0] - M, y: M - 6 }, thickness: 0.5, color: RULE });
      p.drawText(clean(footer), { x: M, y: M - 20, size: 7.5, font: this.font, color: MUTED });
      const t = `Page ${i + 1} of ${this.pages.length}`;
      p.drawText(t, { x: A4[0] - M - this.font.widthOfTextAtSize(t, 7.5), y: M - 20, size: 7.5, font: this.font, color: MUTED });
    });
  }
}

export async function renderReportPdf(c: ReportContent, dataset: string): Promise<Buffer> {
  const w = await Writer.create();
  // Title band
  w.page.drawRectangle({ x: 0, y: A4[1] - 92, width: A4[0], height: 92, color: BAND });
  w.page.drawRectangle({ x: M, y: A4[1] - 92, width: 40, height: 3, color: ACCENT });
  w.page.drawText("INVESTOHRAPHER  |  CAMPAIGN INTELLIGENCE", { x: M, y: A4[1] - 34, size: 8, font: w.bold, color: rgb(0.7, 0.7, 0.74) });
  w.page.drawText(clean(c.title), { x: M, y: A4[1] - 56, size: 17, font: w.bold, color: rgb(1, 1, 1) });
  w.page.drawText(clean(`${c.periodLabel}  |  ${c.scope}${dataset === "demo" ? "  |  DEMO DATA" : ""}`), {
    x: M,
    y: A4[1] - 74,
    size: 9,
    font: w.font,
    color: rgb(0.82, 0.82, 0.85),
  });
  w.y = A4[1] - 110;

  w.heading("Executive summary");
  w.text(c.narrative.executiveSummary, { size: 10 });
  w.text(
    c.narrative.source === "ai"
      ? `Narrative: AI-assisted (${c.ai.model}); all figures validated against computed data.`
      : "Narrative: generated from rules over computed data.",
    { size: 7.5, color: MUTED },
  );

  w.heading("Key metrics");
  w.table(
    ["Metric", "This period", `Previous (${c.previousLabel})`, "Change"],
    metricRows(c).map((r) => [r.label, r.current, r.previous, r.change]),
    [42, 18, 26, 14],
    ["l", "r", "r", "r"],
  );

  w.heading("Campaign performance");
  if (!c.campaigns.length) w.text("No campaign activity in this period.");
  else
    w.table(
      ["Campaign", "Influencer", "Reached", "Regs", "Conv.", "Fail rate", "High-pri"],
      c.campaigns.slice(0, 25).map((x) => [
        x.name + (x.lowSample ? " *" : ""),
        x.influencer ?? "-",
        formatNumber(x.reached),
        formatNumber(x.registrations),
        formatPercent(x.conversionRate),
        formatPercent(x.failureRate),
        formatNumber(x.highPriority),
      ]),
      [30, 22, 11, 9, 10, 11, 10],
      ["l", "l", "r", "r", "r", "r", "r"],
    );
  if (c.campaigns.some((x) => x.lowSample)) w.text("* Low sample size – shown but not ranked.", { size: 7.5, color: MUTED });

  w.heading("Contact segmentation");
  w.table(
    ["Segment", "Contacts"],
    [
      ...c.segments.map((s) => [`${SEGMENT_META[s.segment].letter}. ${SEGMENT_META[s.segment].label}`, formatNumber(s.count)]),
      ["Registrations not linked to a WhatsApp contact", formatNumber(c.unmatchedRegistrations)],
    ],
    [75, 25],
    ["l", "r"],
  );

  w.heading("Calling recommendations");
  w.text(
    `${formatNumber(c.calling.high)} high, ${formatNumber(c.calling.medium)} medium and ${formatNumber(c.calling.low)} low priority contacts are eligible for calling; ${formatNumber(c.calling.dueFollowUps)} scheduled follow-ups are due.`,
  );
  if (c.calling.top.length)
    w.table(
      ["Contact", "Mobile", "Priority", "Why", "Next action"],
      c.calling.top.map((t) => [t.name, t.phone, `${PRIORITY_LABELS[t.tier as PriorityTier] ?? t.tier} (${t.score})`, t.reason, t.nextAction]),
      [18, 15, 12, 30, 25],
    );

  w.heading("Trend analysis");
  for (const r of metricRows(c)) w.bullet(`${r.label}: ${r.current} vs ${r.previous} (${r.change})`);

  w.heading("Recommendations");
  for (const r of c.narrative.recommendations) w.bullet(r);
  if (c.insights.length) {
    w.heading("Supporting observations");
    for (const i of c.insights) w.bullet(`${i.title} - ${i.detail}`);
  }

  w.heading("Data notes");
  for (const n of c.dataNotes) w.bullet(n);
  if (c.ai.note) w.bullet(c.ai.note);

  w.finish(`Generated ${formatDateTime(c.generatedAt)} IST  |  Confidential - internal use only  |  Contains masked personal data`);
  return Buffer.from(await w.doc.save());
}
