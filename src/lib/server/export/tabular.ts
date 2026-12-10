import "server-only";
import ExcelJS from "exceljs";
import Papa from "papaparse";

export interface Column<T> {
  header: string;
  value: (row: T) => string | number | boolean | Date | null | undefined;
  width?: number;
}

export interface SheetSpec<T = unknown> {
  name: string;
  columns: Column<T>[];
  rows: T[];
  note?: string;
}

/**
 * Neutralise CSV formula injection: text starting with = @ TAB CR, or with + / -
 * followed by anything other than a plain number (e.g. "+91 98765 43210" is kept).
 */
export function safeCell(v: unknown): string | number | boolean | Date | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "boolean" || v instanceof Date) return v;
  const s = String(v);
  if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && /[^0-9 .,()+-]/.test(s))) return `'${s}`;
  return s;
}

/** XLSX cells are written as typed strings, which Excel never evaluates as formulas. */
function xlsxCell(v: unknown): ExcelJS.CellValue {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "boolean" || v instanceof Date) return v;
  return String(v);
}

export async function buildXlsx<T>(sheets: SheetSpec<T>[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Investohrapher Campaign Intelligence";
  wb.created = new Date();
  for (const spec of sheets) {
    const ws = wb.addWorksheet(spec.name.slice(0, 31).replace(/[\\/?*[\]:]/g, " "));
    let r = 1;
    if (spec.note) {
      ws.getCell(1, 1).value = spec.note;
      ws.getCell(1, 1).font = { italic: true, color: { argb: "FF6B6B76" } };
      r = 3;
    }
    const header = ws.getRow(r);
    spec.columns.forEach((c, i) => {
      header.getCell(i + 1).value = c.header;
      ws.getColumn(i + 1).width = c.width ?? Math.min(Math.max(c.header.length + 4, 12), 48);
    });
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1B1C20" } };
    for (const row of spec.rows) {
      r++;
      const xr = ws.getRow(r);
      spec.columns.forEach((c, i) => {
        const v = xlsxCell(c.value(row));
        const cell = xr.getCell(i + 1);
        cell.value = v;
        if (v instanceof Date) cell.numFmt = "dd-mmm-yyyy hh:mm";
      });
    }
    const headerRow = spec.note ? 3 : 1;
    ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow, column: Math.max(spec.columns.length, 1) } };
    ws.views = [{ state: "frozen", ySplit: headerRow }];
  }
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

export function buildCsv<T>(columns: Column<T>[], rows: T[]): string {
  const data = rows.map((row) =>
    columns.map((c) => {
      const v = safeCell(c.value(row));
      if (v instanceof Date) return v.toISOString();
      return v ?? "";
    }),
  );
  // BOM so Excel opens UTF-8 correctly.
  return "﻿" + Papa.unparse({ fields: columns.map((c) => c.header), data });
}

export function downloadHeaders(fileName: string, type: "xlsx" | "csv" | "pdf"): HeadersInit {
  const mime =
    type === "xlsx"
      ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      : type === "csv"
        ? "text/csv; charset=utf-8"
        : "application/pdf";
  return {
    "Content-Type": mime,
    "Content-Disposition": `attachment; filename="${fileName.replace(/[^\w.-]+/g, "_")}"`,
    "Cache-Control": "no-store",
  };
}
