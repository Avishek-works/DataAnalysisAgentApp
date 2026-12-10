import { api, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { refresh } from "@/lib/server/mutations";

export const POST = api("settings:write", async (_req, { user, dataset }) => {
  const stats = await refresh(dataset);
  await audit(user, "data.recompute", { type: "dataset", id: dataset }, { ...stats });
  return json({ ok: true, ...stats });
});
