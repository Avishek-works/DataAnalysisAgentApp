import { z } from "zod";
import { ROLES } from "@/lib/shared/constants";
import { api, HttpError, json } from "@/lib/server/api";
import { audit } from "@/lib/server/audit";
import { hashPassword, validatePassword } from "@/lib/server/auth";
import { getDb, schema } from "@/lib/server/db";

const Body = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(200),
  role: z.enum(ROLES),
  password: z.string().max(200),
});

export const POST = api("users:manage", async (req, { user }) => {
  const body = Body.parse(await req.json().catch(() => ({})));
  const err = validatePassword(body.password);
  if (err) throw new HttpError(400, err);
  const db = await getDb();
  const res = await db
    .insert(schema.users)
    .values({ name: body.name, email: body.email.toLowerCase(), role: body.role, passwordHash: await hashPassword(body.password) })
    .onConflictDoNothing()
    .returning({ id: schema.users.id });
  if (!res.length) throw new HttpError(409, "A user with this email already exists.");
  await audit(user, "user.create", { type: "user", id: res[0].id }, { role: body.role });
  return json({ ok: true, id: res[0].id });
});
