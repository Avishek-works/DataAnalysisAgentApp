import "server-only";
import ExcelJS from "exceljs";
import Papa from "papaparse";
import { detectHeaderRow } from "@/lib/domain/mapping";
import { HttpError } from "../api";

export interface RawSheet {
  name: string;
  rows: unknown[][];
}

export interface SheetTable {
  name: string;
  headerRow: number; // 0-based index in the sheet grid
  columns: string[];
  records: { rowNumber: number; values: Record<string, unknown> }[];
  blankRows: number;
}

const MAX_ROWS = 250_000;

function cellValue(v: ExcelJS.CellValue): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    if ("richText" in v && Array.isArray(v.richText)) return v.richText.map((r) => r.text).join("");
    if ("formula" in v || "sharedFormula" in v) return cellValue((v as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue);
    if ("hyperlink" in v) {
      const h = v as ExcelJS.CellHyperlinkValue;
      const text = typeof h.text === "string" ? h.text : null;
      return text && !/^https?:/i.test(h.hyperlink) ? text : h.hyperlink || text;
    }
    if ("error" in v) return null;
  }
  return v;
}

async function parseXlsx(buf: Buffer): Promise<RawSheet[]> {
  const wb = new ExcelJS.Workbook();
  try {
    // In-memory load (no extraction to disk).
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new HttpError(422, "The file could not be read as an Excel workbook. Re-save it as .xlsx or CSV and try again.");
  }
  const sheets: RawSheet[] = [];
  wb.eachSheet((ws) => {
    if (ws.state && ws.state !== "visible" && ws.rowCount === 0) return;
    const rows: unknown[][] = [];
    const cols = ws.columnCount;
    ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      if (rowNumber > MAX_ROWS + 20) return;
      const out: unknown[] = [];
      for (let c = 1; c <= cols; c++) out.push(cellValue(row.getCell(c).value));
      rows[rowNumber - 1] = out;
    });
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    sheets.push({ name: ws.name, rows });
  });
  return sheets;
}

function decodeText(buf: Buffer): string {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString("utf8");
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf.subarray(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder("utf-16be").decode(buf.subarray(2));
  const utf8 = buf.toString("utf8");
  const bad = (utf8.match(/�/g) ?? []).length;
  return bad > 5 ? new TextDecoder("windows-1252").decode(buf) : utf8;
}

function parseCsv(buf: Buffer): RawSheet[] {
  const text = decodeText(buf);
  const res = Papa.parse<string[]>(text, { skipEmptyLines: false, dynamicTyping: false });
  if (res.errors.length && !res.data.length) {
    throw new HttpError(422, "The CSV file could not be parsed. Check that it is a comma/semicolon separated text file.");
  }
  return [{ name: "CSV", rows: res.data.slice(0, MAX_ROWS + 20) }];
}

export async function parseWorkbook(buf: Buffer, kind: "xlsx" | "xls" | "csv"): Promise<RawSheet[]> {
  if (kind === "xls") {
    throw new HttpError(
      422,
      "Legacy .xls (Excel 97-2003) files are not supported. Open the file in Excel or Google Sheets and save it as .xlsx or CSV.",
    );
  }
  const sheets = kind === "csv" ? parseCsv(buf) : await parseXlsx(buf);
  const nonEmpty = sheets.filter((s) => s.rows.some((r) => r.some((c) => c !== null && c !== undefined && String(c).trim() !== "")));
  if (!nonEmpty.length) throw new HttpError(422, "The file contains no data.");
  return nonEmpty;
}

function isBlank(c: unknown) {
  return c === null || c === undefined || (typeof c === "string" && c.trim() === "");
}

export function toTable(sheet: RawSheet, headerRow?: number): SheetTable {
  const hr = headerRow ?? detectHeaderRow(sheet.rows);
  const header = sheet.rows[hr] ?? [];
  const width = Math.max(header.length, ...sheet.rows.slice(hr + 1, hr + 200).map((r) => r.length));
  const seen = new Map<string, number>();
  const columns: string[] = [];
  for (let i = 0; i < width; i++) {
    let name = isBlank(header[i]) ? `Column ${i + 1}` : String(header[i]).replace(/\s+/g, " ").trim();
    const n = seen.get(name.toLowerCase()) ?? 0;
    seen.set(name.toLowerCase(), n + 1);
    if (n > 0) name = `${name} (${n + 1})`;
    columns.push(name);
  }
  const records: SheetTable["records"] = [];
  let blankRows = 0;
  for (let r = hr + 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r] ?? [];
    if (row.every(isBlank)) {
      blankRows++;
      continue;
    }
    const values: Record<string, unknown> = {};
    columns.forEach((c, i) => {
      const v = row[i];
      values[c] = isBlank(v) ? null : v;
    });
    records.push({ rowNumber: r + 1, values });
    if (records.length >= MAX_ROWS) break;
  }
  // trailing blank rows are formatting artefacts, not records
  return { name: sheet.name, headerRow: hr, columns, records, blankRows };
}

/** JSON-safe copy of a source row for audit storage and previews. */
export function serializeRaw(values: Record<string, unknown>): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(values)) {
    if (v instanceof Date) out[k] = v.toISOString();
    else if (v === null || v === undefined) out[k] = null;
    else if (typeof v === "number" || typeof v === "boolean") out[k] = v;
    else out[k] = String(v).slice(0, 2000);
  }
  return out;
}
