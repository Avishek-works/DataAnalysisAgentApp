import { api, HttpError, json, requireLive } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { analyzeUpload } from "@/lib/server/ingest/service";
import { MAX_UPLOAD_BYTES } from "@/lib/server/storage";

/** Step 1 of the import wizard: upload, detect report type, propose mapping, preview. */
export const POST = api("import:write", async (req, { user, dataset }) => {
  requireLive(dataset, "Importing files");
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_UPLOAD_BYTES + 1024 * 64) throw new HttpError(413, "File is too large.");
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string") throw new HttpError(400, "Choose a file to upload.");
  const buf = Buffer.from(await file.arrayBuffer());
  const analysis = await analyzeUpload(dataset, user.id, file.name, buf);
  await audit(user, "import.upload", { type: "import", id: analysis.importId }, {
    fileName: analysis.fileName,
    size: buf.length,
    detected: analysis.reportType,
  });
  return json(analysis);
});
