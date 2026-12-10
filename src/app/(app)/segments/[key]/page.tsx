import Link from "next/link";
import { notFound } from "next/navigation";
import { ContactTable, type ContactTableVariant } from "@/components/contact-table";
import { ReviewActions } from "@/components/review-actions";
import { SearchBox, SelectFilter } from "@/components/controls";
import { hrefWith, Pagination } from "@/components/table-nav";
import { Badge, Card, CardHeader, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { can, isSegment, REVIEW_KINDS, SEGMENT_META, type ReviewKind, type SegmentKey } from "@/lib/shared/constants";
import { formatDate, formatNumber, maskPhone } from "@/lib/shared/format";
import { requirePageUser } from "@/lib/server/auth";
import { getFilterOptions, sp, type SearchParams } from "@/lib/server/analytics/filters";
import { getDataset } from "@/lib/server/dataset";
import { conversionDetails, listContacts, listReviewItems } from "@/lib/server/queries/contacts";
import { getSettings } from "@/lib/server/settings";

export const metadata = { title: "Segment" };

const VARIANT: Record<SegmentKey, ContactTableVariant> = {
  converted: "converted",
  high_priority: "followup",
  potential: "followup",
  engaged: "followup",
  delivery_failure: "failure",
  needs_review: "default",
  opted_out: "opted_out",
};

export default async function SegmentPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<SearchParams> }) {
  const user = await requirePageUser();
  const { key } = await params;
  if (!isSegment(key)) notFound();
  const segment = key as SegmentKey;
  const dataset = await getDataset();
  const sparams = await searchParams;
  const m = SEGMENT_META[segment];
  const s = await getSettings();
  const page = Math.max(1, Number(sp(sparams, "page") ?? 1) || 1);
  const view = segment === "needs_review" ? sp(sparams, "view") ?? "queue" : "contacts";
  const path = `/segments/${segment}`;

  const opts = await getFilterOptions(dataset);
  const exportQ = new URLSearchParams({ kind: "contacts", segment });
  const campaign = sp(sparams, "campaign");
  const q = sp(sparams, "q");
  if (campaign) exportQ.set("campaign", campaign);
  if (q) exportQ.set("q", q);

  const header = (
    <PageHeader
      title={`${m.letter}. ${m.label}`}
      description={segment === "high_priority" ? `Contacts with at least ${s.highPriorityMinDelivered} successfully delivered messages, no matched registration, not opted out and a valid number. Message count is a follow-up signal, not proof of intent.` : m.description}
      actions={
        <>
          <LinkButton href="/segments" size="sm" variant="ghost">All segments</LinkButton>
          {can(user.role, "export:data") && view === "contacts" ? (
            <>
              <LinkButton href={`/api/export?${exportQ}&format=xlsx`} size="sm">Export Excel</LinkButton>
              <LinkButton href={`/api/export?${exportQ}&format=csv`} size="sm">CSV</LinkButton>
            </>
          ) : null}
          {["high_priority", "potential", "engaged"].includes(segment) ? <LinkButton href="/calling" size="sm" variant="primary">Open calling queue</LinkButton> : null}
        </>
      }
    />
  );

  if (segment === "needs_review" && view !== "contacts") {
    const status = view === "resolved" ? "closed" : "open";
    const data = await listReviewItems(dataset, status, page, 25);
    const canResolve = can(user.role, "review:resolve");
    return (
      <>
        {header}
        <Tabs path={path} params={sparams} view={view} />
        <Card>
          <CardHeader title={status === "open" ? "Open verification items" : "Resolved items"} subtitle="Registrations that could not be confidently linked, missing numbers and conflicting records. Nothing is merged automatically on name alone." />
          <Table>
            <thead>
              <tr>
                <Th>Issue</Th>
                <Th>Broker record</Th>
                <Th>Possible WhatsApp contacts</Th>
                <Th>{status === "open" ? "Resolve" : "Resolution"}</Th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => {
                const cands = [...(r.candidateContactIds ?? []), ...(r.contactId && !(r.candidateContactIds ?? []).includes(r.contactId) ? [r.contactId] : [])]
                  .map((id) => data.contacts.get(id))
                  .filter(Boolean) as { id: string; name: string | null; phoneKey: string; deliveredCount: number; segment: string }[];
                return (
                  <tr key={r.id} className="align-top">
                    <Td className="max-w-sm">
                      <div className="mb-1 flex flex-wrap gap-1">
                        <Badge tone={r.blocking ? "accent" : "warn"}>{REVIEW_KINDS[r.kind as ReviewKind] ?? r.kind}</Badge>
                      </div>
                      <div className="text-sm">{r.title}</div>
                      <div className="mt-0.5 text-xs text-muted">Raised {formatDate(r.createdAt)}</div>
                    </Td>
                    <Td className="text-xs">
                      {r.registrationId ? (
                        <>
                          <div className="font-medium text-ink">{r.regName ?? "(no name)"}</div>
                          <div className="tabular text-muted">{r.regPhoneKey ? maskPhone(r.regPhoneKey) : r.regPhoneOriginal ? "invalid number" : "no number"}</div>
                          <div className="text-muted">{[r.regBroker, r.regExternalId].filter(Boolean).join(" · ")}</div>
                          <div className="text-muted">{formatDate(r.regDate, "no date")} · {r.regStatus ?? "status n/a"}</div>
                        </>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </Td>
                    <Td className="text-xs">
                      {cands.length ? (
                        <ul className="space-y-1">
                          {cands.map((c) => (
                            <li key={c.id}>
                              <Link href={`/contacts/${c.id}`} className="font-medium hover:underline">{c.name ?? "(no name)"}</Link>
                              <span className="tabular ml-1.5 text-muted">{maskPhone(c.phoneKey)} · {c.deliveredCount} delivered</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <span className="text-muted">None found</span>
                      )}
                    </Td>
                    <Td>
                      {status === "open" ? (
                        canResolve ? (
                          <ReviewActions
                            itemId={r.id}
                            kind={r.kind}
                            status={r.status}
                            hasRegistration={Boolean(r.registrationId)}
                            candidates={cands.map((c) => ({ id: c.id, label: `${c.name ?? "(no name)"} · ${maskPhone(c.phoneKey)}` }))}
                          />
                        ) : (
                          <span className="text-xs text-muted">Analyst or administrator required</span>
                        )
                      ) : (
                        <div className="space-y-1 text-xs">
                          <div>{r.resolution}</div>
                          <div className="text-muted">{formatDate(r.resolvedAt)}</div>
                          {canResolve && r.status !== "open" && !String(r.resolution ?? "").startsWith("Cleared automatically") ? (
                            <ReviewActions itemId={r.id} kind={r.kind} status={r.status} hasRegistration={Boolean(r.registrationId)} candidates={[]} />
                          ) : null}
                        </div>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          {!data.rows.length ? <p className="px-4 py-10 text-center text-sm text-muted">{status === "open" ? "Nothing needs verification right now." : "No resolved items yet."}</p> : null}
          <Pagination path={path} params={sparams} page={data.page} pageSize={data.pageSize} total={data.total} />
        </Card>
      </>
    );
  }

  const list = await listContacts(dataset, {
    segment,
    q,
    campaignId: campaign ?? null,
    sort: sp(sparams, "sort") ?? (VARIANT[segment] === "followup" ? "score" : segment === "converted" ? "registered" : segment === "opted_out" ? "optout" : "activity"),
    dir: sp(sparams, "dir") === "asc" ? "asc" : "desc",
    page,
    pageSize: 25,
  });
  const conversion = segment === "converted" ? await conversionDetails(list.rows.map((r) => r.id)) : undefined;

  return (
    <>
      {header}
      {segment === "needs_review" ? <Tabs path={path} params={sparams} view="contacts" /> : null}
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <SearchBox />
          <SelectFilter param="campaign" label="Campaign" allLabel="All campaigns" options={opts.campaigns.map((c) => ({ value: c.id, label: c.name }))} className="max-w-60" />
          <span className="ml-auto text-xs text-muted">{formatNumber(list.total)} contacts</span>
        </div>
        <ContactTable rows={list.rows} total={list.total} page={list.page} pageSize={list.pageSize} path={path} params={sparams} variant={VARIANT[segment]} conversion={conversion} />
      </Card>
    </>
  );
}

function Tabs({ path, params, view }: { path: string; params: SearchParams; view: string }) {
  const tabs = [
    { v: "queue", label: "Open items" },
    { v: "resolved", label: "Resolved" },
    { v: "contacts", label: "Flagged contacts" },
  ];
  return (
    <div className="mb-4 flex gap-1 border-b border-line">
      {tabs.map((t) => (
        <Link
          key={t.v}
          href={hrefWith(path, params, { view: t.v === "queue" ? null : t.v, page: null })}
          className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${view === t.v ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}
        >
          {t.label}
        </Link>
      ))}
    </div>
  );
}
