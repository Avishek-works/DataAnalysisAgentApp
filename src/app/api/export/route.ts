import { CALL_OUTCOME_LABELS, isSegment, PRIORITY_LABELS, SEGMENT_META, can, type CallOutcome, type PriorityTier, type SegmentKey } from "@/lib/shared/constants";
import { formatPercent, formatPhone, maskPhone } from "@/lib/shared/format";
import { api, HttpError } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { getCampaignPerf } from "@/lib/server/analytics/campaigns";
import { parseFilters } from "@/lib/server/analytics/filters";
import { buildCsv, buildXlsx, downloadHeaders, type Column } from "@/lib/server/export/tabular";
import { conversionDetails, listContacts, type ContactListRow } from "@/lib/server/queries/contacts";
import { getSettings } from "@/lib/server/settings";

const MAX = 50_000;

export const GET = api(null, async (req, { user, dataset }) => {
  const url = new URL(req.url);
  const p = Object.fromEntries(url.searchParams.entries());
  const kind = p.kind ?? "contacts";
  const format = p.format === "csv" ? "csv" : "xlsx";
  const s = await getSettings();
  const stamp = new Date().toISOString().slice(0, 10);

  if (kind === "campaigns") {
    if (!can(user.role, "export:data")) throw new HttpError(403, "You do not have permission to export data.");
    const f = await parseFilters(dataset, p);
    const rows = await getCampaignPerf(dataset, f, s);
    type R = (typeof rows)[number];
    const columns: Column<R>[] = [
      { header: "Campaign", value: (r) => r.name, width: 30 },
      { header: "Influencer", value: (r) => r.influencer },
      { header: "Broker", value: (r) => r.broker },
      { header: "Status", value: (r) => r.status },
      { header: "Start", value: (r) => r.startDate },
      { header: "End", value: (r) => r.endDate },
      { header: "Contacts targeted", value: (r) => r.targeted },
      { header: "Contacts reached (delivered)", value: (r) => r.reached },
      { header: "Messages", value: (r) => r.messages },
      { header: "Delivered", value: (r) => r.delivered },
      { header: "Failed", value: (r) => r.failed },
      { header: "Registrations (confirmed+probable)", value: (r) => r.registrations },
      { header: "Confirmed", value: (r) => r.confirmed },
      { header: "Probable", value: (r) => r.probable },
      { header: "Ambiguous (shared)", value: (r) => r.ambiguous },
      { header: "Conversion rate", value: (r) => formatPercent(r.reached ? r.registrations / r.reached : null) },
      { header: "Low sample", value: (r) => (r.reached < s.minSampleSize ? "yes" : "") },
      { header: "High-priority non-converters", value: (r) => r.highPriority },
      { header: "Potential leads", value: (r) => r.potential },
    ];
    await audit(user, "export.campaigns", { type: "export" }, { rows: rows.length, format });
    return respond(`campaigns-${stamp}`, format, "Campaigns", columns, rows);
  }

  const isCalling = kind === "calling";
  if (!can(user.role, isCalling ? "export:calling" : "export:data")) throw new HttpError(403, "You do not have permission to export this list.");
  const segment = isSegment(p.segment) ? (p.segment as SegmentKey) : null;
  const tier = isCalling
    ? ((["high", "medium", "low"].includes(p.tier ?? "") ? p.tier : "eligible") as PriorityTier | "eligible")
    : ((["high", "medium", "low", "not_eligible"].includes(p.tier ?? "") ? p.tier : null) as PriorityTier | null);
  const list = await listContacts(dataset, {
    q: p.q,
    segment,
    campaignId: p.campaign ?? null,
    tier,
    assigned: p.assigned ?? null,
    due: p.due === "1",
    userId: user.id,
    sort: isCalling ? "score" : p.sort ?? "activity",
    dir: "desc",
    page: 1,
    pageSize: 200,
  });
  // fetch all pages up to MAX
  const rows: ContactListRow[] = [...list.rows];
  for (let page = 2; rows.length < Math.min(list.total, MAX); page++) {
    const more = await listContacts(dataset, {
      q: p.q, segment, campaignId: p.campaign ?? null, tier, assigned: p.assigned ?? null, due: p.due === "1", userId: user.id,
      sort: isCalling ? "score" : p.sort ?? "activity", dir: "desc", page, pageSize: 200,
    });
    if (!more.rows.length) break;
    rows.push(...more.rows);
  }
  const mask = !isCalling && s.maskPhonesInExports;
  const conv = segment === "converted" ? await conversionDetails(rows.map((r) => r.id)) : null;

  const columns: Column<ContactListRow>[] = [
    { header: "Name", value: (r) => r.name, width: 24 },
    { header: "Mobile", value: (r) => (mask ? maskPhone(r.phoneKey) : formatPhone(r.phoneKey)), width: 18 },
    { header: "Segment", value: (r) => SEGMENT_META[r.segment as SegmentKey]?.label ?? r.segment, width: 26 },
    { header: "Priority", value: (r) => PRIORITY_LABELS[r.priorityTier as PriorityTier] ?? r.priorityTier },
    { header: "Score", value: (r) => r.priorityScore },
    { header: "Reason", value: (r) => r.priorityReason, width: 50 },
    { header: "Suggested next action", value: (r) => r.nextAction, width: 45 },
    { header: "Messages", value: (r) => r.messageCount },
    { header: "Delivered", value: (r) => r.deliveredCount },
    { header: "Last message", value: (r) => r.lastMessageAt },
    { header: "Campaign (latest)", value: (r) => r.campaignName, width: 26 },
    { header: "Influencer", value: (r) => r.influencer },
    { header: "Registered", value: (r) => (r.converted ? "yes" : "no") },
    { header: "Registration date", value: (r) => r.registrationDate },
    { header: "Last call outcome", value: (r) => (r.lastCallOutcome ? CALL_OUTCOME_LABELS[r.lastCallOutcome as CallOutcome] : null) },
    { header: "Next follow-up", value: (r) => r.nextFollowUpAt },
    { header: "Assigned to", value: (r) => r.assigneeName },
    { header: "Segment explanation", value: (r) => r.segmentReason, width: 70 },
  ];
  if (conv) {
    columns.splice(3, 0,
      { header: "Broker", value: (r) => conv.get(r.id)?.broker ?? null },
      { header: "Attribution", value: (r) => conv.get(r.id)?.attributionType ?? null },
      { header: "Attributed campaign", value: (r) => conv.get(r.id)?.campaignName ?? null },
      { header: "Messages before conversion", value: (r) => r.messagesBeforeConversion },
    );
  }
  await audit(user, `export.${isCalling ? "calling" : "contacts"}`, { type: "export" }, { rows: rows.length, format, segment, tier, masked: mask });
  const name = isCalling ? `calling-list-${stamp}` : `contacts${segment ? `-${segment}` : ""}-${stamp}`;
  return respond(name, format, isCalling ? "Calling list" : "Contacts", columns, rows, isCalling
    ? "Opted-out, converted, invalid and unverified contacts are excluded. Contact people only through approved channels; record every call outcome in the app."
    : undefined);
});

async function respond<T>(name: string, format: "csv" | "xlsx", sheet: string, columns: Column<T>[], rows: T[], note?: string) {
  if (format === "csv") return new Response(buildCsv(columns, rows), { headers: downloadHeaders(`${name}.csv`, "csv") });
  const buf = await buildXlsx([{ name: sheet, columns, rows, note }]);
  return new Response(new Uint8Array(buf), { headers: downloadHeaders(`${name}.xlsx`, "xlsx") });
}
