import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { audit } from "@/lib/server/audit";
import { createSession, hashPassword, validatePassword } from "@/lib/server/auth";
import { errorResponse, HttpError } from "@/lib/server/api";
import { getDb, schema } from "@/lib/server/db";

const Body = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(200),
  password: z.string().max(200),
  token: z.string().max(200).optional(),
});

/** One-time creation of the first administrator. Disabled once any user exists. */
export async function POST(req: NextRequest) {
  try {
    const site = req.headers.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") throw new HttpError(403, "Blocked.");
    const body = Body.parse(await req.json().catch(() => ({})));
    const expected = process.env.SETUP_TOKEN?.trim();
    if (expected) {
      const a = Buffer.from(body.token ?? "");
      const b = Buffer.from(expected);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new HttpError(403, "Invalid setup token.");
    }
    const pwErr = validatePassword(body.password);
    if (pwErr) throw new HttpError(400, pwErr);
    const db = await getDb();
    const hash = await hashPassword(body.password);
    const user = await db.transaction(async (tx) => {
      const [{ n }] = (await tx.execute(sql`SELECT count(*)::int AS n FROM users`)).rows as { n: number }[];
      if (Number(n) > 0) throw new HttpError(409, "Setup has already been completed. Please sign in.");
      const [u] = await tx
        .insert(schema.users)
        .values({ name: body.name, email: body.email.toLowerCase(), role: "admin", passwordHash: hash })
        .returning({ id: schema.users.id, email: schema.users.email });
      return u;
    });
    await createSession(user.id);
    await audit(user, "auth.setup_admin", { type: "user", id: user.id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
