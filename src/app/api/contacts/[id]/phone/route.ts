import { and, eq } from "drizzle-orm";
import { api, HttpError, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { getDb, schema } from "@/lib/server/db";
import { formatPhone } from "@/lib/shared/format";

/** Reveal a full mobile number. Every reveal is audit-logged. */
export const GET = api<{ id: string }>("phone:reveal", async (_req, { user, dataset }, { id }) => {
  const db = await getDb();
  const [c] = await db
    .select({ phoneKey: schema.contacts.phoneKey, phoneOriginal: schema.contacts.phoneOriginal, optedOut: schema.contacts.optedOut })
    .from(schema.contacts)
    .where(and(eq(schema.contacts.id, id), eq(schema.contacts.dataset, dataset)))
    .limit(1);
  if (!c) throw new HttpError(404, "Contact not found.");
  await audit(user, "contact.phone_reveal", { type: "contact", id });
  return json({ phone: formatPhone(c.phoneKey), original: c.phoneOriginal, optedOut: c.optedOut }, { headers: { "Cache-Control": "no-store" } });
});
