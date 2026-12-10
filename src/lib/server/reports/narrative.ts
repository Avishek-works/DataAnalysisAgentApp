import "server-only";
import { formatNumber, formatPercent } from "@/lib/shared/format";
import type { ReportContent } from "./build";

function delta(cur: number | null, prev: number | null, isRate = false): string {
  if (cur === null || prev === null) return "";
  if (isRate) {
    const pts = (cur - prev) * 100;
    if (Math.abs(pts) < 0.05) return " (unchanged from the previous period)";
    return ` (${pts > 0 ? "up" : "down"} ${Math.abs(pts).toFixed(1)} points from ${formatPercent(prev)})`;
  }
  if (prev === 0) return cur === 0 ? "" : " (none in the previous period)";
  const d = ((cur - prev) / prev) * 100;
  if (Math.abs(d) < 0.5) return " (unchanged from the previous period)";
  return ` (${d > 0 ? "up" : "down"} ${Math.abs(d).toFixed(0)}% from ${formatNumber(prev)})`;
}

/** Deterministic narrative: every sentence is generated from computed figures. */
export function buildNarrative(c: ReportContent): ReportContent["narrative"] {
  const cur = c.current;
  const prev = c.previous;
  const parts: string[] = [];

  if (cur.messages === 0 && cur.registrations === 0) {
    parts.push(`No WhatsApp activity or registrations were recorded for ${c.scope.toLowerCase()} between ${c.periodLabel}.`);
  } else {
    parts.push(
      `Between ${c.periodLabel}, campaigns sent ${formatNumber(cur.messages)} WhatsApp messages${delta(cur.messages, prev.messages)} and successfully reached ${formatNumber(cur.contactsReached)} unique contacts; ${formatPercent(cur.deliveryRate)} of messages were delivered.`,
    );
    parts.push(
      `${formatNumber(cur.registrations)} registrations are dated within the period${delta(cur.registrations, prev.registrations)}, ${formatNumber(cur.registrationsMatched)} of them linked to WhatsApp contacts.`,
    );
    if (cur.conversionRate !== null)
      parts.push(
        `${formatPercent(cur.conversionRate)} of reached contacts have registered${delta(cur.conversionRate, prev.conversionRate, true)}.`,
      );
    if (cur.newHighPriority) parts.push(`${formatNumber(cur.newHighPriority)} contacts became new high-priority follow-ups.`);
  }
  const caveat = c.dataNotes.find((n) => n.includes("not yet visible") || n.includes("cannot be calculated"));
  if (caveat) parts.push(caveat);

  const recs: string[] = [];
  const hp = c.segments.find((s) => s.segment === "high_priority")?.count ?? 0;
  if (hp > 0)
    recs.push(
      `Work the calling queue: ${formatNumber(hp)} contacts have received repeated delivered messages without registering; ${formatNumber(c.calling.high)} are currently high-tier and ${formatNumber(c.calling.dueFollowUps)} scheduled follow-ups are due.`,
    );
  for (const i of c.insights) {
    if (i.kind === "negative" || i.kind === "warning") recs.push(`${i.title}: ${i.detail}`);
  }
  const positives = c.insights.filter((i) => i.kind === "positive");
  for (const p of positives.slice(0, 2)) recs.push(`${p.title}: ${p.detail}`);
  if (c.unmatchedRegistrations > 0)
    recs.push(
      `Resolve ${formatNumber(c.unmatchedRegistrations)} registrations that are not linked to a WhatsApp contact so attribution and conversion figures stay accurate.`,
    );
  const eligible = c.campaigns.filter((x) => !x.lowSample);
  if (!eligible.length && c.campaigns.length)
    recs.push("Campaign sample sizes are too small for reliable comparisons this period; avoid drawing conclusions from rate differences.");
  if (!recs.length) recs.push("Insufficient data for specific recommendations – import the latest WhatsApp and broker reports.");

  return { executiveSummary: parts.join(" "), recommendations: recs.slice(0, 8), source: "rules" };
}
