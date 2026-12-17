import { notFound } from "next/navigation";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Download, FileSpreadsheet, Sparkles } from "lucide-react";
import { PrintButton } from "@/components/print-button";
import { Badge, buttonClass, Card, CardHeader, LinkButton, Notice, PageHeader, PriorityBadge, Stat, Table, Td, Th } from "@/components/ui";
import { cn } from "@/lib/shared/cn";
import { SEGMENT_META } from "@/lib/shared/constants";
import { formatDateTime, formatNumber, formatPercent } from "@/lib/shared/format";
import { requirePageUser } from "@/lib/server/auth";
import { getDataset } from "@/lib/server/dataset";
import { metricRows, type ReportContent } from "@/lib/server/reports/build";
import { getReport } from "@/lib/server/reports/service";

export const metadata = { title: "Report" };

const INSIGHT_BADGE = {
  positive: { tone: "good", label: "Strength" },
  negative: { tone: "accent", label: "Concern" },
  warning: { tone: "warn", label: "Attention" },
  neutral: { tone: "neutral", label: "Observation" },
} as const;

/** Metrics where an increase is unambiguously good; the others are shown without judgement. */
const UP_IS_GOOD = ["reached", "Delivery success", "Registrations", "Converted", "Conversion rate"];

function direction(change: string): "up" | "down" | "flat" {
  if (change.startsWith("+") || change === "new") return "up";
  if (change.startsWith("-")) return "down";
  return "flat";
}

function ChangeCell({ label, change }: { label: string; change: string }) {
  const dir = direction(change);
  const judged = UP_IS_GOOD.some((k) => label.includes(k));
  const color = !judged || dir === "flat" ? "text-ink" : dir === "up" ? "text-[#0a6b1a]" : "text-accent";
  const Icon = dir === "up" ? ArrowUpRight : dir === "down" ? ArrowDownRight : ArrowRight;
  return (
    <span className={cn("inline-flex items-center justify-end gap-1 font-semibold", color)}>
      <Icon size={13} aria-hidden />
      {change}
    </span>
  );
}

