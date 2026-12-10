import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { SEGMENT_META } from "@/lib/shared/constants";
import type { ReportContent } from "./build";

const NarrativeSchema = z.object({
  executiveSummary: z.string().describe("Executive summary, at most 120 words, plain prose."),
  recommendations: z.array(z.string()).describe("3 to 6 recommendations, one or two sentences each."),
});

const SYSTEM = `You write the narrative sections of an internal weekly report for a team that runs WhatsApp referral campaigns with finance influencers to drive broking-account registrations.

You receive a JSON object of facts computed by the system. Rules:
- Use only the facts provided. Every number you write must appear in the facts exactly as given (counts, or percentages as given). Do not compute new numbers, totals, differences or ratios.
- Do not invent causes, customer behaviour or engagement that the facts do not state. Message volume is a follow-up signal, not proof of interest.
- Treat campaigns flagged lowSample as too small to rank.
- If dataNotes say data is missing or incomplete, say so plainly.
- Recommendations must be specific and actionable (which campaign, which list, what to check), each grounded in a stated fact.
- No contact names or phone numbers exist in the facts; never refer to individuals.
- Indian English, concise, professional, no headings, no markdown.`;

function pct(v: number | null): string | null {
  return v === null ? null : `${(v * 100).toFixed(1)}%`;
}

function changeText(cur: number | null, prev: number | null, rateMetric = false): string | null {
  if (cur === null || prev === null) return null;
  if (rateMetric) return `${(cur - prev) * 100 >= 0 ? "+" : ""}${((cur - prev) * 100).toFixed(1)} percentage points`;
  if (prev === 0) return null;
  const d = ((cur - prev) / prev) * 100;
  return `${d >= 0 ? "+" : ""}${d.toFixed(0)}%`;
}

/** Aggregated, anonymised facts – the only data that leaves the server. */
export function aiFacts(c: ReportContent) {
  const m = (k: keyof ReportContent["current"], rateMetric = false) => {
    const cur = c.current[k] as number | null;
    const prev = c.previous[k] as number | null;
    return {
      current: rateMetric ? pct(cur) : cur,
      previous: rateMetric ? pct(prev) : prev,
      change: changeText(cur, prev, rateMetric),
    };
  };
  return {
    period: c.periodLabel,
    previousPeriod: c.previousLabel,
    scope: c.scope,
    dataNotes: c.dataNotes,
    metrics: {
      uniqueContactsReached: m("contactsReached"),
      messagesSent: m("messages"),
      deliverySuccessRate: m("deliveryRate", true),
      failedMessages: m("failed"),
      registrations: m("registrations"),
      registrationsLinkedToWhatsAppContacts: m("registrationsMatched"),
      conversionRateOfReachedContacts: m("conversionRate", true),
      newHighPriorityLeads: m("newHighPriority"),
    },
    campaigns: c.campaigns.slice(0, 15).map((x) => ({
      name: x.name,
      influencer: x.influencer,
      broker: x.broker,
      reachedContacts: x.reached,
      messages: x.messages,
      attributedRegistrations: x.registrations,
      conversionRate: pct(x.conversionRate),
      deliveryFailureRate: pct(x.failureRate),
      highPriorityNonConverters: x.highPriority,
      lowSample: x.lowSample,
    })),
    influencers: c.influencers.slice(0, 10).map((i) => ({
      name: i.name,
      reachedContacts: i.reached,
      attributedRegistrations: i.registrations,
      conversionRate: pct(i.conversionRate),
    })),
    segments: Object.fromEntries(c.segments.map((s) => [SEGMENT_META[s.segment].label, s.count])),
    unmatchedRegistrations: c.unmatchedRegistrations,
    calling: { highTier: c.calling.high, mediumTier: c.calling.medium, lowTier: c.calling.low, dueFollowUps: c.calling.dueFollowUps },
    systemInsights: c.insights.map((i) => `${i.title}: ${i.detail}`),
  };
}

function numbersIn(text: string): string[] {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((x) => x.replace(/,/g, ""));
}

function canonical(n: string): string {
  const v = Number(n);
  return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : n;
}

/** Every number in the AI text must exist in the facts (or the period labels). */
export function validateNumbers(facts: unknown, text: string): string[] {
  const allowed = new Set(numbersIn(JSON.stringify(facts)).map(canonical));
  return [...new Set(numbersIn(text).map(canonical))].filter((n) => !allowed.has(n));
}

export interface AiResult {
  ok: boolean;
  model: string;
  narrative?: { executiveSummary: string; recommendations: string[] };
  note: string;
}

export async function aiNarrative(content: ReportContent): Promise<AiResult> {
  const model = process.env.ANTHROPIC_MODEL?.trim() || "claude-opus-5-5";
  const facts = aiFacts(content);
  const client = new Anthropic({ timeout: 120_000 });
  try {
    const res = await client.beta.messages.parse({
      model,
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "medium", format: betaZodOutputFormat(NarrativeSchema) },
      messages: [{ role: "user", content: `Facts for this report:\n${JSON.stringify(facts, null, 2)}` }],
    });
    if (res.stop_reason === "refusal") return { ok: false, model, note: "The AI service declined the request; the rule-based narrative is shown." };
    const out = res.parsed_output;
    if (!out || !out.executiveSummary || !out.recommendations?.length) {
      return { ok: false, model, note: "The AI response was incomplete; the rule-based narrative is shown." };
    }
    const unsupported = validateNumbers(facts, [out.executiveSummary, ...out.recommendations].join(" "));
    if (unsupported.length) {
      return {
        ok: false,
        model,
        note: `AI text rejected: it contained figures not present in the computed data (${unsupported.slice(0, 5).join(", ")}). The rule-based narrative is shown.`,
      };
    }
    return {
      ok: true,
      model: res.model ?? model,
      narrative: { executiveSummary: out.executiveSummary.trim(), recommendations: out.recommendations.slice(0, 6).map((r) => r.trim()) },
      note: "Narrative written by AI from aggregated figures only; every number was checked against the computed data.",
    };
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return { ok: false, model, note: "AI is not configured correctly (authentication failed); the rule-based narrative is shown." };
    if (err instanceof Anthropic.RateLimitError) return { ok: false, model, note: "AI service is rate-limited right now; the rule-based narrative is shown." };
    if (err instanceof Anthropic.APIError) return { ok: false, model, note: `AI service error (${err.status ?? "network"}); the rule-based narrative is shown.` };
    console.error("[ai] narrative failed", err);
    return { ok: false, model, note: "AI narrative failed; the rule-based narrative is shown." };
  }
}
