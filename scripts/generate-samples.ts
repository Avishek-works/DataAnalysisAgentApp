/**
 * Writes realistic, messy sample files (fictional data) to ./samples so the
 * upload → mapping → import workflow can be tried end to end:
 *   npm run samples
 */
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import Papa from "papaparse";
import { generateDemoData, type DemoTable } from "../src/lib/demo/generate";

const out = path.resolve("samples");
fs.mkdirSync(out, { recursive: true });

async function writeXlsx(t: DemoTable, file: string) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Report");
  for (const line of t.preamble ?? []) ws.addRow([line]);
  if (t.preamble?.length) ws.addRow([]);
  ws.addRow(t.columns).font = { bold: true };
  for (const r of t.rows) ws.addRow(t.columns.map((c) => r[c] ?? null));
  await wb.xlsx.writeFile(path.join(out, file));
}

function writeCsv(t: DemoTable, file: string) {
  const csv = Papa.unparse({ fields: t.columns, data: t.rows.map((r) => t.columns.map((c) => r[c] ?? "")) });
  fs.writeFileSync(path.join(out, file), "﻿" + csv, "utf8");
}

async function main() {
  const d = generateDemoData(new Date(), 777);
  await writeXlsx(d.sent, "1-whatsapp-sending-report.xlsx");
  writeCsv(d.delivery, "2-whatsapp-delivery-report.csv");
  await writeXlsx(d.registrations[0], "3-broker-registrations-previous-week.xlsx");
  await writeXlsx(d.registrations[1], "4-broker-registrations-latest-week.xlsx");
  console.log(`Sample files written to ${out}. All names and numbers are fictional.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
