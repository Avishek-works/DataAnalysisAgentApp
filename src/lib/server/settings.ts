import "server-only";
import { eq } from "drizzle-orm";
import { DEFAULT_SETTINGS, settingsSchema, type AppSettings } from "@/lib/domain/settings";
import { getDb, schema, type DbOrTx } from "./db";

const KEY = "app";

export async function getSettings(tx?: DbOrTx): Promise<AppSettings> {
  const db = tx ?? (await getDb());
  const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, KEY)).limit(1);
  if (!row) return DEFAULT_SETTINGS;
  const parsed = settingsSchema.safeParse(row.value);
  return parsed.success ? parsed.data : { ...DEFAULT_SETTINGS, ...(settingsSchema.partial().safeParse(row.value).data ?? {}) };
}

export async function saveSettings(next: AppSettings, userId: string): Promise<void> {
  const db = await getDb();
  await db
    .insert(schema.settings)
    .values({ key: KEY, value: next, updatedBy: userId, updatedAt: new Date() })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value: next, updatedBy: userId, updatedAt: new Date() } });
}

export function aiConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY?.trim());
}
