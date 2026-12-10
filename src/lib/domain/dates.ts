/**
 * Date parsing for messy spreadsheet exports.
 *
 * Source systems are Indian; timestamps without an explicit zone are treated as
 * India Standard Time (UTC+05:30, no DST). Day-first (DD/MM/YYYY) is the default
 * for ambiguous numeric dates and can be switched to month-first in Settings.
 */
export const IST_OFFSET_MS = 330 * 60 * 1000;
export type DateOrder = "DMY" | "MDY";

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

export function istWall(y: number, m: number, d: number, h = 0, mi = 0, s = 0): Date | null {
  if (y < 100) y += 2000;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const utc = Date.UTC(y, m - 1, d, h, mi, s);
  const check = new Date(utc);
  if (check.getUTCDate() !== d) return null; // e.g. 31 Feb
  return new Date(utc - IST_OFFSET_MS);
}

function to24(h: number, ampm?: string): number {
  if (!ampm) return h;
  const pm = ampm.toLowerCase() === "pm";
  if (h === 12) return pm ? 12 : 0;
  return pm ? h + 12 : h;
}

const TIME = String.raw`(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*([ap]m)?)?`;
const RE_YMD = new RegExp(String.raw`^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})${TIME}$`, "i");
const RE_NUM = new RegExp(String.raw`^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})${TIME}$`, "i");
const RE_DMONY = new RegExp(String.raw`^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([a-z]{3,9})[\s,-]+(\d{2,4})${TIME}$`, "i");
const RE_MONDY = new RegExp(String.raw`^([a-z]{3,9})[\s-]+(\d{1,2})(?:st|nd|rd|th)?,?[\s-]+(\d{4})${TIME}$`, "i");

function month(name: string): number | null {
  return MONTHS[name.slice(0, 4).toLowerCase()] ?? MONTHS[name.slice(0, 3).toLowerCase()] ?? null;
}

/**
 * Parse any spreadsheet value into an absolute instant.
 * `Date` objects coming from Excel cells carry wall-clock time in their UTC
 * fields (spreadsheets have no time zone), so they are re-read as IST.
 */
export function parseDateValue(value: unknown, order: DateOrder = "DMY"): Date | null {
  if (value === null || value === undefined || value === "") return null;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return istWall(
      value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate(),
      value.getUTCHours(), value.getUTCMinutes(), value.getUTCSeconds(),
    );
  }

  if (typeof value === "number") return fromNumber(value);

  const s = String(value).trim().replace(/\s+/g, " ");
  if (!s) return null;

  // Pure numeric strings: Excel serial or Unix time.
  if (/^\d+(\.\d+)?$/.test(s)) return fromNumber(Number(s));

  // ISO 8601 with an explicit zone → absolute instant.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const t = Date.parse(s);
    return Number.isNaN(t) ? null : new Date(t);
  }

  let m = RE_YMD.exec(s);
  if (m) return istWall(+m[1], +m[2], +m[3], to24(+(m[4] ?? 0), m[7]), +(m[5] ?? 0), +(m[6] ?? 0));

  m = RE_NUM.exec(s);
  if (m) {
    let a = +m[1];
    let b = +m[2];
    // Disambiguate using impossible values first, then the configured order.
    let day: number, mon: number;
    if (a > 12 && b <= 12) [day, mon] = [a, b];
    else if (b > 12 && a <= 12) [day, mon] = [b, a];
    else if (order === "DMY") [day, mon] = [a, b];
    else [day, mon] = [b, a];
    a = day;
    b = mon;
    return istWall(+m[3], b, a, to24(+(m[4] ?? 0), m[7]), +(m[5] ?? 0), +(m[6] ?? 0));
  }

  m = RE_DMONY.exec(s);
  if (m) {
    const mo = month(m[2]);
    if (mo) return istWall(+m[3], mo, +m[1], to24(+(m[4] ?? 0), m[7]), +(m[5] ?? 0), +(m[6] ?? 0));
  }

  m = RE_MONDY.exec(s);
  if (m) {
    const mo = month(m[1]);
    if (mo) return istWall(+m[3], mo, +m[2], to24(+(m[4] ?? 0), m[7]), +(m[5] ?? 0), +(m[6] ?? 0));
  }

  return null;
}

function fromNumber(n: number): Date | null {
  if (!Number.isFinite(n)) return null;
  // Excel serial date (1954 … 2119)
  if (n > 20000 && n < 80000) {
    const ms = Math.round((n - 25569) * 86400000);
    const d = new Date(ms);
    return istWall(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
  }
  if (n > 1e9 && n < 5e9) return new Date(n * 1000); // unix seconds
  if (n > 1e12 && n < 5e12) return new Date(n); // unix milliseconds
  return null;
}

/** Start of the IST calendar day containing `d`, as an absolute instant. */
export function istDayStart(d: Date): Date {
  const wall = new Date(d.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate()) - IST_OFFSET_MS);
}

/** IST calendar day key YYYY-MM-DD. */
export function istDayKey(d: Date): string {
  return new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Monday-based IST week key (date of the Monday, YYYY-MM-DD). */
export function istWeekKey(d: Date): string {
  const wall = new Date(d.getTime() + IST_OFFSET_MS);
  const dow = (wall.getUTCDay() + 6) % 7; // 0 = Monday
  const monday = new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate() - dow));
  return monday.toISOString().slice(0, 10);
}

/** Parse YYYY-MM-DD (from a date input) as the start of that IST day. */
export function parseIsoDay(s: string | null | undefined): Date | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split("-").map(Number);
  return istWall(y, m, d);
}

export const DAY_MS = 86400000;

export function daysBetween(a: Date, b: Date): number {
  return Math.floor((istDayStart(b).getTime() - istDayStart(a).getTime()) / DAY_MS);
}
