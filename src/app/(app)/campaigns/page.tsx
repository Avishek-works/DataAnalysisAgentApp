import Link from "next/link";
import { CheckSquare, Square } from "lucide-react";
import { FilterBar } from "@/components/controls";
import { hrefWith } from "@/components/table-nav";
import { Badge, Card, CardHeader, EmptyState, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { campaignInsights, rate, wilsonLower } from "@/lib/domain/insights";
import { can } from "@/lib/shared/constants";
import { cn } from "@/lib/shared/cn";
import { formatDate, formatNumber, formatPercent } from "@/lib/shared/format";
import { requirePageUser } from "@/lib/server/auth";
import { getCampaignPerf, type CampaignRow } from "@/lib/server/analytics/campaigns";
import { filtersToQuery, getFilterOptions, parseFilters, type SearchParams } from "@/lib/server/analytics/filters";
import { getDataset } from "@/lib/server/dataset";
import { getSettings } from "@/lib/server/settings";

export const metadata = { title: "Campaigns" };

const INSIGHT_TONE = { positive: "good", negative: "accent", warning: "warn", neutral: "neutral" } as const;

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requirePageUser();
  const dataset = await getDataset();
  const params = await searchParams;
  const s = await getSettings();
  const f = await parseFilters(dataset, params);
  const [opts, rows] = await Promise.all([getFilterOptions(dataset), getCampaignPerf(dataset, f, s)]);
  const insights = campaignInsights(rows.filter((r) => r.messages > 0 || r.registrations > 0), s.minSampleSize);
  const compare = String(params.compare ?? "").split(",").filter(Boolean);
  const ranked = [...rows].sort((a, b) => {
    const sa = a.reached < s.minSampleSize ? -1 : wilsonLower(a.registrations, a.reached);
    const sb = b.reached < s.minSampleSize ? -1 : wilsonLower(b.registrations, b.reached);
    return sb - sa || b.reached - a.reached;
  });
  const cmp = ranked.filter((r) => compare.includes(r.id));
  const q = filtersToQuery(f);

  const toggle = (id: string) => {
    const next = compare.includes(id) ? compare.filter((x) => x !== id) : [...compare, id].slice(-4);
    return hrefWith("/campaigns", params, { compare: next.join(",") || null });
  };

  return (
    <>
      <PageHeader
        title="Campaign analysis"
        description="Ranked by conversion rate adjusted for sample size (Wilson lower bound) – not raw registration counts. Select up to four campaigns to compare."
        actions={can(user.role, "export:data") ? <LinkButton href={`/api/export${q ? `${q}&` : "?"}kind=campaigns&format=xlsx`} size="sm">Export Excel</LinkButton> : null}
      />
      <FilterBar campaigns={opts.campaigns} influencers={opts.influencers} brokers={opts.brokers} showSegment={false} />

      {!rows.length ? (
        <Card>
          <EmptyState title="No campaigns yet" description="Campaigns are created automatically from the campaign column of WhatsApp message reports." />
        </Card>
      ) : (
        <>
          <div className="mb-6 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {insights.map((i, idx) => (
              <Card key={idx} className="px-4 py-3">
                <div className="mb-1.5 flex items-center gap-2">
                  <Badge tone={INSIGHT_TONE[i.kind]}>{i.kind === "positive" ? "Strength" : i.kind === "negative" ? "Concern" : i.kind === "warning" ? "Attention" : "Observation"}</Badge>
                </div>
                <div className="text-sm font-semibold">{i.title}</div>
                <p className="mt-1 text-sm text-muted">{i.detail}</p>
              </Card>
            ))}
          </div>

          {cmp.length ? <Comparison rows={cmp} minSample={s.minSampleSize} clearHref={hrefWith("/campaigns", params, { compare: null })} /> : null}

          <Card>
            <CardHeader title="All campaigns" subtitle={`Rates are shown with their sample size (n = reached contacts). Below ${s.minSampleSize} reached contacts a campaign is not ranked.`} />
            <Table>
              <thead>
                <tr>
                  <Th className="w-8"> </Th>
                  <Th>Campaign</Th>
                  <Th>Influencer · Broker</Th>
                  <Th>Dates</Th>
                  <Th align="right">Targeted</Th>
                  <Th align="right">Reached</Th>
                  <Th align="right">Messages</Th>
                  <Th align="right">Delivered</Th>
                  <Th align="right">Failed</Th>
                  <Th align="right">Regs</Th>
                  <Th align="right">Conv. rate</Th>
                  <Th align="right">High-pri</Th>
                  <Th align="right">Potential</Th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((r) => {
                  const low = r.reached < s.minSampleSize;
                  const sel = compare.includes(r.id);
                  return (
                    <tr key={r.id} className={cn("hover:bg-[#fafafa]", sel && "bg-accent-soft/40")}>
                      <Td>
                        <Link href={toggle(r.id)} scroll={false} aria-label={sel ? "Remove from comparison" : "Add to comparison"} className="text-muted hover:text-ink">
                          {sel ? <CheckSquare size={15} className="text-accent" /> : <Square size={15} />}
                        </Link>
                      </Td>
                      <Td>
                        <Link href={`/campaigns/${r.id}`} className="font-medium hover:underline">{r.name}</Link>
                        <div className="mt-0.5 flex gap-1">
                          <Badge>{r.status}</Badge>
                          {low ? <Badge tone="warn">low sample</Badge> : null}
                        </div>
                      </Td>
                      <Td className="text-muted">
                        {r.influencer ?? "—"}
                        <div className="text-xs">{r.broker ?? "—"}</div>
                      </Td>
                      <Td className="whitespace-nowrap text-xs text-muted">
                        {formatDate(r.startDate)}
                        <div>{formatDate(r.endDate)}</div>
                      </Td>
                      <Td align="right">{formatNumber(r.targeted)}</Td>
                      <Td align="right">{formatNumber(r.reached)}</Td>
                      <Td align="right">{formatNumber(r.messages)}</Td>
                      <Td align="right">{formatNumber(r.delivered)}</Td>
                      <Td align="right">
                        {formatNumber(r.failed)}
                        <div className={cn("text-xs", rate(r.failed, r.messages) >= 0.15 ? "text-accent" : "text-muted")}>{formatPercent(rate(r.failed, r.messages))}</div>
                      </Td>
                      <Td align="right">
                        {formatNumber(r.registrations)}
                        {r.ambiguous ? <div className="text-xs text-muted">+{r.ambiguous} ambiguous</div> : null}
                      </Td>
                      <Td align="right">
                        <span className={cn("font-semibold", low && "font-normal text-muted")}>{formatPercent(r.reached ? r.registrations / r.reached : null)}</span>
                        <div className="text-xs text-muted">n={formatNumber(r.reached)}</div>
                      </Td>
                      <Td align="right">
                        <Link href={`/contacts?segment=high_priority&campaign=${r.id}`} className="hover:underline">{formatNumber(r.highPriority)}</Link>
                      </Td>
                      <Td align="right">
                        <Link href={`/contacts?segment=potential&campaign=${r.id}`} className="hover:underline">{formatNumber(r.potential)}</Link>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>
        </>
      )}
    </>
  );
}

