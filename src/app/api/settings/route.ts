import { settingsSchema } from "@/lib/domain/settings";
import { api, HttpError, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { refresh } from "@/lib/server/mutations";
import { getSettings, saveSettings } from "@/lib/server/settings";

export const PUT = api("settings:write", async (req, { user, dataset }) => {
  const next = settingsSchema.parse(await req.json().catch(() => ({})));
  if (next.priorityMediumThreshold >= next.priorityHighThreshold)
    throw new HttpError(400, "The medium-priority threshold must be lower than the high-priority threshold.");
  const prev = await getSettings();
  await saveSettings(next, user.id);
  const changed = Object.keys(next).filter((k) => JSON.stringify(next[k as keyof typeof next]) !== JSON.stringify(prev[k as keyof typeof prev]));
  await audit(user, "settings.update", { type: "settings" }, { changed: Object.fromEntries(changed.map((k) => [k, next[k as keyof typeof next]])) });
  // Thresholds affect every dataset's segments and scores.
  await refresh("live");
  await refresh("demo");
  return json({ ok: true, changed, dataset });
});
