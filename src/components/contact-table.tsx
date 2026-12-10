import Link from "next/link";
import { CALL_OUTCOME_LABELS, type CallOutcome } from "@/lib/shared/constants";
import { formatDate, formatNumber, maskPhone } from "@/lib/shared/format";
import type { ContactListRow } from "@/lib/server/queries/contacts";
import { Pagination, SortTh } from "./table-nav";
import { Badge, PriorityBadge, SegmentBadge, Table, Td, Th } from "./ui";

type Params = Record<string, string | string[] | undefined>;
export type ContactTableVariant = "default" | "converted" | "failure" | "opted_out" | "followup";

export function ContactTable({
  rows,
  total,
  page,
  pageSize,
  path,
  params,
  variant = "default",
  conversion,
}: {
  rows: ContactListRow[];
  total: number;
  page: number;
  pageSize: number;
  path: string;
  params: Params;
  variant?: ContactTableVariant;
  conversion?: Map<string, { broker: string | null; attributionType: string; campaignName: string | null; influencer: string | null; accountStatus: string | null }>;
}) {
  const sortDefault = variant === "followup" ? "score" : variant === "converted" ? "registered" : "activity";
  const S = (label: string, col: string, align: "left" | "right" = "left") => <SortTh label={label} col={col} path={path} params={params} defaultSort={sortDefault} align={align} />;
  return (
    <>
      <Table>
        <thead>
          <tr>
            {S("Contact", "name")}
            <Th>Mobile</Th>
            {variant === "default" ? <Th>Segment</Th> : null}
            {variant === "converted" ? (
              <>
                {S("Registered", "registered")}
                <Th>Attributed campaign</Th>
                <Th>Influencer · Broker</Th>
                <Th>Attribution</Th>
                <Th align="right">Msgs before</Th>
              </>
            ) : null}
            {variant === "failure" ? (
              <>
                {S("Messages", "messages", "right")}
                <Th align="right">Failed</Th>
                <Th>Reason</Th>
              </>
            ) : null}
            {variant === "opted_out" ? (
              <>
                {S("Opted out", "optout")}
                <Th>Source</Th>
              </>
            ) : null}
            {variant === "followup" || variant === "default" ? (
              <>
                {S("Delivered", "delivered", "right")}
                {S("Last message", "last")}
                <Th>Campaign</Th>
                {S("Priority", "score")}
                <Th>Why / next action</Th>
              </>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const conv = conversion?.get(r.id);
            return (
              <tr key={r.id} className="hover:bg-[#fafafa]">
                <Td>
                  <Link href={`/contacts/${r.id}`} className="font-medium hover:underline">{r.name ?? "(no name)"}</Link>
                  {r.assigneeName ? <div className="text-xs text-muted">Assigned: {r.assigneeName}</div> : null}
                </Td>
                <Td className="tabular whitespace-nowrap text-muted">{maskPhone(r.phoneKey)}</Td>
                {variant === "default" ? (
                  <Td><SegmentBadge segment={r.segment} /></Td>
                ) : null}
                {variant === "converted" ? (
                  <>
                    <Td className="whitespace-nowrap">{formatDate(r.registrationDate)}</Td>
                    <Td>{conv?.campaignName ?? <span className="text-muted">—</span>}</Td>
                    <Td className="text-muted">
                      {conv?.influencer ?? "—"}
                      <div className="text-xs">{conv?.broker ?? "—"}</div>
                    </Td>
                    <Td>
                      {conv ? <Badge tone={conv.attributionType === "confirmed" ? "good" : conv.attributionType === "probable" ? "info" : conv.attributionType === "ambiguous" ? "warn" : "neutral"}>{conv.attributionType}</Badge> : <Badge>verified manually</Badge>}
                    </Td>
                    <Td align="right">{r.messagesBeforeConversion ?? "—"}</Td>
                  </>
                ) : null}
                {variant === "failure" ? (
                  <>
                    <Td align="right">{formatNumber(r.messageCount)}</Td>
                    <Td align="right">{formatNumber(r.failedCount)}</Td>
                    <Td className="max-w-md text-xs text-muted">{r.phoneValid ? r.segmentReason : "Invalid mobile number"}</Td>
                  </>
                ) : null}
                {variant === "opted_out" ? (
                  <>
                    <Td className="whitespace-nowrap">{formatDate(r.optedOutAt)}</Td>
                    <Td className="max-w-md text-xs text-muted">{r.optOutSource}</Td>
                  </>
                ) : null}
                {variant === "followup" || variant === "default" ? (
                  <>
                    <Td align="right">{formatNumber(r.deliveredCount)}</Td>
                    <Td className="whitespace-nowrap text-muted">{formatDate(r.lastMessageAt)}</Td>
                    <Td className="max-w-48 text-muted">{r.campaignName ?? "—"}</Td>
                    <Td><PriorityBadge tier={r.priorityTier} score={r.priorityScore} /></Td>
                    <Td className="max-w-md text-xs">
                      <div className="text-ink">{r.priorityReason}</div>
                      <div className="text-muted">{r.nextAction}</div>
                      {r.lastCallOutcome ? <div className="mt-0.5 text-muted">Last call: {CALL_OUTCOME_LABELS[r.lastCallOutcome as CallOutcome]} · {formatDate(r.lastCallAt)}</div> : null}
                    </Td>
                  </>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </Table>
      {!rows.length ? <p className="px-4 py-10 text-center text-sm text-muted">No contacts match these filters.</p> : null}
      <Pagination path={path} params={params} page={page} pageSize={pageSize} total={total} />
    </>
  );
}
