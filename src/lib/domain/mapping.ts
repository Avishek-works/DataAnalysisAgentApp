import { REPORT_TYPES, type ReportType } from "@/lib/shared/constants";
import { FIELDS, type Mapping } from "./fields";

export function normHeader(h: string): string {
  return h
    .toLowerCase()
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Similarity between a column header and a field synonym, 0..1. */
export function headerScore(header: string, synonym: string): number {
  const h = normHeader(header);
  const s = normHeader(synonym);
  if (!h || !s) return 0;
  if (h === s) return 1;
  if (h.replace(/ /g, "") === s.replace(/ /g, "")) return 0.97;
  const ht = h.split(" ");
  const st = s.split(" ");
  // all synonym tokens present in the header as whole words ("Customer Mobile No." ⊇ "mobile no")
  if (st.every((t) => ht.includes(t))) {
    const extra = ht.length - st.length;
    return Math.max(0.6, 0.9 - extra * 0.08) * (st.length > 1 ? 1 : 0.92);
  }
  if (ht.length > 1 && ht.every((t) => st.includes(t))) return 0.7;
  return 0;
}

export interface FieldMatch {
  field: string;
  column: string | null;
  confidence: number;
}

export interface MappingProposal {
  mapping: Mapping;
  matches: FieldMatch[];
  score: number;
}

/** Greedy best-first assignment of columns to fields (each column used once). */
export function proposeMapping(type: ReportType, columns: string[]): MappingProposal {
  const fields = FIELDS[type];
  const candidates: { field: string; column: string; score: number; order: number }[] = [];
  fields.forEach((f, fi) => {
    for (const col of columns) {
      let best = 0;
      for (const syn of f.synonyms) best = Math.max(best, headerScore(col, syn));
      // the field label itself is also a synonym
      best = Math.max(best, headerScore(col, f.label));
      if (best >= 0.6) candidates.push({ field: f.key, column: col, score: best, order: fi });
    }
  });
  candidates.sort((a, b) => b.score - a.score || a.order - b.order);
  const usedCols = new Set<string>();
  const mapping: Mapping = Object.fromEntries(fields.map((f) => [f.key, null]));
  const conf: Record<string, number> = {};
  for (const c of candidates) {
    if (mapping[c.field] || usedCols.has(c.column)) continue;
    mapping[c.field] = c.column;
    conf[c.field] = c.score;
    usedCols.add(c.column);
  }
  let score = 0;
  for (const f of fields) {
    if (mapping[f.key]) score += (f.signal ?? 0.25) * (conf[f.key] ?? 0) + (f.required ? 1 : 0);
    else if (f.required) score -= 2;
  }
  return {
    mapping,
    matches: fields.map((f) => ({ field: f.key, column: mapping[f.key], confidence: conf[f.key] ?? 0 })),
    score,
  };
}

const NAME_HINTS: Record<ReportType, RegExp> = {
  registration: /(regist|signup|sign[-_ ]up|broker|account|onboard|client|kyc|activation)/i,
  delivery: /(deliver|dlr|failure|failed|status[-_ ]report|receipt)/i,
  message: /(sent|send|campaign|broadcast|message|outbound|blast)/i,
};

export interface DetectionResult {
  type: ReportType;
  scores: Record<ReportType, number>;
  confident: boolean;
}

/**
 * Guess the report type from column headers (and the file name as a weak hint).
 * Registration reports are recognised by registration dates / client IDs /
 * account status; delivery reports by delivered/failed timestamps and failure
 * reasons; sending reports by templates, campaign and referral-link columns.
 */
export function detectReportType(columns: string[], fileName = ""): DetectionResult {
  const scores = {} as Record<ReportType, number>;
  for (const t of REPORT_TYPES) {
    scores[t] = proposeMapping(t, columns).score + (NAME_HINTS[t].test(fileName) ? 1.5 : 0);
  }
  // Delivery and message reports share many columns; a template/link column tips towards "message".
  const ranked = [...REPORT_TYPES].sort((a, b) => scores[b] - scores[a]);
  const confident = scores[ranked[0]] - scores[ranked[1]] >= 1;
  return { type: ranked[0], scores, confident };
}

/** Choose the most likely header row among the first rows of a sheet. */
export function detectHeaderRow(rows: unknown[][], maxScan = 15): number {
  let bestIdx = 0;
  let bestScore = -1;
  const allSynonyms = new Set<string>();
  for (const t of REPORT_TYPES) for (const f of FIELDS[t]) for (const s of f.synonyms) allSynonyms.add(normHeader(s));
  for (let i = 0; i < Math.min(rows.length, maxScan); i++) {
    const row = rows[i] ?? [];
    const cells = row.filter((c) => c !== null && c !== undefined && String(c).trim() !== "");
    if (cells.length < 2) continue;
    let score = 0;
    for (const c of cells) {
      if (typeof c !== "string") continue;
      const n = normHeader(c);
      if (allSynonyms.has(n)) score += 2;
      else if (n && n.length < 40 && !/\d{5,}/.test(n)) score += 0.3;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}
