import Link from "next/link";
import { SelectFilter } from "@/components/controls";
import { Card, Notice, PageHeader } from "@/components/ui";
import { SEGMENT_META, SEGMENTS } from "@/lib/shared/constants";
import { formatNumber, formatPercent } from "@/lib/shared/format";
import { requirePageUser } from "@/lib/server/auth";
import { getFilterOptions, sp, type SearchParams } from "@/lib/server/analytics/filters";
import { getDataset } from "@/lib/server/dataset";
import { reviewKindCounts, segmentCounts } from "@/lib/server/queries/contacts";
import { getDb } from "@/lib/server/db";
import { sql } from "drizzle-orm";
import { getSettings } from "@/lib/server/settings";

export const metadata = { title: "Contact segmentation" };

export default async function SegmentsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requirePageUser();
  const dataset = await getDataset();
  const params = await searchParams;
  const campaign = sp(params, "campaign") ?? null;
  const s = await getSettings();
  const db = await getDb();
  const [opts, counts, reviews, unmatched] = await Promise.all([
    getFilterOptions(dataset),
    segmentCounts(dataset, campaign),
    reviewKindCounts(dataset),
    db.execute(sql`SELECT count(*)::int AS n FROM registrations WHERE dataset = ${dataset} AND contact_id IS NULL AND match_status <> 'no_match'`),
  ]);
  const total = SEGMENTS.reduce((a, k) => a + (counts.get(k) ?? 0), 0);
  const openReviews = [...reviews.values()].reduce((a, b) => a + b, 0);
  const unmatchedRegs = Number((unmatched.rows[0] as Record<string, unknown>)?.n ?? 0);
  const campaignName = opts.campaigns.find((c) => c.id === campaign)?.name;

  return (
    <>
      <PageHeader
        title="Contact segmentation"
        description="Every contact belongs to exactly one segment, assigned in this order: converted → opted out → needs verification → delivery failure → engaged → high priority → potential. Segments update automatically after every import, call log or manual resolution."
        actions={<SelectFilter param="campaign" label="Campaign context" allLabel="All campaigns (master view)" options={opts.campaigns.map((c) => ({ value: c.id, label: c.name }))} className="w-64" />}
      />
      {campaign ? (
        <Notice className="mb-4">
          Campaign view: contacts messaged by <strong>{campaignName}</strong>. A contact messaged by several campaigns appears in each campaign&apos;s view; the master count stays de-duplicated.
        </Notice>
      ) : null}

      <div className="mb-6 flex items-baseline gap-3">
        <span className="text-3xl font-semibold tabular">{formatNumber(total)}</span>
        <span className="text-sm text-muted">unique contacts{campaign ? " in this campaign" : ""}</span>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {SEGMENTS.map((k) => {
          const m = SEGMENT_META[k];
          const n = counts.get(k) ?? 0;
          return (
            <Link key={k} href={`/segments/${k}${campaign ? `?campaign=${campaign}` : ""}`} className="group">
              <Card className="h-full p-4 transition-colors group-hover:border-line-strong">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted">
                    <span className="flex h-5 w-5 items-center justify-center rounded text-[11px] font-bold text-white" style={{ background: m.color }}>{m.letter}</span>
                    {m.short}
                  </span>
                  <span className="tabular text-xs text-muted">{formatPercent(total ? n / total : 0)}</span>
                </div>
                <div className="mt-3 text-2xl font-semibold tabular">{formatNumber(n)}</div>
                <div className="mt-0.5 text-sm font-medium">{m.label}</div>
                <p className="mt-1.5 text-xs leading-relaxed text-muted">
                  {k === "high_priority" ? `≥${s.highPriorityMinDelivered} successfully delivered messages, no matched registration, not opted out, valid number.` : m.description}
                </p>
                {k === "needs_review" && (openReviews || unmatchedRegs) ? (
                  <p className="mt-2 text-xs font-medium text-accent">
                    {formatNumber(openReviews)} open review items · {formatNumber(unmatchedRegs)} unlinked registrations
                  </p>
                ) : null}
                <div className="mt-3 h-1 rounded bg-bg">
                  <div className="h-1 rounded" style={{ width: `${total ? Math.max((n / total) * 100, 1) : 0}%`, background: m.color }} />
                </div>
              </Card>
            </Link>
          );
        })}
      </div>
    </>
  );
}
