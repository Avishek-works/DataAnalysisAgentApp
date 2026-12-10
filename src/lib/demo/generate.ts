/**
 * Synthetic demo data. Every person, number, influencer and broker here is
 * fictional. Used only for the clearly-labelled demo dataset and sample files.
 */
import { DAY_MS, istDayStart } from "@/lib/domain/dates";

export interface DemoTable {
  fileName: string;
  columns: string[];
  rows: Record<string, unknown>[];
  /** Optional title rows placed above the header in sample files. */
  preamble?: string[];
}

export interface DemoData {
  sent: DemoTable;
  delivery: DemoTable;
  registrations: DemoTable[];
  calls: { phone: string; outcome: string; daysAgo: number; notes: string; followUpInDays?: number }[];
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = [
  "Aarav", "Vivaan", "Aditya", "Vihaan", "Arjun", "Sai", "Reyansh", "Ayaan", "Krishna", "Ishaan", "Rohan", "Rahul", "Amit",
  "Karan", "Nikhil", "Siddharth", "Varun", "Manish", "Deepak", "Suresh", "Ananya", "Diya", "Priya", "Sneha", "Pooja",
  "Kavya", "Isha", "Neha", "Riya", "Meera", "Aditi", "Shreya", "Tanvi", "Nisha", "Lakshmi", "Divya", "Harpreet", "Imran",
  "Farhan", "Joseph", "Abhishek", "Gaurav", "Pranav", "Yash", "Tejas", "Akash", "Swati", "Pallavi", "Rekha", "Sunita",
];
const LAST = [
  "Sharma", "Verma", "Gupta", "Singh", "Kumar", "Patel", "Shah", "Mehta", "Iyer", "Nair", "Reddy", "Rao", "Joshi", "Kulkarni",
  "Desai", "Chopra", "Malhotra", "Bose", "Das", "Mukherjee", "Banerjee", "Pillai", "Menon", "Khan", "Ansari", "Fernandes",
  "Agarwal", "Jain", "Bhatt", "Yadav", "Chauhan", "Thakur", "Saxena", "Mishra", "Pandey", "Tiwari",
];

interface CampaignSpec {
  name: string;
  influencer: string;
  broker: string;
  code: string;
  template: string;
  size: number;
  conv: number;
  fail: number;
  startDaysAgo: number;
  messages: [number, number];
}

const CAMPAIGNS: CampaignSpec[] = [
  { name: "Diwali Demat Drive", influencer: "Wealth with Aarav", broker: "TradeNest", code: "AARAV50", template: "diwali_offer_v2 – Free options course on sign-up", size: 900, conv: 0.075, fail: 0.06, startDaysAgo: 56, messages: [1, 4] },
  { name: "Options Bootcamp Invite", influencer: "Chart Guru Neha", broker: "TradeNest", code: "NEHA2026", template: "bootcamp_invite – Free indicator pack", size: 620, conv: 0.115, fail: 0.05, startDaysAgo: 34, messages: [1, 3] },
  { name: "New Year Investing Kickstart", influencer: "Market Mantra by Kabir", broker: "MarketMitra", code: "KABIRNY", template: "newyear_kickstart – Monthly giveaway entry", size: 1150, conv: 0.03, fail: 0.24, startDaysAgo: 22, messages: [1, 3] },
  { name: "SIP Basics Webinar", influencer: "Finance Simplified with Ritu", broker: "NiveshPro", code: "RITUSIP", template: "sip_webinar – Free webinar seat", size: 360, conv: 0.055, fail: 0.04, startDaysAgo: 15, messages: [1, 3] },
  { name: "Weekend Trading Masterclass", influencer: "Chart Guru Neha", broker: "TradeNest", code: "NEHAWKND", template: "masterclass_weekend – Free masterclass", size: 24, conv: 0.17, fail: 0.04, startDaysAgo: 8, messages: [1, 2] },
];

const FAILURES = [
  "131026 – Message undeliverable (receiver incapable)",
  "Invalid WhatsApp number",
  "131049 – Marketing message limit reached for this user",
  "131047 – Re-engagement window expired",
  "User has blocked the business number",
];

function istString(d: Date, withTime = true): string {
  const w = new Date(d.getTime() + 330 * 60000);
  const dd = String(w.getUTCDate()).padStart(2, "0");
  const mm = String(w.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = w.getUTCFullYear();
  if (!withTime) return `${dd}/${mm}/${yyyy}`;
  return `${dd}/${mm}/${yyyy} ${String(w.getUTCHours()).padStart(2, "0")}:${String(w.getUTCMinutes()).padStart(2, "0")}`;
}

export function generateDemoData(now = new Date(), seed = 20261210): DemoData {
  const r = rng(seed);
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const between = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const today = istDayStart(now).getTime();
  const usedPhones = new Set<string>();

  const newPhone = () => {
    for (;;) {
      const first = pick(["9", "9", "8", "7", "6"]);
      let n = first;
      for (let i = 0; i < 9; i++) n += String(Math.floor(r() * 10));
      if (!usedPhones.has(n)) {
        usedPhones.add(n);
        return n;
      }
    }
  };
  const formatPhone = (n: string): string | number => {
    const v = r();
    if (v < 0.35) return `+91 ${n.slice(0, 5)} ${n.slice(5)}`;
    if (v < 0.6) return n;
    if (v < 0.75) return Number(`91${n}`);
    if (v < 0.88) return `0${n.slice(0, 5)}-${n.slice(5)}`;
    return `+91-${n}`;
  };

  interface Person {
    phone: string;
    name: string;
    invalid: boolean;
    campaigns: number[];
  }
  const people: Person[] = [];
  CAMPAIGNS.forEach((c, ci) => {
    for (let i = 0; i < c.size; i++) {
      // ~14% overlap with an earlier campaign's audience (creates ambiguous attribution cases)
      if (ci > 0 && r() < 0.14 && people.length > 50) {
        const p = people[Math.floor(r() * people.length)];
        if (!p.campaigns.includes(ci)) {
          p.campaigns.push(ci);
          continue;
        }
      }
      const invalid = r() < (c.fail > 0.2 ? 0.05 : 0.012);
      people.push({ phone: invalid ? String(between(1000000, 99999999)) : newPhone(), name: `${pick(FIRST)} ${pick(LAST)}`, invalid, campaigns: [ci] });
    }
  });

  const sentRows: Record<string, unknown>[] = [];
  const deliveryRows: Record<string, unknown>[] = [];
  let msgSeq = 100000;
  interface Outcome {
    person: Person;
    campaign: number;
    firstDelivered: number | null;
    delivered: number;
    clicked: boolean;
  }
  const outcomes: Outcome[] = [];

  for (const p of people) {
    for (const ci of p.campaigns) {
      const c = CAMPAIGNS[ci];
      const count = between(c.messages[0], c.messages[1]);
      let t = today - c.startDaysAgo * DAY_MS + between(0, Math.min(10, c.startDaysAgo - 1)) * DAY_MS + between(9, 20) * 3600000 + between(0, 59) * 60000;
      const o: Outcome = { person: p, campaign: ci, firstDelivered: null, delivered: 0, clicked: false };
      const badNumber = p.invalid || r() < c.fail * 0.6;
      for (let k = 0; k < count; k++) {
        if (t > now.getTime() - 3600000) break;
        const id = `wamid.DEMO${msgSeq++}`;
        sentRows.push({
          "Customer Name": r() < 0.04 ? null : p.name,
          "WhatsApp No.": p.invalid ? p.phone : formatPhone(p.phone),
          Campaign: c.name,
          Influencer: c.influencer,
          "Template Name": c.template,
          "Referral Link": `https://${c.broker.toLowerCase()}.example/signup?ref=${c.code}`,
          "Sent On": istString(new Date(t)),
          "Message ID": id,
          Status: "Sent",
        });
        const fails = badNumber || r() < c.fail * 0.4;
        const pendingRecent = now.getTime() - t < 6 * 3600000 && r() < 0.5;
        if (pendingRecent) {
          // delivery receipt not yet in the report
        } else if (fails) {
          deliveryRows.push({
            "Msg ID": id,
            Mobile: p.invalid ? p.phone : p.phone,
            "Delivery Status": pick(["FAILED", "Undelivered", "failed"]),
            "Delivered At": null,
            "Read At": null,
            "Failed At": istString(new Date(t + 60000)),
            "Failure Reason": p.invalid ? "Invalid WhatsApp number" : pick(FAILURES),
            "Button Click": null,
            "User Reply": null,
          });
        } else {
          const read = r() < 0.45;
          const click = read && r() < 0.18;
          const reply = read && r() < 0.06 ? pick(["Interested, please share details", "How do I open the account?", "STOP", "Call me", "Not now", "stop sending"]) : null;
          deliveryRows.push({
            "Msg ID": id,
            Mobile: p.phone,
            "Delivery Status": read ? "READ" : "Delivered",
            "Delivered At": istString(new Date(t + between(1, 30) * 60000)),
            "Read At": read ? istString(new Date(t + between(30, 600) * 60000)) : null,
            "Failed At": null,
            "Failure Reason": null,
            "Button Click": click ? "Yes" : r() < 0.5 ? "No" : null,
            "User Reply": reply,
          });
          o.delivered++;
          if (o.firstDelivered === null) o.firstDelivered = t;
          if (click) o.clicked = true;
        }
        t += between(3, 6) * DAY_MS + between(-3, 3) * 3600000;
      }
      outcomes.push(o);
    }
  }

  // ---- registrations ----
  interface Reg {
    code: string;
    name: string | null;
    phone: string | number | null;
    date: number;
    status: string;
    ref: string | null;
    broker: string;
  }
  const regs: Reg[] = [];
  let clientSeq = 40000;
  const converted = new Set<string>();
  for (const o of outcomes) {
    if (o.firstDelivered === null || converted.has(o.person.phone)) continue;
    const c = CAMPAIGNS[o.campaign];
    const p = c.conv * (1 + Math.min(o.delivered - 1, 3) * 0.25) * (o.clicked ? 2.2 : 1);
    if (r() >= p) continue;
    converted.add(o.person.phone);
    const date = o.firstDelivered + between(0, 16) * DAY_MS;
    if (date > now.getTime()) continue;
    const statusRoll = r();
    regs.push({
      code: `TN${clientSeq++}`,
      name: r() < 0.02 ? `${pick(FIRST)} ${pick(LAST)}` : o.person.name,
      phone: r() < 0.03 ? null : r() < 0.5 ? `+91${o.person.phone}` : o.person.phone,
      date,
      status: statusRoll < 0.8 ? "Account Opened" : statusRoll < 0.9 ? "KYC Pending" : statusRoll < 0.95 ? "In Progress" : "Rejected",
      ref: r() < 0.68 ? c.code : null,
      broker: c.broker,
    });
  }
  // organic sign-ups not in any WhatsApp list
  for (let i = 0; i < 55; i++) {
    regs.push({
      code: `TN${clientSeq++}`,
      name: `${pick(FIRST)} ${pick(LAST)}`,
      phone: newPhone(),
      date: today - between(1, 60) * DAY_MS,
      status: "Account Opened",
      ref: r() < 0.3 ? "ORGANIC" : null,
      broker: pick(["TradeNest", "MarketMitra", "NiveshPro"]),
    });
  }
  // a few rows without phone whose names match WhatsApp contacts (manual review cases)
  for (let i = 0; i < 6; i++) {
    const p = people[Math.floor(r() * people.length)];
    regs.push({ code: `TN${clientSeq++}`, name: p.name, phone: null, date: today - between(2, 20) * DAY_MS, status: "Account Opened", ref: null, broker: "TradeNest" });
  }

  // Weekly broker exports: cumulative, with a reporting lag of 3 days.
  const cutoffLatest = today - 3 * DAY_MS;
  const cutoffPrev = today - 10 * DAY_MS;
  const regColumns = ["Client Code", "Client Name", "Mobile No", "Account Opening Date", "Account Status", "Referral Code", "Broker"];
  const toRow = (g: Reg, statusOverride?: string) => ({
    "Client Code": g.code,
    "Client Name": g.name,
    "Mobile No": g.phone,
    "Account Opening Date": istString(new Date(g.date), false),
    "Account Status": statusOverride ?? g.status,
    "Referral Code": g.ref,
    Broker: g.broker,
  });
  const prevRows = regs
    .filter((g) => g.date <= cutoffPrev)
    .map((g) => toRow(g, g.status === "Account Opened" && r() < 0.15 ? "KYC Pending" : undefined));
  const latestRows = regs.filter((g) => g.date <= cutoffLatest).map((g) => toRow(g));

  // ---- call log for some high-priority contacts ----
  const calls: DemoData["calls"] = [];
  const candidates = outcomes.filter((o) => o.delivered >= 2 && !converted.has(o.person.phone) && !o.person.invalid);
  const outcomesList: [string, string, number?][] = [
    ["interested", "Asked for the referral link again; will try this weekend.", 3],
    ["requested_callback", "Busy at work, call after 7 pm.", 1],
    ["unable_to_reach", "No answer."],
    ["unable_to_reach", "Switched off."],
    ["not_interested", "Already invests through a bank; not interested."],
    ["will_register_later", "Will register after salary credit.", 10],
    ["already_registered", "Says they opened the account last week."],
    ["do_not_contact", "Asked us not to call again."],
  ];
  for (let i = 0; i < Math.min(140, candidates.length); i++) {
    const o = candidates[Math.floor(r() * candidates.length)];
    const [outcome, notes, follow] = pick(outcomesList);
    calls.push({ phone: o.person.phone, outcome, notes, daysAgo: between(0, 12), followUpInDays: follow });
  }

  return {
    sent: {
      fileName: "Demo – WhatsApp sending report.xlsx",
      columns: ["Customer Name", "WhatsApp No.", "Campaign", "Influencer", "Template Name", "Referral Link", "Sent On", "Message ID", "Status"],
      rows: sentRows,
    },
    delivery: {
      fileName: "Demo – WhatsApp delivery report.csv",
      columns: ["Msg ID", "Mobile", "Delivery Status", "Delivered At", "Read At", "Failed At", "Failure Reason", "Button Click", "User Reply"],
      rows: deliveryRows,
    },
    registrations: [
      {
        fileName: "Demo – Broker registrations (previous week).xlsx",
        columns: regColumns,
        rows: prevRows,
        preamble: ["Partner registrations export", `Generated ${istString(new Date(cutoffPrev + DAY_MS), false)}`],
      },
      {
        fileName: "Demo – Broker registrations (latest week).xlsx",
        columns: regColumns,
        rows: latestRows,
        preamble: ["Partner registrations export", `Generated ${istString(new Date(cutoffLatest + DAY_MS), false)}`],
      },
    ],
    calls,
  };
}
