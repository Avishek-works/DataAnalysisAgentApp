import type { SegmentKey } from "@/lib/shared/constants";
import type { AppSettings } from "./settings";

export interface ContactFacts {
  optedOut: boolean;
  phoneValid: boolean;
  /** Matched to a completed (or status-unknown) registration, or verified by the team. */
  converted: boolean;
  /** An open data-quality item that makes the contact's status uncertain. */
  blockingReview: boolean;
  messageCount: number;
  deliveredCount: number;
  failedCount: number;
  readCount: number;
  clicks: number;
  replies: number;
  partialRegistrations: number;
  rejectedRegistrations: number;
}

export function engagementCount(f: ContactFacts, s: Pick<AppSettings, "countReadAsEngagement">): number {
  return (
    f.clicks + f.replies + f.partialRegistrations + f.rejectedRegistrations + (s.countReadAsEngagement ? f.readCount : 0)
  );
}

/**
 * Assign exactly one master segment per contact. Precedence:
 *   A converted → G opted out → F needs verification → E delivery failure →
 *   D engaged → B high priority → C potential.
 * A converted contact therefore never appears in a follow-up segment, and an
 * opted-out contact never appears in any list that recommends contact.
 */
export function classifyContact(
  f: ContactFacts,
  s: Pick<AppSettings, "highPriorityMinDelivered" | "failureMinFailed" | "countReadAsEngagement">,
): SegmentKey {
  if (f.converted) return "converted";
  if (f.optedOut) return "opted_out";
  if (f.blockingReview) return "needs_review";
  if (!f.phoneValid) return "delivery_failure";
  if (f.deliveredCount === 0 && f.failedCount >= s.failureMinFailed && f.failedCount === f.messageCount)
    return "delivery_failure";
  if (engagementCount(f, s) > 0) return "engaged";
  if (f.deliveredCount >= s.highPriorityMinDelivered) return "high_priority";
  return "potential";
}
