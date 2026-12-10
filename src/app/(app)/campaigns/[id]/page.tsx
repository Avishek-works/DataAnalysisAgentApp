import Link from "next/link";
import { notFound } from "next/navigation";
import { COLORS, StackedTimeChart } from "@/components/charts";
import { CampaignForm } from "@/components/campaign-form";
import { Badge, Card, CardHeader, LinkButton, Notice, PageHeader, Stat } from "@/components/ui";
import { istDayKey } from "@/lib/domain/dates";
import { rate, wilsonLower } from "@/lib/domain/insights";
import { can, SEGMENT_META, SEGMENTS } from "@/lib/shared/constants";
import { formatNumber, formatPercent } from "@/lib/shared/format";
import { requirePageUser } from "@/lib/server/auth";
import { getCampaignPerf } from "@/lib/server/analytics/campaigns";
import { parseFilters } from "@/lib/server/analytics/filters";
import { getOverviewCharts } from "@/lib/server/analytics/overview";
import { getDataset } from "@/lib/server/dataset";
import { segmentCounts } from "@/lib/server/queries/contacts";
import { getSettings } from "@/lib/server/settings";

export const metadata = { title: "Campaign" };

export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const dataset = await getDataset();
  const s = await getSettings();
  const f = await parseFilters(dataset, { campaign: id });
  const [perf] = await getCampaignPerf(dataset, f, s);
  if (!perf) notFound();
  const [charts, segs] = await Promise.all([getOverviewCharts(dataset, f, s), segmentCounts(dataset, id)]);
  const low = perf.reached < s.minSampleSize;
  const conv = perf.reached ? perf.registrations / perf.reached : null;

  return (
    <>
      <PageHeader
        title={perf.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <Badge>{perf.status}</Badge>
            {perf.influencer ? <span>{perf.influencer}</span> : null}
            {perf.broker ? <span>· {perf.broker}</span> : null}
          </span>
        }
        actions={
          <>
            <LinkButton href={`/?campaign=${id}`} size="sm">Open in overview</LinkButton>
            <LinkButton href={`/calling?campaign=${id}`} size="sm" variant="primary">Calling list</LinkButton>
          </>
        }
      />
      {low ? (
        <Notice tone="warn" className="mb-4">
          Only {formatNumber(perf.reached)} contacts were reached – below the {s.minSampleSize}-contact minimum, so this campaign&apos;s conversion rate is not reliable enough to rank.
        </Notice>
      ) : null}
      <section className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <Stat label="Contacts targeted" value={formatNumber(perf.targeted)} />
        <Stat label="Contacts reached" value={formatNumber(perf.reached)} hint="≥1 delivered message" />
        <Stat label="Messages sent" value={formatNumber(perf.messages)} hint={`${formatNumber(perf.delivered)} delivered`} />
        <Stat label="Failed" value={formatNumber(perf.failed)} hint={`${formatPercent(rate(perf.failed, perf.messages))} of messages`} />
        <Stat label="Attributed registrations" value={formatNumber(perf.registrations)} hint={`${formatNumber(perf.confirmed)} confirmed · ${formatNumber(perf.probable)} probable${perf.ambiguous ? ` · ${perf.ambiguous} ambiguous` : ""}`} />
        <Stat label="Conversion rate" value={formatPercent(conv)} hint={perf.reached ? `n=${formatNumber(perf.reached)} · lower bound ${formatPercent(wilsonLower(perf.registrations, perf.reached))}` : undefined} emphasis={!low} />
      </section>

      <div className="mb-6 grid gap-4 xl:grid-cols-[2fr_1fr]">
        <StackedTimeChart
          title="Messages over time"
          granularity={charts.granularity}
          data={charts.messages}
          series={[
            { key: "delivered", label: "Delivered", color: COLORS.good },
            { key: "failed", label: "Failed", color: COLORS.critical },
            { key: "pending", label: "Not confirmed", color: COLORS.pending },
          ]}
        />
        <Card>
          <CardHeader title="Contacts in this campaign by segment" subtitle="A contact also messaged by other campaigns appears in each campaign's view" />
          <ul className="divide-y divide-line text-sm">
            {SEGMENTS.map((sg) => (
              <li key={sg}>
                <Link href={`/contacts?segment=${sg}&campaign=${id}`} className="flex items-center justify-between px-5 py-2.5 hover:bg-bg">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full" style={{ background: SEGMENT_META[sg].color }} />
                    {SEGMENT_META[sg].label}
                  </span>
                  <span className="tabular font-medium">{formatNumber(segs.get(sg) ?? 0)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card>
        <CardHeader title="Campaign details" subtitle="Referral codes and brokers drive attribution; edits trigger a recalculation." />
        <CampaignForm
          canEdit={can(user.role, "campaign:edit")}
          c={{
            id: perf.id,
            name: perf.name,
            influencer: perf.influencer,
            broker: perf.broker,
            referralLink: perf.referralLink,
            referralCode: perf.referralCode,
            template: perf.template,
            incentive: perf.incentive,
            status: perf.status,
            startDate: perf.startDate ? istDayKey(perf.startDate) : null,
            endDate: perf.endDate ? istDayKey(perf.endDate) : null,
          }}
        />
      </Card>
    </>
  );
}
