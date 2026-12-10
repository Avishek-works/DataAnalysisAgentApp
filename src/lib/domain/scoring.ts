import { CALL_OUTCOME_LABELS, type CallOutcome, type PriorityTier, type SegmentKey } from "@/lib/shared/constants";
import { formatDate } from "@/lib/shared/format";
import { DAY_MS } from "./dates";
import type { AppSettings } from "./settings";

export interface CallFact {
  outcome: CallOutcome;
  calledAt: Date;
  followUpAt: Date | null;
}

export interface ScoreInput {
  segment: SegmentKey;
  deliveredCount: number;
  lastDeliveredAt: Date | null;
  clicks: number;
  replies: number;
  partialRegistrations: number;
  rejectedRegistrations: number;
  campaignActive: boolean;
  /** Newest first. */
  calls: CallFact[];
  nextFollowUpAt: Date | null;
}

export interface ScoreFactor {
  label: string;
  points: number;
}

export interface ScoreResult {
  tier: PriorityTier;
  score: number;
  factors: ScoreFactor[];
  reason: string;
  nextAction: string;
}

const NOT_ELIGIBLE: Partial<Record<SegmentKey, { reason: string; action: string }>> = {
  converted: { reason: "Already registered.", action: "No calling needed – registered." },
  opted_out: { reason: "Opted out of promotional contact.", action: "Do not contact." },
  delivery_failure: {
    reason: "No message was ever delivered or the number is invalid.",
    action: "Verify the mobile number; do not add to calling lists.",
  },
  needs_review: { reason: "Open data-verification item.", action: "Resolve the verification item first." },
};

function ne(reason: string, nextAction: string): ScoreResult {
  return { tier: "not_eligible", score: 0, factors: [], reason, nextAction };
}

/**
 * Explainable calling priority (0–100). Message count is treated as a
 * follow-up signal, not proof of intent: it contributes at most 40 points and
 * verified engagement or a positive call outcome is needed for the top tier
 * unless messages were delivered very recently.
 */
export function scoreContact(
  input: ScoreInput,
  s: Pick<
    AppSettings,
    "notInterestedCooldownDays" | "maxUnreachableAttempts" | "priorityHighThreshold" | "priorityMediumThreshold"
  >,
  now: Date,
): ScoreResult {
  const gate = NOT_ELIGIBLE[input.segment];
  if (gate) return ne(gate.reason, gate.action);

  const last = input.calls[0];
  if (last) {
    if (last.outcome === "do_not_contact") return ne("Asked not to be contacted on a call.", "Do not contact.");
    if (last.outcome === "number_unavailable")
      return ne(`Number reported unavailable on ${formatDate(last.calledAt)}.`, "Find a verified alternate number before calling.");
    if (last.outcome === "already_registered")
      return ne(
        `Said they are already registered (${formatDate(last.calledAt)}).`,
        "Check the next broker report, then mark as converted after verification.",
      );
    if (last.outcome === "not_interested") {
      const days = (now.getTime() - last.calledAt.getTime()) / DAY_MS;
      if (days < s.notInterestedCooldownDays)
        return ne(
          `Said not interested on ${formatDate(last.calledAt)} (cool-down ${s.notInterestedCooldownDays} days).`,
          `Do not call before ${formatDate(new Date(last.calledAt.getTime() + s.notInterestedCooldownDays * DAY_MS))}.`,
        );
    }
  }
  // consecutive unreachable attempts since the last real conversation
  let unreachable = 0;
  for (const c of input.calls) {
    if (c.outcome === "unable_to_reach") unreachable++;
    else break;
  }
  if (unreachable >= s.maxUnreachableAttempts)
    return ne(
      `${unreachable} consecutive unsuccessful call attempts.`,
      "Pause calling; include in the next WhatsApp campaign instead.",
    );

  const factors: ScoreFactor[] = [];
  const add = (label: string, points: number) => {
    if (points !== 0) factors.push({ label, points });
  };

  const d = input.deliveredCount;
  add(`${d} delivered message${d === 1 ? "" : "s"}`, Math.min(d, 5) * 8);

  if (input.lastDeliveredAt) {
    const age = (now.getTime() - input.lastDeliveredAt.getTime()) / DAY_MS;
    const pts = age <= 3 ? 20 : age <= 7 ? 15 : age <= 14 ? 10 : age <= 30 ? 5 : 0;
    add(`last delivered ${Math.max(0, Math.floor(age))} day${Math.floor(age) === 1 ? "" : "s"} ago`, pts);
  }

  let engagement = 0;
  if (input.partialRegistrations) engagement += 25;
  if (input.clicks) engagement += 15;
  if (input.replies) engagement += 15;
  if (input.rejectedRegistrations) engagement += 10;
  const evidence = [
    input.partialRegistrations ? "started registration" : "",
    input.clicks ? `clicked link${input.clicks > 1 ? ` ×${input.clicks}` : ""}` : "",
    input.replies ? `replied${input.replies > 1 ? ` ×${input.replies}` : ""}` : "",
    input.rejectedRegistrations ? "registration attempt rejected" : "",
  ].filter(Boolean);
  if (evidence.length) add(evidence.join(", "), Math.min(engagement, 35));

  if (input.campaignActive) add("campaign still active", 5);

  if (last) {
    if (last.outcome === "interested") add("said interested on last call", 15);
    if (last.outcome === "requested_callback") add("requested a callback", 15);
    if (last.outcome === "will_register_later") add("said they will register later", 10);
  }
  if (unreachable) add(`${unreachable} unanswered call${unreachable > 1 ? "s" : ""}`, -5 * Math.min(unreachable, 3));

  const due = input.nextFollowUpAt && input.nextFollowUpAt.getTime() <= now.getTime();
  if (due) add("scheduled follow-up is due", 10);

  const score = Math.max(0, Math.min(100, factors.reduce((a, f) => a + f.points, 0)));
  const tier: PriorityTier =
    score >= s.priorityHighThreshold ? "high" : score >= s.priorityMediumThreshold ? "medium" : "low";

  const positives = factors.filter((f) => f.points > 0).sort((a, b) => b.points - a.points);
  const negatives = factors.filter((f) => f.points < 0);
  const reason =
    [positives.map((f) => f.label).join("; "), negatives.map((f) => f.label).join("; ")].filter(Boolean).join(" · ") ||
    "No positive signals yet.";

  let nextAction: string;
  if (due) nextAction = `Call back – follow-up scheduled for ${formatDate(input.nextFollowUpAt)}.`;
  else if (last?.outcome === "requested_callback") nextAction = "Call back as requested.";
  else if (last && (last.outcome === "interested" || last.outcome === "will_register_later"))
    nextAction = `Follow up on "${CALL_OUTCOME_LABELS[last.outcome]}"; resend the referral link and help with sign-up.`;
  else if (input.partialRegistrations) nextAction = "Call to help complete the pending registration / KYC.";
  else if (input.segment === "engaged") nextAction = "Call: engaged with the message but has not registered.";
  else if (unreachable) nextAction = "Retry at a different time of day.";
  else if (tier === "high") nextAction = "Call: introduce the offer and confirm the messages were received.";
  else if (tier === "medium") nextAction = "Call after higher-priority contacts.";
  else nextAction = "Nurture via the next WhatsApp campaign before calling.";

  return { tier, score, factors, reason, nextAction };
}
