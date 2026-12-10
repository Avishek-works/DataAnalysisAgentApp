import type { AttributionType } from "@/lib/shared/constants";
import { formatDate } from "@/lib/shared/format";
import { DAY_MS, istDayStart } from "./dates";
import { normalizeCode, referralCodeFromLink } from "./values";

export interface AttributionCampaign {
  id: string;
  code: string;
  name: string;
  referralCode: string | null;
  referralLink: string | null;
  broker: string | null;
}

export interface AttributionMessage {
  campaignId: string | null;
  sentAt: Date | null;
  /** Successfully delivered (failed messages are never attribution evidence). */
  delivered: boolean;
}

export interface AttributionInput {
  registrationDate: Date | null;
  importedAt: Date;
  referralCode: string | null;
  campaignRef: string | null;
  broker: string | null;
  /** Whether the registration is linked to a WhatsApp contact (by verified phone or manual link). */
  hasContact: boolean;
  messages: AttributionMessage[];
}

export interface AttributionResult {
  type: AttributionType;
  campaignId: string | null;
  candidates: string[];
  reason: string;
}

function brokersCompatible(a: string | null, b: string | null): boolean {
  const x = normalizeCode(a);
  const y = normalizeCode(b);
  return !x || !y || x === y || x.includes(y) || y.includes(x);
}

/**
 * Attribution never forces a registration onto one campaign:
 *  1. referral code/link match           → confirmed
 *  2. exact campaign identifier match     → confirmed
 *  3. phone-matched contact with delivered messages inside the window:
 *       one campaign → probable, several → ambiguous
 *  4. otherwise                           → unattributed
 */
export function attributeRegistration(
  input: AttributionInput,
  campaigns: AttributionCampaign[],
  windowDays: number,
): AttributionResult {
  const byId = new Map(campaigns.map((c) => [c.id, c]));
  const name = (id: string) => byId.get(id)?.name ?? "Unknown campaign";

  // 1. Referral code / link
  const ref = normalizeCode(input.referralCode);
  if (ref) {
    const hits = campaigns.filter((c) => {
      const codes = [c.referralCode, referralCodeFromLink(c.referralLink)].map(normalizeCode).filter(Boolean);
      return codes.includes(ref);
    });
    if (hits.length === 1)
      return {
        type: "confirmed",
        campaignId: hits[0].id,
        candidates: [hits[0].id],
        reason: `Referral code "${input.referralCode}" matches campaign ${hits[0].name}.`,
      };
    if (hits.length > 1)
      return {
        type: "ambiguous",
        campaignId: null,
        candidates: hits.map((h) => h.id),
        reason: `Referral code "${input.referralCode}" is shared by ${hits.length} campaigns (${hits.map((h) => h.name).join(", ")}).`,
      };
  }

  // 2. Campaign identifier
  const cref = normalizeCode(input.campaignRef);
  if (cref) {
    const hits = campaigns.filter((c) => c.code === cref || normalizeCode(c.name) === cref);
    if (hits.length === 1)
      return {
        type: "confirmed",
        campaignId: hits[0].id,
        candidates: [hits[0].id],
        reason: `Campaign identifier "${input.campaignRef}" in the broker report matches campaign ${hits[0].name}.`,
      };
  }

  if (!input.hasContact) {
    return {
      type: "unattributed",
      campaignId: null,
      candidates: [],
      reason: "Not linked to any WhatsApp contact and no referral or campaign identifier matched.",
    };
  }

  // 3. Delivered messages inside the attribution window
  const refDate = input.registrationDate ?? input.importedAt;
  const refDay = istDayStart(refDate).getTime();
  const windowStart = refDay - windowDays * DAY_MS;
  const delivered = input.messages.filter((m) => m.delivered);
  const inWindow = delivered.filter((m) => {
    if (!m.sentAt) return true; // timing unknown – cannot rule out
    const day = istDayStart(m.sentAt).getTime();
    return day <= refDay && day >= windowStart;
  });
  const compatible = inWindow.filter((m) => {
    if (!m.campaignId) return false;
    return brokersCompatible(byId.get(m.campaignId)?.broker ?? null, input.broker);
  });
  const ids = [...new Set(compatible.map((m) => m.campaignId as string))];
  const dateNote = input.registrationDate ? "" : " Registration date missing in the broker report – the import date was used.";

  if (ids.length === 1) {
    return {
      type: "probable",
      campaignId: ids[0],
      candidates: ids,
      reason: `Only campaign ${name(ids[0])} delivered messages to this number in the ${windowDays} days before registration (no referral code to confirm).${dateNote}`,
    };
  }
  if (ids.length > 1) {
    return {
      type: "ambiguous",
      campaignId: null,
      candidates: ids,
      reason: `${ids.length} campaigns (${ids.map(name).join(", ")}) delivered messages in the ${windowDays} days before registration and no referral code identifies which one led to it.${dateNote}`,
    };
  }

  // 4. Explain why nothing qualifies
  if (!delivered.length) {
    return {
      type: "unattributed",
      campaignId: null,
      candidates: [],
      reason: "The number is in the WhatsApp reports but no message was successfully delivered.",
    };
  }
  if (inWindow.length && !compatible.length) {
    return {
      type: "unattributed",
      campaignId: null,
      candidates: [],
      reason: `Messages in the window were for a different broker than the registration (${input.broker ?? "unknown"}).`,
    };
  }
  const dated = delivered.filter((m) => m.sentAt).map((m) => m.sentAt as Date);
  const first = dated.length ? new Date(Math.min(...dated.map((d) => d.getTime()))) : null;
  if (first && istDayStart(first).getTime() > refDay) {
    return {
      type: "unattributed",
      campaignId: null,
      candidates: [],
      reason: `Registered on ${formatDate(refDate)}, before the first delivered WhatsApp message (${formatDate(first)}).`,
    };
  }
  return {
    type: "unattributed",
    campaignId: null,
    candidates: [],
    reason: `No delivered message within the ${windowDays}-day attribution window before registration.`,
  };
}
