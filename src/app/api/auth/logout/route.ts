import { NextResponse } from "next/server";
import { audit } from "@/lib/server/audit";
import { destroySession, getCurrentUser } from "@/lib/server/auth";

export async function POST() {
  const user = await getCurrentUser();
  await destroySession();
  if (user) await audit(user, "auth.logout", { type: "user", id: user.id });
  return NextResponse.json({ ok: true });
}
