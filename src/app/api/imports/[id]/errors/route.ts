import { and, asc, eq, ne } from "drizzle-orm";
import { api, HttpError } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { getDb, schema } from "@/lib/server/db";
import { buildCsv, buildXlsx, downloadHeaders, type Column } from "@/lib/server/export/tabular";

/** Downloadable report of every row that was not cleanly imported (invalid, review, duplicate, updated). */
export const GET = api<{ id: string }>("import:write", async (req, { user, dataset }, { id }) => {
  const db = await getDb();
  const [rec] = await db
    .select()
    .from(schema.imports)
    .where(and(eq(schema.imports.id, id), eq(schema.imports.dataset, dataset)))
    .limit(1);
  if (!rec) throw new HttpError(404, "Import not found.");
  const rows = await db
    .select()
    .from(schema.importRows)
    .where(and(eq(schema.importRows.importId, id), ne(schema.importRows.status, "imported")))
    .orderBy(asc(schema.importRows.rowNumber));

  const sourceCols = ((rec.sheets as { name: string; columns: string[] }[] | null)?.find((s) => s.name === rec.sheetName)?.columns ?? []).slice(0, 60);
  type R = (typeof rows)[number];
  const columns: Column<R>[] = [
    { header: "Row", value: (r) => r.rowNumber, width: 8 },
    { header: "Result", value: (r) => r.status, width: 12 },
    { header: "Issues", value: (r) => (r.issues ?? []).join("; "), width: 60 },
    ...sourceCols.map<Column<R>>((c) => ({
      header: c,
      value: (r) => {
        const raw = r.raw as Record<string, unknown> | null;
        const v = raw?.[c];
        return v === null || v === undefined ? null : (v as string | number | boolean);
      },
    })),
  ];
  const format = new URL(req.url).searchParams.get("format") === "csv" ? "csv" : "xlsx";
  await audit(user, "import.error_report", { type: "import", id }, { rows: rows.length, format });
  const base = `${rec.fileName.replace(/\.[^.]+$/, "")}-issues`;
  if (format === "csv") return new Response(buildCsv(columns, rows), { headers: downloadHeaders(`${base}.csv`, "csv") });
  const buf = await buildXlsx([
    {
      name: "Rows needing attention",
      note: rows.some((r) => r.raw === null) ? "Source values for older rows were removed by the data-retention policy." : undefined,
      columns,
      rows,
    },
  ]);
  return new Response(new Uint8Array(buf), { headers: downloadHeaders(`${base}.xlsx`, "xlsx") });
});