function Comparison({ rows, minSample, clearHref }: { rows: CampaignRow[]; minSample: number; clearHref: string }) {
  const metrics: [string, (r: CampaignRow) => string][] = [
    ["Influencer", (r) => r.influencer ?? "—"],
    ["Broker", (r) => r.broker ?? "—"],
    ["Contacts targeted", (r) => formatNumber(r.targeted)],
    ["Contacts reached", (r) => formatNumber(r.reached)],
    ["Messages", (r) => formatNumber(r.messages)],
    ["Delivery failure rate", (r) => formatPercent(rate(r.failed, r.messages))],
    ["Attributed registrations", (r) => `${formatNumber(r.registrations)} (${formatNumber(r.confirmed)} confirmed)`],
    ["Conversion rate", (r) => `${formatPercent(r.reached ? r.registrations / r.reached : null)}${r.reached < minSample ? " · low sample" : ""}`],
    ["Conversion range (95%)", (r) => (r.reached ? `≥ ${formatPercent(wilsonLower(r.registrations, r.reached))}` : "—")],
    ["High-priority non-converters", (r) => formatNumber(r.highPriority)],
    ["Engaged, not converted", (r) => formatNumber(r.engaged)],
    ["Template", (r) => r.template ?? "—"],
  ];
  return (
    <Card className="mb-6">
      <CardHeader title="Comparison" subtitle="Side by side for the selected campaigns" action={<LinkButton href={clearHref} size="sm" variant="ghost">Clear</LinkButton>} />
      <Table>
        <thead>
          <tr>
            <Th>Metric</Th>
            {rows.map((r) => (
              <Th key={r.id}>{r.name}</Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {metrics.map(([label, fn]) => (
            <tr key={label}>
              <Td className="text-muted">{label}</Td>
              {rows.map((r) => (
                <Td key={r.id} className="max-w-xs">{fn(r)}</Td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}
