import "server-only";
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(process.env.STORAGE_DIR || "./storage");
const UPLOADS = path.join(ROOT, "uploads");

export const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_MB ?? 25) * 1024 * 1024;
export const ALLOWED_EXTENSIONS = [".xlsx", ".csv", ".xls"] as const;

/** Store an uploaded file under a server-generated name (never the user-supplied one). */
export async function storeUpload(importId: string, ext: string, data: Buffer): Promise<string> {
  await fs.mkdir(UPLOADS, { recursive: true });
  const rel = path.join("uploads", `${importId}${ext}`);
  await fs.writeFile(path.join(ROOT, rel), data, { mode: 0o600 });
  return rel;
}

function safeResolve(rel: string): string {
  const full = path.resolve(ROOT, rel);
  if (!full.startsWith(ROOT + path.sep)) throw new Error("Invalid storage path");
  return full;
}

export async function readUpload(rel: string): Promise<Buffer> {
  return fs.readFile(safeResolve(rel));
}

export async function deleteUpload(rel: string | null | undefined): Promise<void> {
  if (!rel) return;
  await fs.rm(safeResolve(rel), { force: true });
}

/** Sniff file content so a renamed executable or HTML page is not parsed as a spreadsheet. */
export function sniffFileType(buf: Buffer, ext: string): "xlsx" | "xls" | "csv" | null {
  if (buf.length < 4) return null;
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
  const isOle = buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  if (ext === ".xlsx") return isZip ? "xlsx" : null;
  if (ext === ".xls") return isOle ? "xls" : isZip ? "xlsx" : null;
  if (ext === ".csv") {
    if (isZip || isOle) return null;
    const head = buf.subarray(0, 4096);
    // UTF-16 BOMs are accepted; otherwise reject binary content (NUL bytes).
    const utf16 = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff);
    if (!utf16 && head.includes(0x00)) return null;
    const text = head.toString("utf8").toLowerCase();
    if (/<(html|script|!doctype)/.test(text)) return null;
    return "csv";
  }
  return null;
}
