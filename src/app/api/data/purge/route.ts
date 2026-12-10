import { api, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { purgeExpired } from "@/lib/server/ingest/service";

/** Apply retention settings now (also runs automatically after each import). */
export const POST = api("data:delete", async (_req, { user }) => {
  const res = await purgeExpired();
  await audit(user, "data.retention_purge", { type: "data" }, res);
  return json({ ok: true, ...res });
});
