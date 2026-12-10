import { describe, expect, it } from "vitest";
import { normalizePhone } from "@/lib/domain/phone";
import { parseDateValue, istDayKey } from "@/lib/domain/dates";
import {
  isOptOutText,
  namesConflict,
  normalizeMessageStatus,
  parseFlag,
  referralCodeFromLink,
  regStatusCategory,
  shouldApplyStatus,
} from "@/lib/domain/values";
import { detectHeaderRow, detectReportType, proposeMapping } from "@/lib/domain/mapping";
import { classifyContact, type ContactFacts } from "@/lib/domain/segmentation";
import { attributeRegistration, type AttributionCampaign } from "@/lib/domain/attribution";
import { scoreContact } from "@/lib/domain/scoring";
import { DEFAULT_SETTINGS } from "@/lib/domain/settings";
import { campaignInsights, wilsonLower, type CampaignPerf } from "@/lib/domain/insights";

describe("normalizePhone", () => {
  it.each([
    ["9876543210", "+919876543210"],
    ["+91 98765 43210", "+919876543210"],
    ["+91-98765-43210", "+919876543210"],
    ["(098765) 43210", "+919876543210"],
    ["09876543210", "+919876543210"],
    ["919876543210", "+919876543210"],
    ["0091 9876543210", "+919876543210"],
    ["whatsapp:+919876543210", "+919876543210"],
    ["919876543210.0", "+919876543210"],
  ])("%s → %s", (input, expected) => {
    const r = normalizePhone(input);
    expect(r.valid).toBe(true);
    expect(r.key).toBe(expected);
  });

  it("handles numeric Excel cells", () => {
    expect(normalizePhone(919876543210).key).toBe("+919876543210");
    expect(normalizePhone(9876543210).key).toBe("+919876543210");
  });

  it("flags invalid numbers without dropping them", () => {
    const r = normalizePhone("12345");
    expect(r.valid).toBe(false);
    expect(r.key).toBe("invalid:12345");
    expect(normalizePhone("5876543210").valid).toBe(false); // Indian mobiles start 6-9
    expect(normalizePhone("9999999999").valid).toBe(false); // placeholder
    expect(normalizePhone("9.19876E+11").valid).toBe(false); // scientific notation
  });

  it("returns null key for missing values", () => {
    expect(normalizePhone("").key).toBeNull();
    expect(normalizePhone(null).key).toBeNull();
    expect(normalizePhone("N/A").key).toBeNull();
  });

  it("accepts explicit international numbers", () => {
    expect(normalizePhone("+447911123456").key).toBe("+447911123456");
  });

  it("takes the first of multiple numbers and reports it", () => {
    const r = normalizePhone("9876543210 / 9123456789");
    expect(r.key).toBe("+919876543210");
    expect(r.issue).toMatch(/more than one/);
  });
});

describe("parseDateValue", () => {
  it("parses day-first numeric dates as IST", () => {
    const d = parseDateValue("04/05/2026 14:30")!;
    expect(d.toISOString()).toBe("2026-05-04T09:00:00.000Z");
  });
  it("month-first when configured", () => {
    expect(istDayKey(parseDateValue("04/05/2026", "MDY")!)).toBe("2026-04-05");
  });
  it("disambiguates impossible days", () => {
    expect(istDayKey(parseDateValue("12/25/2026")!)).toBe("2026-12-25");
  });
  it("parses ISO, month names, Excel serials and 12h times", () => {
    expect(istDayKey(parseDateValue("2026-12-07")!)).toBe("2026-12-07");
    expect(istDayKey(parseDateValue("7 Dec 2026")!)).toBe("2026-12-07");
    expect(istDayKey(parseDateValue("Dec 7, 2026")!)).toBe("2026-12-07");
    expect(istDayKey(parseDateValue("07-Dec-26")!)).toBe("2026-12-07");
    expect(istDayKey(parseDateValue(46363)!)).toBe("2026-12-07");
    expect(parseDateValue("07/12/2026 09:15 PM")!.toISOString()).toBe("2026-12-07T15:45:00.000Z");
    expect(parseDateValue("2026-12-07T10:00:00Z")!.toISOString()).toBe("2026-12-07T10:00:00.000Z");
  });
  it("reads Excel Date cells as IST wall time", () => {
    const excelCell = new Date(Date.UTC(2026, 11, 7, 10, 0, 0));
    expect(parseDateValue(excelCell)!.toISOString()).toBe("2026-12-07T04:30:00.000Z");
  });
  it("rejects garbage and impossible dates", () => {
    expect(parseDateValue("hello")).toBeNull();
    expect(parseDateValue("31/02/2026")).toBeNull();
  });
});

