import { ATTRIBUTION_LABELS, type AttributionType, type RegStatusCategory, type SegmentKey } from "@/lib/shared/constants";
import { formatDate, listJoin, plural } from "@/lib/shared/format";
import type { ContactFacts } from "./segmentation";

export interface ExplainContext {
  segment: SegmentKey;
  facts: ContactFacts;
  highPriorityMinDelivered: number;
  campaignNames: string[];
  firstDeliveredAt: Date | null;
  lastDeliveredAt: Date | null;
  pendingCount: number;
  registration: {
    date: Date | null;
    broker: string | null;
    statusCategory: RegStatusCategory;
    accountStatus: string | null;
    attributionType: AttributionType;
    campaignName: string | null;
    messagesBefore: number | null;
  } | null;
  verifiedConvertedAt: Date | null;
  latestBrokerImportAt: Date | null;
  reviewTitle: string | null;
  optOutSource: string | null;
  optedOutAt: Date | null;
  phoneOriginal: string | null;
  failureReasons: string[];
}

function brokerReportClause(at: Date | null): string {
  return at
    ? `has no matched registration in the latest broker report (imported ${formatDate(at)})`
    : "cannot be checked for registration yet – no broker registration report has been imported";
}

/** Plain-language explanation of a contact's segment, built only from stored records. */
export function explainSegment(c: ExplainContext): string {
  const f = c.facts;
  const campaigns = c.campaignNames.length ? listJoin(c.campaignNames) : "an unnamed campaign";
  const span =
    c.firstDeliveredAt && c.lastDeliveredAt
      ? c.firstDeliveredAt.getTime() === c.lastDeliveredAt.getTime()
        ? ` on ${formatDate(c.firstDeliveredAt)}`
        : ` between ${formatDate(c.firstDeliveredAt)} and ${formatDate(c.lastDeliveredAt)}`
      : "";

  switch (c.segment) {
    case "converted": {
      const r = c.registration;
      if (!r) {
        return `Converted: marked as registered by the team on ${formatDate(c.verifiedConvertedAt)} after verification; no matching row has appeared in the imported broker reports yet.`;
      }
      const status = r.accountStatus ? ` (status: ${r.accountStatus})` : "";
      const attr =
        r.attributionType === "confirmed" || r.attributionType === "probable"
          ? ` ${ATTRIBUTION_LABELS[r.attributionType]} attribution to ${r.campaignName}.`
          : r.attributionType === "ambiguous"
            ? " Attribution is ambiguous between several campaigns."
            : " The registration could not be attributed to a campaign.";
      const before =
        r.messagesBefore !== null ? ` Received ${plural(r.messagesBefore, "delivered message")} before registering.` : "";
      return `Converted: matched by verified mobile number to a ${r.broker ?? "broker"} registration dated ${formatDate(r.date, "(date not supplied)")}${status}.${attr}${before}`;
    }
    case "opted_out":
      return `Opted out: ${c.optOutSource ?? "recorded opt-out"}${c.optedOutAt ? ` on ${formatDate(c.optedOutAt)}` : ""}. Excluded from all calling and promotional follow-up.`;
    case "needs_review":
      return `Needs verification: ${c.reviewTitle ?? "an open data-quality item"}. A follow-up segment will be assigned once the item is resolved.`;
    case "delivery_failure":
      if (!f.phoneValid)
        return `Delivery failure: the mobile number "${c.phoneOriginal ?? "?"}" is not a usable number, so it is kept out of calling lists.`;
      return `Delivery failure: all ${plural(f.failedCount, "message attempt")} failed${c.failureReasons.length ? ` (${listJoin(c.failureReasons, 2)})` : ""}; nothing was successfully delivered.`;
    case "engaged": {
      const ev = [
        f.clicks ? `clicked the link ${f.clicks === 1 ? "once" : `${f.clicks} times`}` : "",
        f.replies ? `replied ${f.replies === 1 ? "once" : `${f.replies} times`}` : "",
        f.partialRegistrations ? "started a registration that is not complete" : "",
        f.rejectedRegistrations ? "had a registration attempt rejected" : "",
      ].filter(Boolean);
      const evidence = ev.length ? listJoin(ev) : "has read receipts recorded";
      return `Engaged but not converted: ${evidence} after ${plural(f.deliveredCount, "delivered message")} under ${campaigns}, but has no completed registration.`;
    }
    case "high_priority":
      return `High-priority follow-up: received ${plural(f.deliveredCount, "successfully delivered message")} under ${campaigns}${span} but ${brokerReportClause(c.latestBrokerImportAt)}.`;
    case "potential":
    default: {
      if (f.deliveredCount === 0) {
        return c.pendingCount
          ? `Potential lead: ${plural(c.pendingCount, "message")} sent under ${campaigns} but delivery is not confirmed yet; no matched registration.`
          : `Potential lead: no successfully delivered messages yet; no matched registration.`;
      }
      return `Potential lead: ${plural(f.deliveredCount, "successfully delivered message")} under ${campaigns}${span} (high-priority threshold is ${c.highPriorityMinDelivered}) and ${brokerReportClause(c.latestBrokerImportAt)}.`;
    }
  }
}
