import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { audit } from "@/lib/server/audit";
import { authenticate, clientIp, createSession, isLockedOut } from "@/lib/server/auth";
import { errorResponse } from "@/lib/server/api";

const Body = z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) });

export async function POST(req: NextRequest) {
  try {
    const site = req.headers.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") return NextResponse.json({ error: "Blocked." }, { status: 403 });
    const { email, password } = Body.parse(await req.json().catch(() => ({})));
    const ip = await clientIp();
    const locked = isLockedOut(email, ip);
    if (locked) return NextResponse.json({ error: `Too many attempts. Try again in ${locked} minutes.` }, { status: 429 });
    const user = await authenticate(email, password);
    if (!user) {
      await audit(null, "auth.login_failed", { type: "user" }, { email: email.toLowerCase() });
      return NextResponse.json({ error: "Incorrect email or password." }, { status: 401 });
    }
    await createSession(user.id);
    await audit(user, "auth.login", { type: "user", id: user.id });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return errorResponse(err);
  }
}