describe("status & value normalisation", () => {
  it("maps vendor statuses", () => {
    expect(normalizeMessageStatus("DELIVERED").status).toBe("delivered");
    expect(normalizeMessageStatus("Undelivered").status).toBe("failed");
    expect(normalizeMessageStatus("read").status).toBe("read");
    expect(normalizeMessageStatus("Sent").status).toBe("sent");
    expect(normalizeMessageStatus("enqueued").status).toBe("pending");
    expect(normalizeMessageStatus("Failed - 131026").status).toBe("failed");
    expect(normalizeMessageStatus("Clicked").engagement).toBe("click");
    expect(normalizeMessageStatus("Opted out").optOut).toBe(true);
  });
  it("only moves delivery status forward", () => {
    expect(shouldApplyStatus("sent", "delivered")).toBe(true);
    expect(shouldApplyStatus("read", "delivered")).toBe(false);
    expect(shouldApplyStatus("delivered", "failed")).toBe(false);
    expect(shouldApplyStatus("sent", "failed")).toBe(true);
  });
  it("categorises account statuses", () => {
    expect(regStatusCategory("Account Opened")).toBe("complete");
    expect(regStatusCategory("KYC Pending")).toBe("partial");
    expect(regStatusCategory("Activation pending")).toBe("partial");
    expect(regStatusCategory("Rejected")).toBe("rejected");
    expect(regStatusCategory("")).toBe("unknown");
  });
  it("parses flags and opt-out replies", () => {
    expect(parseFlag("Yes").flag).toBe(true);
    expect(parseFlag("no").flag).toBe(false);
    expect(parseFlag(0).flag).toBe(false);
    expect(parseFlag("Please call me").text).toBe("Please call me");
    expect(isOptOutText("STOP")).toBe(true);
    expect(isOptOutText("stop sending these")).toBe(true);
    expect(isOptOutText("Interested, how to start?")).toBe(false);
  });
  it("detects name conflicts conservatively", () => {
    expect(namesConflict("Rahul Sharma", "R. Sharma")).toBe(false);
    expect(namesConflict("Rahul", "Rahul Kumar")).toBe(false);
    expect(namesConflict("Mr. Amit Verma", "Priya Nair")).toBe(true);
    expect(namesConflict(null, "Priya")).toBe(false);
  });
  it("extracts referral codes from links", () => {
    expect(referralCodeFromLink("https://broker.example/signup?ref=ARJUN50")).toBe("ARJUN50");
    expect(referralCodeFromLink("broker.example/r/NEHA2026")).toBe("NEHA2026");
  });
});

describe("column mapping & report detection", () => {
  it("maps varied headers", () => {
    const m = proposeMapping("message", ["Customer Name", "WhatsApp No.", "Template Name", "Campaign", "Sent On", "Status"]);
    expect(m.mapping.phone).toBe("WhatsApp No.");
    expect(m.mapping.name).toBe("Customer Name");
    expect(m.mapping.sentAt).toBe("Sent On");
    expect(m.mapping.template).toBe("Template Name");
  });
  it("detects report types", () => {
    expect(detectReportType(["Client Code", "Client Name", "Mobile", "Account Opening Date", "Account Status"]).type).toBe(
      "registration",
    );
    expect(detectReportType(["Message ID", "Mobile", "Status", "Delivered At", "Failure Reason"]).type).toBe("delivery");
    expect(detectReportType(["Name", "Phone", "Template", "Campaign Name", "Referral Link", "Sent At"]).type).toBe("message");
  });
  it("finds a header row below title rows", () => {
    const rows = [["Weekly broker export"], ["Generated 07-12-2026", null], [], ["Client Code", "Mobile", "Registration Date"], ["A1", "9876543210", "01/12/2026"]];
    expect(detectHeaderRow(rows)).toBe(3);
  });
});

