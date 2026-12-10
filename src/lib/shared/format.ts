const TZ = "Asia/Kolkata";

const dateFmt = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: TZ,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const shortFmt = new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "2-digit", month: "short" });
const numFmt = new Intl.NumberFormat("en-IN");

function toDate(d: Date | string | number | null | undefined): Date | null {
  if (d === null || d === undefined || d === "") return null;
  const x = d instanceof Date ? d : new Date(d);
  return Number.isNaN(x.getTime()) ? null : x;
}

export function formatDate(d: Date | string | number | null | undefined, fallback = "—"): string {
  const x = toDate(d);
  return x ? dateFmt.format(x) : fallback;
}

export function formatDateTime(d: Date | string | number | null | undefined, fallback = "—"): string {
  const x = toDate(d);
  return x ? dateTimeFmt.format(x).replace(",", "") : fallback;
}

export function formatShortDate(d: Date | string | number | null | undefined, fallback = "—"): string {
  const x = toDate(d);
  return x ? shortFmt.format(x) : fallback;
}

/** "2026-12-07" (IST day key) → "07 Dec" */
export function formatDayKey(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return shortFmt.format(new Date(Date.UTC(y, m - 1, d, 6)));
}

export function formatNumber(n: number | null | undefined, fallback = "—"): string {
  if (n === null || n === undefined || Number.isNaN(n)) return fallback;
  return numFmt.format(n);
}

/** ratio 0..1 → "12.5%" */
export function formatPercent(ratio: number | null | undefined, digits = 1, fallback = "—"): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return fallback;
  return `${(ratio * 100).toFixed(digits)}%`;
}

export function pct(num: number, den: number): number | null {
  return den > 0 ? num / den : null;
}

/** +919876543210 → "+91 98••• ••210". Invalid keys show their tail only. */
export function maskPhone(key: string | null | undefined): string {
  if (!key) return "—";
  if (key.startsWith("invalid:")) {
    const d = key.slice(8);
    return d.length > 3 ? `invalid ••${d.slice(-3)}` : "invalid";
  }
  const digits = key.replace(/\D/g, "");
  if (key.startsWith("+91") && digits.length === 12) {
    const n = digits.slice(2);
    return `+91 ${n.slice(0, 2)}••• ••${n.slice(7)}`;
  }
  return `${key.slice(0, 3)}••••${key.slice(-3)}`;
}

/** +919876543210 → "+91 98765 43210" */
export function formatPhone(key: string | null | undefined): string {
  if (!key) return "—";
  if (key.startsWith("invalid:")) return key.slice(8) || "invalid";
  const digits = key.replace(/\D/g, "");
  if (key.startsWith("+91") && digits.length === 12) return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  return key;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

export function listJoin(items: string[], max = 3): string {
  const xs = items.filter(Boolean);
  if (xs.length <= 1) return xs[0] ?? "";
  if (xs.length <= max) return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
  return `${xs.slice(0, max).join(", ")} and ${xs.length - max} more`;
}
