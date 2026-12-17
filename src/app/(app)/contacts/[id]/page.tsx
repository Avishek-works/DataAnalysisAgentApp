import Link from "next/link";
import { notFound } from "next/navigation";
import { AssignControl, CallLogForm, FollowUpControl, NoteForm, RevealPhone, StatusActions } from "@/components/contact-actions";
import { Badge, Card, CardHeader, DefList, Notice, PageHeader, PriorityBadge, SegmentBadge, Table, Td, Th } from "@/components/ui";
import { istDayKey } from "@/lib/domain/dates";
import { ATTRIBUTION_LABELS, CALL_OUTCOME_LABELS, can, REVIEW_KINDS, type AttributionType, type CallOutcome, type ReviewKind } from "@/lib/shared/constants";
import { formatDate, formatDateTime, formatNumber, maskPhone } from "@/lib/shared/format";
import { requirePageUser } from "@/lib/server/auth";
import { getDataset } from "@/lib/server/dataset";
import { getContactDetail } from "@/lib/server/queries/contacts";

export const metadata = { title: "Contact" };

type Ev = { at: Date; kind: string; title: string; detail?: string | null; tone: "good" | "accent" | "warn" | "info" | "neutral" | "dark" };

export default async function ContactPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageUser();
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const dataset = await getDataset();
  const d = await getContactDetail(dataset, id);
  if (!d) notFound();
  const c = d.contact;

  // ---- chronological activity timeline (built only from stored records) ----
  const tl: Ev[] = [];
  for (const m of d.messages) {
    const camp = m.campaignName ?? "Unassigned campaign";
    if (m.sentAt) tl.push({ at: m.sentAt, kind: "Message", title: `WhatsApp message sent – ${camp}`, detail: m.template, tone: "neutral" });
    if (m.deliveredAt) tl.push({ at: m.deliveredAt, kind: "Delivered", title: `Delivered – ${camp}`, tone: "good" });
    if (m.readAt) tl.push({ at: m.readAt, kind: "Read", title: `Read – ${camp}`, tone: "info" });
    if (m.status === "failed") tl.push({ at: m.failedAt ?? m.sentAt ?? c.createdAt, kind: "Failed", title: `Delivery failed – ${camp}`, detail: m.failureReason, tone: "accent" });
  }
  for (const e of d.events) {
    if (!e.occurredAt) continue;
    tl.push({ at: e.occurredAt, kind: e.type === "click" ? "Click" : "Reply", title: e.type === "click" ? `Clicked the link – ${e.campaignName ?? ""}` : `Replied – ${e.campaignName ?? ""}`, detail: e.detail, tone: "info" });
  }
  for (const r of d.regs) {
    tl.push({
      at: r.registrationDate ?? r.importedAt,
      kind: "Registration",
      title: `${r.registrationDate ? "Registered" : "Registration reported (date not supplied)"} on ${r.broker ?? "broker"} – ${r.accountStatus ?? "status n/a"}`,
      detail: `${ATTRIBUTION_LABELS[r.attributionType as AttributionType]} attribution${r.attributedCampaign ? ` to ${r.attributedCampaign}` : ""}: ${r.attributionReason ?? ""}`,
      tone: r.statusCategory === "complete" || r.statusCategory === "unknown" ? "good" : "warn",
    });
  }
  for (const call of d.calls) {
    tl.push({ at: call.calledAt, kind: "Call", title: `Call – ${CALL_OUTCOME_LABELS[call.outcome as CallOutcome] ?? call.outcome}${call.userName ? ` (${call.userName})` : ""}`, detail: call.notes, tone: "dark" });
  }
  for (const n of d.notes) tl.push({ at: n.createdAt, kind: "Note", title: `Note${n.userName ? ` by ${n.userName}` : ""}`, detail: n.body, tone: "neutral" });
  if (c.optedOut && c.optedOutAt) tl.push({ at: c.optedOutAt, kind: "Opt-out", title: "Opted out of promotional contact", detail: c.optOutSource, tone: "accent" });
  if (c.verifiedConverted && c.verifiedConvertedAt) tl.push({ at: c.verifiedConvertedAt, kind: "Verified", title: "Marked as converted after verification", tone: "good" });
  tl.sort((a, b) => b.at.getTime() - a.at.getTime());

  // ---- campaign participation ----
  const camps = new Map<string, { name: string; influencer: string | null; broker: string | null; n: number; delivered: number; failed: number; first: Date | null; last: Date | null }>();
  for (const m of d.messages) {
    const k = m.campaignId ?? "none";
    const v = camps.get(k) ?? { name: m.campaignName ?? "Unassigned campaign", influencer: m.influencer, broker: m.broker, n: 0, delivered: 0, failed: 0, first: null, last: null };
    v.n++;
    if (m.status === "delivered" || m.status === "read") v.delivered++;
    if (m.status === "failed") v.failed++;
    if (m.sentAt && (!v.first || m.sentAt < v.first)) v.first = m.sentAt;
    if (m.sentAt && (!v.last || m.sentAt > v.last)) v.last = m.sentAt;
    camps.set(k, v);
  }

  const openReviews = d.reviews.filter((r) => r.status === "open");
  const callBlock =
    c.optedOut ? "This contact has opted out. Record calls only for a separately verified, lawful, non-promotional reason." : c.converted ? "Already registered – no promotional calling needed." : null;

  return (
    <>
      <PageHeader
        title={c.name ?? "(no name)"}
        description={
          <span className="flex flex-wrap items-center gap-3">
            <RevealPhone contactId={c.id} masked={maskPhone(c.phoneKey)} />
            {!c.phoneValid ? <Badge tone="accent">invalid number</Badge> : null}
            <SegmentBadge segment={c.segment} />
            <PriorityBadge tier={c.priorityTier} score={c.priorityScore} />
            {c.optedOut ? <Badge tone="accent">Do not contact</Badge> : null}
          </span>
        }
        actions={<Link href="/contacts" className="text-sm text-muted hover:text-ink">← All contacts</Link>}
      />

      {openReviews.length ? (
        <Notice tone="warn" className="mb-4">
          Open verification item{openReviews.length > 1 ? "s" : ""}: {openReviews.map((r) => REVIEW_KINDS[r.kind as ReviewKind] ?? r.kind).join("; ")}.{" "}
          <Link href="/segments/needs_review" className="font-medium underline">Resolve in the review queue</Link>
        </Notice>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Card>
            <CardHeader title="Why this contact is here" subtitle="Generated from the stored records only" />
            <div className="space-y-3 p-5 text-sm">
              <p className="leading-relaxed">{c.segmentReason ?? "Not yet classified."}</p>
              <div className="rounded-md bg-bg p-3">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted">Calling priority</div>
                <p className="mt-1">{c.priorityReason}</p>
                <p className="mt-1 font-medium">Next: {c.nextAction}</p>
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader title="Summary" />
            <div className="grid gap-6 p-5 md:grid-cols-2">
              <DefList
                items={[
                  ["Total messages", formatNumber(c.messageCount)],
                  ["Successfully delivered", formatNumber(c.deliveredCount)],
                  ["Failed", formatNumber(c.failedCount)],
                  ["Read receipts", formatNumber(c.readCount)],
                  ["Engagement events", formatNumber(c.engagementCount)],
                  ["First / last message", `${formatDate(c.firstMessageAt)} → ${formatDate(c.lastMessageAt)}`],
                ]}
              />
              <DefList
                items={[
                  ["Registration", c.converted ? `Registered ${formatDate(c.registrationDate, "")}` : "No matched registration"],
                  ["Messages before conversion", c.messagesBeforeConversion ?? "—"],
                  ["Matching confidence", c.matchConfidence ?? "—"],
                  ["Opt-out", c.optedOut ? `Yes – ${formatDate(c.optedOutAt)}` : "No"],
                  ["Original number", c.phoneOriginal ? <span className="text-muted">as imported (masked above)</span> : "—"],
                  ["Also seen as", c.altNames?.length ? c.altNames.join(", ") : "—"],
                ]}
              />
            </div>
          </Card>

          {d.regs.length ? (
            <Card>
              <CardHeader title="Broker registrations" />
              <Table>
                <thead>
                  <tr>
                    <Th>Broker</Th>
                    <Th>Registered</Th>
                    <Th>Status</Th>
                    <Th>Match</Th>
                    <Th>Attribution</Th>
                    <Th>Source report</Th>
                  </tr>
                </thead>
                <tbody>
                  {d.regs.map((r) => (
                    <tr key={r.id}>
                      <Td>
                        {r.broker ?? "—"}
                        {r.externalId ? <div className="text-xs text-muted">{r.externalId}</div> : null}
                      </Td>
                      <Td className="whitespace-nowrap">
                        {formatDate(r.registrationDate, "not supplied")}
                        <div className="text-xs text-muted">imported {formatDate(r.importedAt)}</div>
                      </Td>
                      <Td>{r.accountStatus ?? "—"}</Td>
                      <Td className="text-xs">{r.matchMethod ?? "—"} · {r.matchConfidence}</Td>
                      <Td className="max-w-sm text-xs">
                        <Badge tone={r.attributionType === "confirmed" ? "good" : r.attributionType === "probable" ? "info" : r.attributionType === "ambiguous" ? "warn" : "neutral"}>
                          {ATTRIBUTION_LABELS[r.attributionType as AttributionType]}
                        </Badge>
                        <div className="mt-1 text-muted">{r.attributionReason}</div>
                      </Td>
                      <Td className="text-xs text-muted">{r.sourceImport ?? "—"}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          ) : null}

          <Card>
            <CardHeader title="Campaign participation" />
            <Table>
              <thead>
                <tr>
                  <Th>Campaign</Th>
                  <Th>Influencer · Broker</Th>
                  <Th align="right">Messages</Th>
                  <Th align="right">Delivered</Th>
                  <Th align="right">Failed</Th>
                  <Th>Period</Th>
                </tr>
              </thead>
              <tbody>
                {[...camps.entries()].map(([k, v]) => (
                  <tr key={k}>
                    <Td>{k !== "none" ? <Link href={`/campaigns/${k}`} className="font-medium hover:underline">{v.name}</Link> : v.name}</Td>
                    <Td className="text-muted">{[v.influencer, v.broker].filter(Boolean).join(" · ") || "—"}</Td>
                    <Td align="right">{v.n}</Td>
                    <Td align="right">{v.delivered}</Td>
                    <Td align="right">{v.failed}</Td>
                    <Td className="whitespace-nowrap text-xs text-muted">{formatDate(v.first)} → {formatDate(v.last)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>

          <Card>
            <CardHeader title="Activity timeline" subtitle={`${tl.length} events, newest first`} />
            <ol className="relative space-y-0 px-5 py-4">
              {tl.slice(0, 150).map((e, i) => (
                <li key={i} className="grid grid-cols-[120px_minmax(0,1fr)] gap-4 border-l border-line py-2 pl-4">
                  <span className="tabular text-xs text-muted">{formatDateTime(e.at)}</span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <Badge tone={e.tone}>{e.kind}</Badge>
                      <span>{e.title}</span>
                    </div>
                    {e.detail ? <p className="mt-0.5 text-xs text-muted">{e.detail}</p> : null}
                  </div>
                </li>
              ))}
              {!tl.length ? <li className="text-sm text-muted">No recorded activity.</li> : null}
            </ol>
          </Card>

          <Card>
            <CardHeader title="WhatsApp messages" subtitle="Delivery history as reported by the WhatsApp provider" />
            <Table>
              <thead>
                <tr>
                  <Th>Sent</Th>
                  <Th>Campaign</Th>
                  <Th>Status</Th>
                  <Th>Delivered / read</Th>
                  <Th>Failure reason</Th>
                  <Th>Source</Th>
                </tr>
              </thead>
              <tbody>
                {d.messages.map((m) => (
                  <tr key={m.id}>
                    <Td className="whitespace-nowrap text-xs">{formatDateTime(m.sentAt)}</Td>
                    <Td className="text-xs">
                      {m.campaignName ?? "—"}
                      {m.template ? <div className="max-w-xs truncate text-muted" title={m.template}>{m.template}</div> : null}
                    </Td>
                    <Td>
                      <Badge tone={m.status === "failed" ? "accent" : m.status === "delivered" || m.status === "read" ? "good" : "neutral"}>{m.status}</Badge>
                    </Td>
                    <Td className="whitespace-nowrap text-xs text-muted">
                      {formatDateTime(m.deliveredAt, "")}
                      {m.readAt ? <div>read {formatDateTime(m.readAt)}</div> : null}
                    </Td>
                    <Td className="max-w-xs text-xs text-muted">{m.failureReason ?? ""}</Td>
                    <Td className="text-xs text-muted">{m.sourceImport ?? "—"}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </div>

        <aside className="space-y-4">
          <Card id="log-call">
            <CardHeader title="Record a call" subtitle="Calls are made by your team – this only records the outcome" />
            <div className="p-5">
              <CallLogForm contactId={c.id} disabledReason={callBlock} />
            </div>
          </Card>
          <Card>
            <CardHeader title="Workflow" />
            <div className="space-y-4 p-5">
              <div>
                <div className="mb-1 text-xs font-medium text-muted">Assigned to</div>
                <AssignControl
                  contactId={c.id}
                  users={d.users.map((u) => ({ id: u.id, name: u.name, active: u.active }))}
                  current={c.assignedTo}
                  canAssignOthers={can(user.role, "contact:assign")}
                  selfId={user.id}
                />
              </div>
              <div>
                <div className="mb-1 text-xs font-medium text-muted">Next follow-up</div>
                <FollowUpControl contactId={c.id} current={c.nextFollowUpAt ? istDayKey(c.nextFollowUpAt) : null} />
              </div>
              <StatusActions
                contactId={c.id}
                optedOut={c.optedOut}
                verified={c.verifiedConverted}
                converted={c.converted}
                canVerify={can(user.role, "contact:verify")}
                canErase={can(user.role, "data:delete")}
              />
            </div>
          </Card>
          <Card>
            <CardHeader title="Call history" />
            <ul className="divide-y divide-line">
              {d.calls.map((call) => (
                <li key={call.id} className="px-5 py-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{CALL_OUTCOME_LABELS[call.outcome as CallOutcome] ?? call.outcome}</span>
                    <span className="text-xs text-muted">{formatDateTime(call.calledAt)}</span>
                  </div>
                  {call.notes ? <p className="mt-1 text-xs text-muted">{call.notes}</p> : null}
                  <div className="mt-0.5 text-xs text-subtle">
                    {call.userName ?? "Unknown user"}
                    {call.followUpAt ? ` · follow-up ${formatDate(call.followUpAt)}` : ""}
                  </div>
                </li>
              ))}
              {!d.calls.length ? <li className="px-5 py-4 text-sm text-muted">No calls recorded.</li> : null}
            </ul>
          </Card>
          <Card>
            <CardHeader title="Internal notes" />
            <div className="space-y-3 p-5">
              <NoteForm contactId={c.id} />
              <ul className="space-y-2">
                {d.notes.map((n) => (
                  <li key={n.id} className="rounded-md bg-bg p-2.5 text-sm">
                    <p className="whitespace-pre-wrap">{n.body}</p>
                    <div className="mt-1 text-xs text-muted">{n.userName ?? "Unknown"} · {formatDateTime(n.createdAt)}</div>
                  </li>
                ))}
              </ul>
            </div>
          </Card>
        </aside>
      </div>
    </>
  );
}
