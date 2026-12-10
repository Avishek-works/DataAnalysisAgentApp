import { formatNumber, formatPercent } from "@/lib/shared/format";

/** Wilson score interval lower bound – ranks rates without rewarding tiny samples. */
export function wilsonLower(successes: number, n: number, z = 1.96): number {
  if (n <= 0) return 0;
  const p = successes / n;
  const z2 = z * z;
  return (p + z2 / (2 * n) - z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / (1 + z2 / n);
}

/** Two-proportion z statistic (pooled). |z| ≥ 1.96 ≈ 95% confidence the rates differ. */
export function twoProportionZ(x1: number, n1: number, x2: number, n2: number): number {
  if (n1 <= 0 || n2 <= 0) return 0;
  const p = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  if (se === 0) return 0;
  return (x1 / n1 - x2 / n2) / se;
}

export interface CampaignPerf {
  id: string;
  name: string;
  influencer: string | null;
  broker: string | null;
  template: string | null;
  targeted: number; // unique contacts messaged
  reached: number; // unique contacts with ≥1 delivered message
  messages: number;
  delivered: number;
  failed: number;
  registrations: number; // confirmed + probable attributed registrations
  confirmed: number;
  probable: number;
  ambiguous: number; // registrations where this campaign is one of several candidates
  highPriority: number;
  potential: number;
  engaged: number;
}

export interface Insight {
  kind: "positive" | "negative" | "warning" | "neutral";
  title: string;
  detail: string;
}

export const rate = (x: number, n: number) => (n > 0 ? x / n : 0);

export function campaignInsights(perfs: CampaignPerf[], minSample: number): Insight[] {
  const out: Insight[] = [];
  if (!perfs.length) {
    return [{ kind: "neutral", title: "No campaign data yet", detail: "Import a WhatsApp message report to see campaign analysis." }];
  }
  const totReached = perfs.reduce((a, p) => a + p.reached, 0);
  const totRegs = perfs.reduce((a, p) => a + p.registrations, 0);
  const totMsgs = perfs.reduce((a, p) => a + p.messages, 0);
  const totFailed = perfs.reduce((a, p) => a + p.failed, 0);
  const overall = rate(totRegs, totReached);
  const overallFail = rate(totFailed, totMsgs);
  const eligible = perfs.filter((p) => p.reached >= minSample);
  const small = perfs.filter((p) => p.reached < minSample);

  if (eligible.length) {
    const best = [...eligible].sort((a, b) => wilsonLower(b.registrations, b.reached) - wilsonLower(a.registrations, a.reached))[0];
    if (best.registrations > 0) {
      out.push({
        kind: "positive",
        title: `Best performer: ${best.name}`,
        detail: `${formatPercent(rate(best.registrations, best.reached))} of ${formatNumber(best.reached)} reached contacts registered (${formatNumber(best.registrations)} attributed registrations) – the strongest rate after adjusting for sample size.`,
      });
    }
    if (overall > 0) {
      for (const p of eligible) {
        const r = rate(p.registrations, p.reached);
        const z = twoProportionZ(p.registrations, p.reached, totRegs - p.registrations, totReached - p.reached);
        if (r < overall * 0.5 && z <= -1.96) {
          out.push({
            kind: "negative",
            title: `Low conversion: ${p.name}`,
            detail: `Converts ${formatPercent(r)} of ${formatNumber(p.reached)} reached contacts against ${formatPercent(overall)} overall – a statistically meaningful gap. Review the message template and offer.`,
          });
        }
      }
    }
    // smaller audience, better conversion
    const sorted = [...eligible].sort((a, b) => rate(b.registrations, b.reached) - rate(a.registrations, a.reached));
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i];
      const b = sorted.find((x) => x.reached > a.reached * 1.5 && rate(x.registrations, x.reached) < rate(a.registrations, a.reached));
      if (b && twoProportionZ(a.registrations, a.reached, b.registrations, b.reached) >= 1.96) {
        out.push({
          kind: "neutral",
          title: `${a.name} outperforms a larger campaign`,
          detail: `${a.name} converted ${formatPercent(rate(a.registrations, a.reached))} of ${formatNumber(a.reached)} reached contacts, versus ${formatPercent(rate(b.registrations, b.reached))} of ${formatNumber(b.reached)} for ${b.name}, despite reaching fewer people.`,
        });
        break;
      }
    }
  }

  const mostNonConv = [...perfs].sort((a, b) => b.highPriority - a.highPriority)[0];
  if (mostNonConv && mostNonConv.highPriority >= 10) {
    out.push({
      kind: "warning",
      title: `Unconverted backlog: ${mostNonConv.name}`,
      detail: `${formatNumber(mostNonConv.highPriority)} contacts received repeated delivered messages from this campaign without registering. They are queued as high-priority follow-ups.`,
    });
  }

  for (const p of perfs) {
    const fr = rate(p.failed, p.messages);
    if (p.messages >= minSample && fr >= Math.max(0.15, overallFail * 1.5)) {
      out.push({
        kind: "warning",
        title: `High delivery failure: ${p.name}`,
        detail: `${formatPercent(fr)} of ${formatNumber(p.messages)} messages failed (overall ${formatPercent(overallFail)}). Check list quality and number formats for this campaign.`,
      });
    }
  }

  // influencers
  const infl = new Map<string, { regs: number; reached: number }>();
  for (const p of perfs) {
    const k = p.influencer ?? "Unassigned";
    const v = infl.get(k) ?? { regs: 0, reached: 0 };
    v.regs += p.registrations;
    v.reached += p.reached;
    infl.set(k, v);
  }
  const topInfl = [...infl.entries()].filter(([, v]) => v.reached >= minSample).sort((a, b) => b[1].regs - a[1].regs)[0];
  if (topInfl && topInfl[1].regs > 0 && infl.size > 1) {
    out.push({
      kind: "positive",
      title: `Most registrations: ${topInfl[0]}`,
      detail: `${formatNumber(topInfl[1].regs)} attributed registration${topInfl[1].regs === 1 ? "" : "s"} from ${formatNumber(topInfl[1].reached)} reached contacts (${formatPercent(rate(topInfl[1].regs, topInfl[1].reached))}).`,
    });
  }

  // templates
  const tmpl = new Map<string, { regs: number; reached: number }>();
  for (const p of perfs) {
    if (!p.template) continue;
    const v = tmpl.get(p.template) ?? { regs: 0, reached: 0 };
    v.regs += p.registrations;
    v.reached += p.reached;
    tmpl.set(p.template, v);
  }
  const tEligible = [...tmpl.entries()].filter(([, v]) => v.reached >= minSample);
  if (tEligible.length >= 2) {
    tEligible.sort((a, b) => rate(b[1].regs, b[1].reached) - rate(a[1].regs, a[1].reached));
    const [hiName, hi] = tEligible[0];
    const [loName, lo] = tEligible[tEligible.length - 1];
    const z = twoProportionZ(hi.regs, hi.reached, lo.regs, lo.reached);
    out.push({
      kind: "neutral",
      title: "Template comparison",
      detail:
        z >= 1.96
          ? `Template "${short(hiName)}" converted ${formatPercent(rate(hi.regs, hi.reached))} (n=${formatNumber(hi.reached)}) versus "${short(loName)}" at ${formatPercent(rate(lo.regs, lo.reached))} (n=${formatNumber(lo.reached)}). The difference is statistically meaningful.`
          : `Templates differ (${formatPercent(rate(hi.regs, hi.reached))} vs ${formatPercent(rate(lo.regs, lo.reached))}) but the gap is within normal variation for these sample sizes – not enough evidence to prefer one.`,
    });
  } else if (tmpl.size >= 2) {
    out.push({
      kind: "neutral",
      title: "Template comparison: insufficient data",
      detail: `At least two templates need ${minSample}+ reached contacts each before they can be compared.`,
    });
  }

  if (small.length) {
    out.push({
      kind: "neutral",
      title: `${small.length} small campaign${small.length > 1 ? "s" : ""} not ranked`,
      detail: `${small
        .slice(0, 4)
        .map((p) => p.name)
        .join(", ")}${small.length > 4 ? "…" : ""} reached fewer than ${minSample} contacts; their rates are shown with sample sizes but excluded from rankings.`,
    });
  }

  const amb = perfs.reduce((a, p) => a + p.ambiguous, 0);
  if (amb > 0 && amb / Math.max(1, totRegs + amb) >= 0.2) {
    out.push({
      kind: "warning",
      title: "Attribution gaps",
      detail: `Some registrations could not be tied to a single campaign because contacts received several campaigns and no referral code was reported. Unique referral codes per campaign would make attribution exact.`,
    });
  }
  return out;
}

function short(s: string, n = 40): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