const baseFacts: ContactFacts = {
  optedOut: false,
  phoneValid: true,
  converted: false,
  blockingReview: false,
  messageCount: 3,
  deliveredCount: 3,
  failedCount: 0,
  readCount: 0,
  clicks: 0,
  replies: 0,
  partialRegistrations: 0,
  rejectedRegistrations: 0,
};

describe("segmentation", () => {
  const s = DEFAULT_SETTINGS;
  it("assigns exactly one segment with the documented precedence", () => {
    expect(classifyContact(baseFacts, s)).toBe("high_priority");
    expect(classifyContact({ ...baseFacts, converted: true, optedOut: true }, s)).toBe("converted");
    expect(classifyContact({ ...baseFacts, optedOut: true }, s)).toBe("opted_out");
    expect(classifyContact({ ...baseFacts, blockingReview: true }, s)).toBe("needs_review");
    expect(classifyContact({ ...baseFacts, phoneValid: false }, s)).toBe("delivery_failure");
    expect(classifyContact({ ...baseFacts, clicks: 1 }, s)).toBe("engaged");
    expect(classifyContact({ ...baseFacts, deliveredCount: 1, messageCount: 1 }, s)).toBe("potential");
  });
  it("never counts failed messages as delivered", () => {
    const f = { ...baseFacts, messageCount: 3, deliveredCount: 0, failedCount: 3 };
    expect(classifyContact(f, s)).toBe("delivery_failure");
    expect(classifyContact({ ...f, failedCount: 2, deliveredCount: 0 }, s)).toBe("potential"); // one still pending
  });
  it("respects the configurable threshold", () => {
    expect(classifyContact({ ...baseFacts, deliveredCount: 2 }, { ...s, highPriorityMinDelivered: 3 })).toBe("potential");
  });
  it("read receipts are not engagement unless configured", () => {
    expect(classifyContact({ ...baseFacts, readCount: 2 }, s)).toBe("high_priority");
    expect(classifyContact({ ...baseFacts, readCount: 2 }, { ...s, countReadAsEngagement: true })).toBe("engaged");
  });
});

describe("attribution", () => {
  const campaigns: AttributionCampaign[] = [
    { id: "a", code: "diwali", name: "Diwali", referralCode: "ARJUN50", referralLink: null, broker: "TradeNest" },
    { id: "b", code: "newyear", name: "New Year", referralCode: null, referralLink: "https://x.example/?ref=NEHA", broker: "TradeNest" },
    { id: "c", code: "other", name: "Other broker", referralCode: null, referralLink: null, broker: "MarketMitra" },
  ];
  const reg = new Date("2026-12-07T06:00:00Z");
  const base = { registrationDate: reg, importedAt: new Date("2026-12-09"), referralCode: null, campaignRef: null, broker: "TradeNest", hasContact: true };

  it("confirms by referral code, even from a link", () => {
    expect(attributeRegistration({ ...base, referralCode: "arjun50", messages: [] }, campaigns, 30).type).toBe("confirmed");
    const r = attributeRegistration({ ...base, referralCode: "NEHA", messages: [] }, campaigns, 30);
    expect(r).toMatchObject({ type: "confirmed", campaignId: "b" });
  });
  it("probable when one campaign delivered within the window", () => {
    const r = attributeRegistration({ ...base, messages: [{ campaignId: "a", sentAt: new Date("2026-12-01"), delivered: true }] }, campaigns, 30);
    expect(r).toMatchObject({ type: "probable", campaignId: "a" });
  });
  it("ambiguous across campaigns – never forced", () => {
    const r = attributeRegistration(
      {
        ...base,
        messages: [
          { campaignId: "a", sentAt: new Date("2026-12-01"), delivered: true },
          { campaignId: "b", sentAt: new Date("2026-12-03"), delivered: true },
        ],
      },
      campaigns,
      30,
    );
    expect(r.type).toBe("ambiguous");
    expect(r.campaignId).toBeNull();
    expect(r.candidates.sort()).toEqual(["a", "b"]);
  });
  it("ignores failed messages, messages after registration, other brokers and out-of-window messages", () => {
    const msgs = [
      { campaignId: "a", sentAt: new Date("2026-12-01"), delivered: false },
      { campaignId: "b", sentAt: new Date("2026-12-08"), delivered: true },
      { campaignId: "c", sentAt: new Date("2026-12-02"), delivered: true },
      { campaignId: "a", sentAt: new Date("2026-09-01"), delivered: true },
    ];
    expect(attributeRegistration({ ...base, messages: msgs }, campaigns, 30).type).toBe("unattributed");
  });
});

