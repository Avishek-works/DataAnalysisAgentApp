import "server-only";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { and, eq, gt, lt, sql } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { can, SESSION_COOKIE, type Permission, type Role } from "@/lib/shared/constants";
import { getDb, schema } from "./db";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

const TTL_HOURS = Number(process.env.SESSION_TTL_HOURS ?? 168);

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function hashPassword(pw: string): Promise<string> {
  return bcrypt.hash(pw, 12);
}

export function validatePassword(pw: string): string | null {
  if (pw.length < 10) return "Password must be at least 10 characters.";
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "Password must contain letters and numbers.";
  return null;
}

/**
 * Client IP for audit/throttling. Forwarding headers are client-controlled, so they
 * are only trusted when the app runs behind a proxy you configure (TRUST_PROXY=true);
 * then the right-most hop (added by that proxy) is used.
 */
export async function clientIp(): Promise<string | null> {
  if (process.env.TRUST_PROXY !== "true") return null;
  const h = await headers();
  const xff = h.get("x-forwarded-for");
  if (xff) return xff.split(",").map((x) => x.trim()).filter(Boolean).pop() ?? null;
  return h.get("x-real-ip");
}

// ---------------------------------------------------------------------------
// Login throttling (per email + IP, in-process)
// ---------------------------------------------------------------------------
type Attempt = { count: number; first: number; lockedUntil?: number };
const g = globalThis as typeof globalThis & { __iaLoginAttempts?: Map<string, Attempt> };
const attempts = (g.__iaLoginAttempts ??= new Map());
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 5;

function throttleKey(email: string, ip: string | null) {
  return `${email.toLowerCase()}|${ip ?? "?"}`;
}

export function isLockedOut(email: string, ip: string | null): number {
  // Per email+IP, and per email alone (a larger budget) so spoofed IPs cannot bypass the limit.
  for (const k of [throttleKey(email, ip), `email:${email.toLowerCase()}`]) {
    const a = attempts.get(k);
    if (a?.lockedUntil && a.lockedUntil > Date.now()) return Math.ceil((a.lockedUntil - Date.now()) / 60000);
  }
  return 0;
}

function recordFailure(email: string, ip: string | null) {
  bump(throttleKey(email, ip), MAX_FAILURES);
  bump(`email:${email.toLowerCase()}`, MAX_FAILURES * 3);
}

function bump(k: string, max: number) {
  const now = Date.now();
  const a = attempts.get(k);
  if (!a || now - a.first > WINDOW_MS) {
    attempts.set(k, { count: 1, first: now });
    return;
  }
  a.count++;
  if (a.count >= max) a.lockedUntil = now + WINDOW_MS;
}

// ---------------------------------------------------------------------------

let dummy: string | null = null;
function dummyHash(): string {
  return (dummy ??= bcrypt.hashSync("timing-equaliser-not-a-password", 12));
}

export async function authenticate(email: string, password: string): Promise<SessionUser | null> {
  const ip = await clientIp();
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email.toLowerCase().trim())).limit(1);
  // Always run bcrypt to keep timing similar for unknown users.
  const ok = await bcrypt.compare(password, u?.passwordHash ?? dummyHash());
  if (!u || !ok || !u.active) {
    recordFailure(email, ip);
    return null;
  }
  attempts.delete(throttleKey(email, ip));
  attempts.delete(`email:${email.toLowerCase()}`);
  return { id: u.id, email: u.email, name: u.name, role: u.role as Role };
}

export async function createSession(userId: string): Promise<void> {
  const db = await getDb();
  const token = crypto.randomBytes(32).toString("base64url");
  const h = await headers();
  const expiresAt = new Date(Date.now() + TTL_HOURS * 3600 * 1000);
  await db.insert(schema.sessions).values({
    id: hashToken(token),
    userId,
    expiresAt,
    ip: await clientIp(),
    userAgent: h.get("user-agent")?.slice(0, 300) ?? null,
  });
  await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, userId));
  // Opportunistic clean-up of expired sessions.
  await db.delete(schema.sessions).where(lt(schema.sessions.expiresAt, new Date()));
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    const db = await getDb();
    await db.delete(schema.sessions).where(eq(schema.sessions.id, hashToken(token)));
  }
  jar.delete(SESSION_COOKIE);
}

/** The signed-in user for this request (memoised per request). */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const rows = await db
    .select({
      id: schema.users.id,
      email: schema.users.email,
      name: schema.users.name,
      role: schema.users.role,
      active: schema.users.active,
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(and(eq(schema.sessions.id, hashToken(token)), gt(schema.sessions.expiresAt, new Date())))
    .limit(1);
  const u = rows[0];
  if (!u || !u.active) return null;
  return { id: u.id, email: u.email, name: u.name, role: u.role as Role };
});

/** For server components / pages: redirect to login when signed out. */
export async function requirePageUser(permission?: Permission): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (permission && !can(user.role, permission)) redirect("/?denied=1");
  return user;
}

export async function userCount(): Promise<number> {
  const db = await getDb();
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.users);
  return r?.n ?? 0;
}
