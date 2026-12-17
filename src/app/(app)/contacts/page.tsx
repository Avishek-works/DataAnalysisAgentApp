import { ContactTable } from "@/components/contact-table";
import { SearchBox, SelectFilter } from "@/components/controls";
import { Card, LinkButton, PageHeader } from "@/components/ui";
import { can, isSegment, SEGMENT_META, SEGMENTS, type PriorityTier } from "@/lib/shared/constants";
import { formatNumber } from "@/lib/shared/format";
import { requirePageUser } from "@/lib/server/auth";
import { getFilterOptions, sp, type SearchParams } from "@/lib/server/analytics/filters";
import { getDataset } from "@/lib/server/dataset";
import { listContacts } from "@/lib/server/queries/contacts";

export const metadata = { title: "Contacts" };

export default async function ContactsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requirePageUser();
  const dataset = await getDataset();
  const params = await searchParams;
  const seg = sp(params, "segment");
  const tier = sp(params, "tier");
  const page = Math.max(1, Number(sp(params, "page") ?? 1) || 1);
  const [opts, list] = await Promise.all([
    getFilterOptions(dataset),
    listContacts(dataset, {
      q: sp(params, "q"),
      segment: isSegment(seg) ? seg : null,
      campaignId: sp(params, "campaign") ?? null,
      tier: ["high", "medium", "low", "not_eligible"].includes(tier ?? "") ? (tier as PriorityTier) : null,
      sort: sp(params, "sort") ?? "activity",
      dir: sp(params, "dir") === "asc" ? "asc" : "desc",
      page,
      pageSize: 25,
    }),
  ]);
  const exportQ = new URLSearchParams({ kind: "contacts" });
  for (const k of ["segment", "campaign", "q", "tier"]) {
    const v = sp(params, k);
    if (v) exportQ.set(k, v);
  }
  return (
    <>
      <PageHeader
        title="Contacts"
        description="The unified, de-duplicated contact database. Numbers are masked in lists; open a contact to see its full history."
        actions={can(user.role, "export:data") ? <LinkButton href={`/api/export?${exportQ}&format=xlsx`} size="sm">Export Excel</LinkButton> : null}
      />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <SearchBox />
          <SelectFilter param="segment" label="Segment" allLabel="All segments" options={SEGMENTS.map((k) => ({ value: k, label: `${SEGMENT_META[k].letter}. ${SEGMENT_META[k].label}` }))} />
          <SelectFilter param="tier" label="Priority" allLabel="Any priority" options={[{ value: "high", label: "High" }, { value: "medium", label: "Medium" }, { value: "low", label: "Low" }, { value: "not_eligible", label: "Not eligible" }]} />
          <SelectFilter param="campaign" label="Campaign" allLabel="All campaigns" options={opts.campaigns.map((c) => ({ value: c.id, label: c.name }))} className="max-w-[min(14rem,100%)]" />
          <span className="ml-auto text-xs text-muted">{formatNumber(list.total)} contacts</span>
        </div>
        <ContactTable rows={list.rows} total={list.total} page={list.page} pageSize={list.pageSize} path="/contacts" params={params} variant="default" />
      </Card>
    </>
  );
}