describe("calling priority", () => {
  const s = DEFAULT_SETTINGS;
  const now = new Date("2026-12-10T06:00:00Z");
  const input = {
    segment: "high_priority" as const,
    deliveredCount: 3,
    lastDeliveredAt: new Date("2026-12-08T06:00:00Z"),
    clicks: 0,
    replies: 0,
    partialRegistrations: 0,
    rejectedRegistrations: 0,
    campaignActive: true,
    calls: [],
    nextFollowUpAt: null,
  };
  it("scores with explainable factors", () => {
    const r = scoreContact(input, s, now);
    expect(r.score).toBe(24 + 20 + 5);
    expect(r.tier).toBe("medium");
    expect(r.reason).toMatch(/3 delivered messages/);
  });
  it("engagement lifts priority", () => {
    expect(scoreContact({ ...input, clicks: 1 }, s, now).tier).toBe("high");
  });
  it("excludes ineligible contacts", () => {
    expect(scoreContact({ ...input, segment: "opted_out" }, s, now).tier).toBe("not_eligible");
    expect(scoreContact({ ...input, segment: "converted" }, s, now).tier).toBe("not_eligible");
    expect(
      scoreContact({ ...input, calls: [{ outcome: "not_interested", calledAt: new Date("2026-12-01"), followUpAt: null }] }, s, now).tier,
    ).toBe("not_eligible");
    const unreachable = Array.from({ length: 4 }, () => ({ outcome: "unable_to_reach" as const, calledAt: new Date("2026-12-01"), followUpAt: null }));
    expect(scoreContact({ ...input, calls: unreachable }, s, now).tier).toBe("not_eligible");
  });
});

describe("insights", () => {
  it("ranks by Wilson lower bound so tiny samples do not win", () => {
    expect(wilsonLower(1, 5)).toBeLessThan(wilsonLower(40, 200)); // same 20% rate, larger sample ranks higher
  });
  it("produces data-backed insights", () => {
    const p = (id: string, reached: number, regs: number, extra: Partial<CampaignPerf> = {}): CampaignPerf => ({
      id, name: id, influencer: null, broker: null, template: null, targeted: reached, reached, messages: reached * 2,
      delivered: reached * 2, failed: 0, registrations: regs, confirmed: regs, probable: 0, ambiguous: 0,
      highPriority: 0, potential: 0, engaged: 0, ...extra,
    });
    const out = campaignInsights([p("Big", 1000, 10), p("Small", 300, 30), p("Tiny", 5, 3)], 30);
    expect(out.find((i) => i.title.includes("Best performer"))?.title).toContain("Small");
    expect(out.some((i) => i.title.includes("not ranked"))).toBe(true);
  });
});

describe("review regressions", () => {
  it("never reads negated account statuses as complete", () => {
    for (const s of ["Not Activated", "Account Not Opened", "KYC Not Completed", "Not Approved", "eSign not done"]) {
      expect(regStatusCategory(s)).not.toBe("complete");
    }
    expect(regStatusCategory("Deactivated")).toBe("rejected");
    expect(regStatusCategory("Account Opened")).toBe("complete");
  });
  it("does not treat negated or opt-in values as opt-out / clicks", () => {
    for (const v of ["Opted In", "Subscribed", "Non-DND", "Not blocked", "No reply", "Not replied yet"]) {
      expect(parseFlag(v, false).flag).toBe(false);
    }
    expect(parseFlag("No reply").flag).toBe(false);
    expect(parseFlag("Interested, send link").flag).toBe(true);
  });
  it("keeps foreign numbers foreign", () => {
    expect(normalizePhone("+65 9123 4567").key).toBe("+6591234567");
    expect(normalizePhone("+91 98765 43210").key).toBe("+919876543210");
  });
});
