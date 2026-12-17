import { CallingTable, type CallingRow } from "@/components/calling-table";
import { SearchBox, SelectFilter } from "@/components/controls";
import { hrefWith, Pagination } from "@/components/table-nav";
import { Card, LinkButton, Notice, PageHeader, Stat } from "@/components/ui";
import { can, type PriorityTier } from "@/lib/shared/constants";
import { formatNumber, maskPhone } from "@/lib/shared/format";
import { requirePageUser } from "@/lib/server/auth";
import { getFilterOptions, sp, type SearchParams } from "@/lib/server/analytics/filters";
import { getDataset } from "@/lib/server/dataset";
import { listContacts, listUsers, tierCounts } from "@/lib/server/queries/contacts";
import { getSettings } from "@/lib/server/settings";

export const metadata = { title: "Calling intelligence" };

export default async function CallingPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requirePageUser();
  const dataset = await getDataset();
  const params = await searchParams;
  const s = await getSettings();
  const tierParam = sp(params, "tier");
  const tier = (["high", "medium", "low", "not_eligible"].includes(tierParam ?? "") ? tierParam : "eligible") as PriorityTier | "eligible";
  const page = Math.max(1, Number(sp(params, "page") ?? 1) || 1);
  const assigned = sp(params, "assigned") ?? null;
  const due = sp(params, "due") === "1";
  const [counts, opts, users, list] = await Promise.all([
    tierCounts(dataset),
    getFilterOptions(dataset),
    listUsers(),
    listContacts(dataset, {
      tier,
      q: sp(params, "q"),
      campaignId: sp(params, "campaign") ?? null,
      assigned,
      due,
      userId: user.id,
      sort: "score",
      dir: "desc",
      page,
      pageSize: 50,
    }),
  ]);
  const nowMs = new Date().getTime();
  const rows: CallingRow[] = list.rows.map((r) => ({
    id: r.id,
    name: r.name,
    maskedPhone: maskPhone(r.phoneKey),
    tier: r.priorityTier,
    score: r.priorityScore,
    reason: r.priorityReason,
    nextAction: r.nextAction,
    delivered: r.deliveredCount,
    lastMessageAt: r.lastMessageAt?.toISOString() ?? null,
    campaign: r.campaignName,
    registered: r.converted,
    lastCallOutcome: r.lastCallOutcome,
    lastCallAt: r.lastCallAt?.toISOString() ?? null,
    nextFollowUpAt: r.nextFollowUpAt?.toISOString() ?? null,
    followUpDue: Boolean(r.nextFollowUpAt && r.nextFollowUpAt.getTime() <= nowMs),
    assignee: r.assigneeName,
  }));
  const exportQ = new URLSearchParams({ kind: "calling" });
  for (const k of ["tier", "campaign", "assigned", "q", "due"]) {
    const v = sp(params, k);
    if (v) exportQ.set(k, v);
  }
  const active = users.filter((u) => u.active);

  return (
    <>
      <PageHeader
        title="Calling intelligence"
        description="Who to call first, and why. Scores combine delivered messages, recency, verified engagement and previous call outcomes. Message count is a follow-up signal, not proof of interest."
        actions={
          can(user.role, "export:calling") ? (
            <>
              <LinkButton href={`/api/export?${exportQ}&format=xlsx`} size="sm">Export calling list</LinkButton>
              <LinkButton href={`/api/export?${exportQ}&format=csv`} size="sm">CSV</LinkButton>
            </>
          ) : null
        }
      />
      <Notice className="mb-5">
        This tool never places calls or sends messages. Opted-out, registered, unverified and undeliverable contacts are excluded automatically. Record every call outcome so priorities stay accurate.
      </Notice>
      <section className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <a href={hrefWith("/calling", params, { tier: "high", page: null })}><Stat label="High priority" value={formatNumber(counts.high)} hint={`score ≥ ${s.priorityHighThreshold}`} emphasis /></a>
        <a href={hrefWith("/calling", params, { tier: "medium", page: null })}><Stat label="Medium priority" value={formatNumber(counts.medium)} hint={`score ${s.priorityMediumThreshold}–${s.priorityHighThreshold - 1}`} /></a>
        <a href={hrefWith("/calling", params, { tier: "low", page: null })}><Stat label="Low priority" value={formatNumber(counts.low)} hint="nurture first" /></a>
        <a href={hrefWith("/calling", params, { tier: "not_eligible", page: null })}><Stat label="Not eligible" value={formatNumber(counts.not_eligible)} hint="excluded from calling" /></a>
        <a href={hrefWith("/calling", params, { due: "1", tier: null, page: null })}><Stat label="Follow-ups due" value={formatNumber(counts.due)} /></a>
        <a href={hrefWith("/calling", params, { assigned: "unassigned", page: null })}><Stat label="Unassigned (eligible)" value={formatNumber(counts.unassigned)} /></a>
      </section>
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <SearchBox />
          <SelectFilter
            param="tier"
            label="Priority"
            allLabel="All eligible"
            options={[
              { value: "high", label: "High" },
              { value: "medium", label: "Medium" },
              { value: "low", label: "Low" },
              { value: "not_eligible", label: "Not eligible" },
            ]}
          />
          <SelectFilter
            param="assigned"
            label="Assigned"
            allLabel="Anyone"
            options={[{ value: "me", label: "Assigned to me" }, { value: "unassigned", label: "Unassigned" }, ...active.map((u) => ({ value: u.id, label: u.name }))]}
          />
          <SelectFilter param="campaign" label="Campaign" allLabel="All campaigns" options={opts.campaigns.map((c) => ({ value: c.id, label: c.name }))} className="max-w-[min(14rem,100%)]" />
          <SelectFilter param="due" label="Follow-ups" allLabel="All" options={[{ value: "1", label: "Follow-up due" }]} />
          <span className="ml-auto text-xs text-muted">{formatNumber(list.total)} contacts</span>
        </div>
        <CallingTable rows={rows} users={active.map((u) => ({ id: u.id, name: u.name }))} canAssign={can(user.role, "contact:assign")} />
        <Pagination path="/calling" params={params} page={list.page} pageSize={list.pageSize} total={list.total} />
      </Card>
    </>
  );
}
