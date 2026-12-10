import { and, eq } from "drizzle-orm";
import { api, HttpError, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { getDb, schema } from "@/lib/server/db";
import { deleteImport } from "@/lib/server/ingest/service";

type P = { id: string };

export const GET = api<P>(null, async (_req, { dataset }, { id }) => {
  const db = await getDb();
  const [rec] = await db
    .select({
      id: schema.imports.id,
      status: schema.imports.status,
      fileName: schema.imports.fileName,
      reportType: schema.imports.reportType,
      totalRows: schema.imports.totalRows,
      importedRows: schema.imports.importedRows,
      updatedRows: schema.imports.updatedRows,
      duplicateRows: schema.imports.duplicateRows,
      invalidRows: schema.imports.invalidRows,
      reviewRows: schema.imports.reviewRows,
      blankRows: schema.imports.blankRows,
      error: schema.imports.error,
    })
    .from(schema.imports)
    .where(and(eq(schema.imports.id, id), eq(schema.imports.dataset, dataset)))
    .limit(1);
  if (!rec) throw new HttpError(404, "Import not found.");
  return json(rec);
});

export const DELETE = api<P>("data:delete", async (_req, { user, dataset }, { id }) => {
  const res = await deleteImport(dataset, id);
  await audit(user, "import.delete", { type: "import", id }, res.removed);
  return json(res);
});
