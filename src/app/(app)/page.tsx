import Link from "next/link";
import { COLORS, Histogram, PartBar, RankedBars, RateLineChart, StackedTimeChart } from "@/components/charts";
import { FilterBar } from "@/components/controls";
import { Card, CardHeader, EmptyState, LinkButton, Notice, PageHeader, Stat } from "@/components/ui";
import { rate } from "@/lib/domain/insights";
import { can, SEGMENT_META, SEGMENTS } from "@/lib/shared/constants";
import { formatNumber, formatPercent } from "@/lib/shared/format";
import { requirePageUser } from "@/lib/server/auth";
import { getCampaignPerf, getGroupPerf } from "@/lib/server/analytics/campaigns";
import { filtersToQuery, getFilterOptions, parseFilters, type SearchParams } from "@/lib/server/analytics/filters";
import { datasetIsEmpty, getKpis, getOverviewCharts } from "@/lib/server/analytics/overview";
import { getDataset } from "@/lib/server/dataset";
import { getSettings } from "@/lib/server/settings";

export const metadata = { title: "Overview" };

export default async function OverviewPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requirePageUser();
  const dataset = await getDataset();
  const params = await searchParams;

  if (await datasetIsEmpty(dataset)) {
    return (
      <>
        <PageHeader title="Overview" />
        <Card>
          <EmptyState
            title={dataset === "demo" ? "Demo data has not been generated" : "No data imported yet"}
            description={
              dataset === "demo"
                ? "An administrator can generate the synthetic demo dataset from Settings."
                : "Upload a WhatsApp message report, a delivery report and a broker registration report to see campaign intelligence."
            }
            action={
              dataset === "demo" ? (
                <LinkButton href="/settings?tab=data" variant="primary">Go to Settings</LinkButton>
              ) : can(user.role, "import:write") ? (
                <LinkButton href="/imports/new" variant="primary">Import a report</LinkButton>
              ) : null
            }
          />
        </Card>
      </>
    );
  }

  const s = await getSettings();
  const f = await parseFilters(dataset, params);
  const [opts, k, charts, perf, influencers, brokers] = await Promise.all([
    getFilterOptions(dataset),
    getKpis(dataset, f, s),
    getOverviewCharts(dataset, f, s),
    getCampaignPerf(dataset, f, s),
    getGroupPerf(dataset, f, s, "influencer"),
    getGroupPerf(dataset, f, s, "broker"),
  ]);
  const q = filtersToQuery(f);
  const active = perf.filter((p) => p.messages > 0);
  const segTotal = charts.segments.reduce((a, x) => a + x.count, 0);

  return (
    <>
      <PageHeader
        title="Overview"
        description="Unique contacts are counted once however many messages they received. Registrations are dated by their registration date, not the import date."
      />
      <FilterBar
        campaigns={opts.campaigns}
        influencers={opts.influencers}
        brokers={opts.brokers}
        segments={SEGMENTS.map((sg) => ({ value: sg, label: SEGMENT_META[sg].label }))}
      />

      <section className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Key metrics">
        <Stat label="Unique contacts reached" value={formatNumber(k.contactsReached)} hint={`${formatNumber(k.contactsTargeted)} messaged · ≥1 delivered`} />
        <Stat label="WhatsApp messages sent" value={formatNumber(k.messages)} hint="Total message volume" />
        <Stat label="Successfully delivered" value={formatNumber(k.delivered)} hint={`${formatPercent(rate(k.delivered, k.messages))} of messages`} />
        <Stat label="Failed messages" value={formatNumber(k.failed)} hint={`${formatPercent(rate(k.failed, k.messages))} of messages${k.pending ? ` · ${formatNumber(k.pending)} unconfirmed` : ""}`} />
        <Stat label="Registrations" value={formatNumber(k.registrations)} hint={`${formatNumber(k.registrationsMatched)} linked to WhatsApp contacts`} />
        <Stat
          label="Conversion rate"
          value={formatPercent(k.conversionRate)}
          hint={`${formatNumber(k.convertedContacts)} of ${formatNumber(k.contactsReached)} reached contacts`}
          emphasis
        />
        <Stat label="High-priority follow-ups" value={<Link href={`/segments/high_priority`} className="hover:underline">{formatNumber(k.highPriority)}</Link>} hint={`≥${s.highPriorityMinDelivered} delivered, not registered`} />
        <Stat label="Potential leads" value={<Link href={`/segments/potential`} className="hover:underline">{formatNumber(k.potential)}</Link>} hint="Need further nurturing" />
      </section>

      {k.registrationsUndated > 0 ? (
        <Notice tone="warn" className="mb-6">
          {formatNumber(k.registrationsUndated)} registrations have no registration date in the broker report and are excluded from date-filtered figures.
        </Notice>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <StackedTimeChart
          title="Messages sent over time"
          granularity={charts.granularity}
          data={charts.messages}
          series={[
            { key: "delivered", label: "Delivered", color: COLORS.good },
            { key: "failed", label: "Failed", color: COLORS.critical },
            { key: "pending", label: "Not confirmed", color: COLORS.pending },
          ]}
        />
        <StackedTimeChart
          title="Registrations over time"
          granularity={charts.granularity}
          data={charts.registrations}
          caveat="By registration date. The most recent days fill in as later broker reports arrive."
          series={[
            { key: "attributed", label: "Attributed (confirmed/probable)", color: COLORS.blue },
            { key: "ambiguous", label: "Ambiguous", color: COLORS.aqua },
            { key: "unattributed", label: "Unattributed", color: COLORS.pending },
          ]}
        />
        <RateLineChart
          title="Conversion trend by weekly cohort"
          subtitle="Share of contacts first reached in each week who have registered so far"
          data={charts.conversionTrend}
          caveat="Recent cohorts have had less time to register, so their rates are expected to rise."
        />
        <RankedBars
          title="Campaign conversion rates"
          subtitle="Attributed registrations ÷ unique reached contacts"
          valueFormat="percent"
          valueLabel="Conversion rate"
          rows={active
            .slice()
            .sort((a, b) => rate(b.registrations, b.reached) - rate(a.registrations, a.reached))
            .map((p) => ({
              label: p.name,
              value: rate(p.registrations, p.reached),
              note: `n=${formatNumber(p.reached)}${p.reached < s.minSampleSize ? " · low sample" : ""}`,
              muted: p.reached < s.minSampleSize,
            }))}
          caveat={`Campaigns with fewer than ${s.minSampleSize} reached contacts are greyed out – too small to compare.`}
        />
        <RankedBars
          title="Influencer performance"
          subtitle="Attributed registrations (rate of reached contacts)"
          valueLabel="Registrations"
          color={COLORS.violet}
          rows={influencers.map((g) => ({ label: g.key, value: g.registrations, note: `${formatPercent(rate(g.registrations, g.reached))} of ${formatNumber(g.reached)}` }))}
        />
        <RankedBars
          title="Broker / platform performance"
          subtitle="Attributed registrations (rate of reached contacts)"
          valueLabel="Registrations"
          color={COLORS.aqua}
          rows={brokers.map((g) => ({ label: g.key, value: g.registrations, note: `${formatPercent(rate(g.registrations, g.reached))} of ${formatNumber(g.reached)}` }))}
        />
        <div className="space-y-4">
          <PartBar
            title="Message delivery"
            parts={[
              { label: "Delivered", value: charts.delivery.delivered, color: COLORS.good },
              { label: "Failed", value: charts.delivery.failed, color: COLORS.critical },
              { label: "Not confirmed", value: charts.delivery.pending, color: COLORS.pending },
            ]}
          />
          <RankedBars
            title="Top failure reasons"
            color={COLORS.critical}
            valueLabel="Failed messages"
            rows={charts.failureReasons.map((r) => ({ label: r.reason, value: r.count }))}
          />
        </div>
        <Card>
          <CardHeader
            title="Contact segmentation"
            subtitle="Each contact appears in exactly one segment"
            action={<LinkButton href={`/segments${q}`} size="sm">Open segmentation</LinkButton>}
          />
          <ul className="divide-y divide-line">
            {charts.segments.map(({ segment, count }) => {
              const m = SEGMENT_META[segment];
              const share = segTotal ? count / segTotal : 0;
              return (
                <li key={segment}>
                  <Link href={`/segments/${segment}`} className="grid grid-cols-[1fr_120px_70px_56px] items-center gap-3 px-5 py-2.5 text-sm hover:bg-bg">
                    <span className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full" style={{ background: m.color }} aria-hidden />
                      <span className="text-muted">{m.letter}.</span> {m.label}
                    </span>
                    <span className="h-2 rounded-sm bg-bg">
                      <span className="block h-2 rounded-sm" style={{ width: `${Math.max(share * 100, 1)}%`, background: m.color }} />
                    </span>
                    <span className="tabular text-right font-medium">{formatNumber(count)}</span>
                    <span className="tabular text-right text-xs text-muted">{formatPercent(share)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {charts.unmatchedRegistrations ? (
            <p className="border-t border-line px-5 py-2.5 text-xs text-muted">
              Plus {formatNumber(charts.unmatchedRegistrations)} broker registrations not linked to any WhatsApp contact (see segment F).
            </p>
          ) : null}
        </Card>
        <Histogram
          title="Messages received before conversion"
          subtitle="Delivered messages before the registration date, per converted contact"
          xLabel="Delivered messages"
          data={charts.messagesBeforeConversion}
        />
        <Histogram
          title="Time from first delivered message to registration"
          xLabel="Days"
          color={COLORS.blue}
          data={charts.daysToRegistration}
          caveat="“Before first message” means the person was already registered when outreach began."
        />
      </div>
    </>
  );
}