function Section({ n, title, subtitle, action, children }: { n: number; title: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="break-inside-avoid">
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <span className="tabular text-xs font-semibold text-accent">{String(n).padStart(2, "0")}</span>
            {title}
          </span>
        }
        subtitle={subtitle}
        action={action}
      />
      <div>{children}</div>
    </Card>
  );
}

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePageUser();
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const dataset = await getDataset();
  const report = await getReport(dataset, id);
  if (!report) notFound();
  const c: ReportContent = report.content;
  const rows = metricRows(c);
  const top = c.insights.filter((i) => i.kind === "positive");
  const under = c.insights.filter((i) => i.kind === "negative");
  const totalContacts = c.segments.reduce((a, s) => a + s.count, 0);

  return (
    <>
      <PageHeader
        title={c.title}
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium text-ink">{c.periodLabel}</span>
            <span>· {c.scope}</span>
            <span>· compared with {c.previousLabel}</span>
            <span>· generated {formatDateTime(c.generatedAt)} IST</span>
            {dataset === "demo" ? <Badge tone="warn">Demo data</Badge> : null}
            {c.narrative.source === "ai" ? (
              <Badge tone="info">
                <Sparkles size={11} /> AI-assisted narrative
              </Badge>
            ) : null}
          </span>
        }
        actions={
          <div className="no-print flex flex-wrap items-center gap-2">
            <LinkButton href="/reports" size="sm" variant="ghost">
              All reports
            </LinkButton>
            <PrintButton />
            <a href={`/api/reports/${id}/xlsx`} className={buttonClass("secondary", "sm")}>
              <FileSpreadsheet size={14} /> Excel
            </a>
            <a href={`/api/reports/${id}/pdf`} className={buttonClass("primary", "sm")}>
              <Download size={14} /> PDF
            </a>
          </div>
        }
      />

      <div className="space-y-4">
        <Section n={1} title="Executive summary">
          <div className="space-y-3 px-5 py-4">
            <p className="max-w-4xl text-[15px] leading-relaxed text-ink">{c.narrative.executiveSummary}</p>
            <p className="text-xs text-muted">
              {c.narrative.source === "ai"
                ? `Narrative written with AI (${c.ai.model ?? "model not recorded"}) from aggregated figures; all figures validated against computed data.`
                : "Generated from rules over computed data."}
            </p>
            {c.ai.requested && c.ai.note ? <Notice tone={c.ai.used ? "info" : "warn"}>{c.ai.note}</Notice> : null}
          </div>
        </Section>

        <Section n={2} title="Key metrics" subtitle={`This period vs the previous equivalent period (${c.previousLabel})`}>
          <section className="grid grid-cols-2 gap-3 border-b border-line p-4 md:grid-cols-3 xl:grid-cols-6">
            <Stat label="Unique contacts reached" value={formatNumber(c.current.contactsReached)} />
            <Stat label="Messages sent" value={formatNumber(c.current.messages)} />
            <Stat label="Delivery success rate" value={formatPercent(c.current.deliveryRate)} />
            <Stat label="Registrations" value={formatNumber(c.current.registrations)} hint={`${formatNumber(c.current.registrationsMatched)} linked to contacts`} />
            <Stat label="Conversion rate" value={formatPercent(c.current.conversionRate)} emphasis />
            <Stat label="New high-priority leads" value={formatNumber(c.current.newHighPriority)} />
          </section>
          <Table>
            <thead>
              <tr>
                <Th>Metric</Th>
                <Th align="right">This period</Th>
                <Th align="right">Previous period</Th>
                <Th align="right">Change</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label}>
                  <Td>{r.label}</Td>
                  <Td align="right" className="font-medium">
                    {r.current}
                  </Td>
                  <Td align="right" className="text-muted">
                    {r.previous}
                  </Td>
                  <Td align="right">{r.change}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Section>

        <Section n={3} title="Campaign performance" subtitle="Conversion = attributed registrations ÷ unique reached contacts. Low-sample campaigns are shown but not ranked.">
          {top.length || under.length ? (
            <div className="grid gap-3 border-b border-line p-4 md:grid-cols-2">
              <div>
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Top performing</div>
                {top.length ? (
                  <ul className="space-y-2">
                    {top.map((i, idx) => (
                      <li key={idx} className="rounded-md border border-[#c6e9cd] bg-[#f3fbf4] px-3 py-2 text-sm">
                        <div className="font-medium">{i.title}</div>
                        <div className="mt-0.5 text-muted">{i.detail}</div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted">No campaign stands out with enough data this period.</p>
                )}
              </div>
              <div>
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Underperforming</div>
                {under.length ? (
                  <ul className="space-y-2">
                    {under.map((i, idx) => (
                      <li key={idx} className="rounded-md border border-[#f6c9d0] bg-accent-soft/50 px-3 py-2 text-sm">
                        <div className="font-medium">{i.title}</div>
                        <div className="mt-0.5 text-muted">{i.detail}</div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted">No statistically meaningful underperformance detected.</p>
                )}
              </div>
            </div>
          ) : (
            <div className="border-b border-line p-4">
              <Notice tone="warn">Not enough data this period to identify top- or under-performing campaigns with confidence.</Notice>
            </div>
          )}
          {c.campaigns.length ? (
            <Table>
              <thead>
                <tr>
                  <Th>Campaign</Th>
                  <Th>Influencer</Th>
                  <Th>Broker</Th>
                  <Th align="right">Reached</Th>
                  <Th align="right">Messages</Th>
                  <Th align="right">Registrations</Th>
                  <Th align="right">Conversion</Th>
                  <Th align="right">Failure rate</Th>
                  <Th align="right">High-priority</Th>
                </tr>
              </thead>
              <tbody>
                {c.campaigns.map((x) => (
                  <tr key={x.name}>
                    <Td>
                      <span className="font-medium">{x.name}</span>
                      {x.lowSample ? (
                        <span className="ml-2">
                          <Badge tone="warn">low sample</Badge>
                        </span>
                      ) : null}
                    </Td>
                    <Td className="text-muted">{x.influencer ?? "—"}</Td>
                    <Td className="text-muted">{x.broker ?? "—"}</Td>
                    <Td align="right">{formatNumber(x.reached)}</Td>
                    <Td align="right">{formatNumber(x.messages)}</Td>
                    <Td align="right">{formatNumber(x.registrations)}</Td>
                    <Td align="right" className={cn(x.lowSample ? "text-muted" : "font-semibold")}>
                      {formatPercent(x.conversionRate)}
                    </Td>
                    <Td align="right" className={cn((x.failureRate ?? 0) >= 0.15 && "text-accent")}>
                      {formatPercent(x.failureRate)}
                    </Td>
                    <Td align="right">{formatNumber(x.highPriority)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <p className="px-5 py-4 text-sm text-muted">No campaign activity in this period.</p>
          )}
          {c.influencers.length > 1 ? (
            <div className="border-t border-line px-5 py-3 text-xs text-muted">
              <span className="font-semibold text-ink">By influencer: </span>
              {c.influencers
                .map((i) => `${i.name} – ${formatNumber(i.registrations)} registrations from ${formatNumber(i.reached)} reached (${formatPercent(i.conversionRate)})`)
                .join(" · ")}
            </div>
          ) : null}
        </Section>

        <Section n={4} title="Contact segmentation" subtitle="Deduplicated master contact counts at the time the report was generated">
          <Table>
            <thead>
              <tr>
                <Th>Segment</Th>
                <Th align="right">Contacts</Th>
                <Th align="right">Share</Th>
              </tr>
            </thead>
            <tbody>
              {c.segments.map((s) => {
                const m = SEGMENT_META[s.segment];
                return (
                  <tr key={s.segment}>
                    <Td>
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full" style={{ background: m.color }} aria-hidden />
                        <span className="text-muted">{m.letter}.</span> {m.label}
                      </span>
                    </Td>
                    <Td align="right" className="font-medium">
                      {formatNumber(s.count)}
                    </Td>
                    <Td align="right" className="text-muted">
                      {formatPercent(totalContacts ? s.count / totalContacts : null)}
                    </Td>
                  </tr>
                );
              })}
              <tr>
                <Td className="text-muted">Broker registrations not linked to any WhatsApp contact</Td>
                <Td align="right" className="font-medium">
                  {formatNumber(c.unmatchedRegistrations)}
                </Td>
                <Td align="right" className="text-muted">
                  —
                </Td>
              </tr>
            </tbody>
          </Table>
        </Section>

        <Section
          n={5}
          title="Calling recommendations"
          subtitle="Explainable priority scores; message count is a follow-up signal, not proof of intent. Numbers are masked in reports."
          action={
            <LinkButton href="/calling" size="sm" className="no-print">
              Open calling list
            </LinkButton>
          }
        >
          <section className="grid grid-cols-2 gap-3 border-b border-line p-4 md:grid-cols-4">
            <Stat label="High priority" value={formatNumber(c.calling.high)} emphasis />
            <Stat label="Medium priority" value={formatNumber(c.calling.medium)} />
            <Stat label="Low priority" value={formatNumber(c.calling.low)} />
            <Stat label="Follow-ups due" value={formatNumber(c.calling.dueFollowUps)} />
          </section>
          {c.calling.top.length ? (
            <Table>
              <thead>
                <tr>
                  <Th>Contact</Th>
                  <Th>Mobile</Th>
                  <Th>Priority</Th>
                  <Th>Why</Th>
                  <Th>Suggested next action</Th>
                  <Th>Campaign</Th>
                </tr>
              </thead>
              <tbody>
                {c.calling.top.map((t, i) => (
                  <tr key={i}>
                    <Td className="font-medium">{t.name}</Td>
                    <Td className="tabular whitespace-nowrap text-muted">{t.phone}</Td>
                    <Td>
                      <PriorityBadge tier={t.tier} score={t.score} />
                    </Td>
                    <Td className="max-w-xs text-xs text-muted">{t.reason}</Td>
                    <Td className="max-w-xs text-xs">{t.nextAction}</Td>
                    <Td className="text-xs text-muted">{t.campaign ?? "—"}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <p className="px-5 py-4 text-sm text-muted">No contacts are currently eligible for calling.</p>
          )}
        </Section>

        <Section n={6} title="Trend analysis" subtitle={`${c.periodLabel} compared with ${c.previousLabel}`}>
          <ul className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.label} className="grid grid-cols-[1fr_auto_auto] items-center gap-4 px-5 py-2.5 text-sm">
                <span>{r.label}</span>
                <span className="tabular text-muted">
                  {r.previous} → <span className="font-medium text-ink">{r.current}</span>
                </span>
                <span className="tabular w-24 text-right">
                  <ChangeCell label={r.label} change={r.change} />
                </span>
              </li>
            ))}
          </ul>
          <p className="border-t border-line px-5 py-2.5 text-[11px] text-muted">
            Green/red marks only metrics where higher is clearly better. Registrations are dated by registration date, so the latest days can still rise as later broker reports arrive.
          </p>
        </Section>

        <Section
          n={7}
          title="AI recommendations"
          subtitle={c.narrative.source === "ai" ? "Written with AI from aggregated, validated figures" : "Rule-based recommendations derived from the computed figures"}
        >
          <ol className="list-decimal space-y-2 py-4 pl-10 pr-5 text-sm leading-relaxed">
            {c.narrative.recommendations.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ol>
        </Section>

        {c.insights.length ? (
          <Section n={8} title="Supporting observations" subtitle="Each observation is computed from imported records with sample-size checks">
            <ul className="divide-y divide-line">
              {c.insights.map((i, idx) => {
                const b = INSIGHT_BADGE[i.kind];
                return (
                  <li key={idx} className="flex gap-3 px-5 py-3 text-sm">
                    <span className="shrink-0 pt-0.5">
                      <Badge tone={b.tone}>{b.label}</Badge>
                    </span>
                    <span>
                      <span className="font-medium">{i.title}</span>
                      <span className="text-muted"> – {i.detail}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </Section>
        ) : null}

        <Section n={c.insights.length ? 9 : 8} title="Data notes">
          <ul className="list-disc space-y-1.5 py-4 pl-10 pr-5 text-sm text-muted">
            {c.dataNotes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
            {c.ai.note && !c.ai.requested ? <li>{c.ai.note}</li> : null}
          </ul>
        </Section>
      </div>
    </>
  );
}
