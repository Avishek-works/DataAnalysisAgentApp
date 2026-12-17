import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { can, type Dataset, type Permission } from "@/lib/shared/constants";
import { getCurrentUser, type SessionUser } from "./auth";
import { getDataset } from "./dataset";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface ApiContext {
  user: SessionUser;
  dataset: Dataset;
}

/** Reject cross-site state-changing requests (cookies are SameSite=Lax; this is defence in depth). */
function checkOrigin(req: NextRequest) {
  if (req.method === "GET" || req.method === "HEAD") return;
  const origin = req.headers.get("origin");
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") throw new HttpError(403, "Cross-site request blocked.");
  if (origin) {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    try {
      if (new URL(origin).host !== host) throw new HttpError(403, "Cross-origin request blocked.");
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(403, "Invalid origin.");
    }
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Handler<P> = (req: NextRequest, ctx: ApiContext, params: P) => Promise<Response>;

/**
 * Wrap a route handler with authentication, permission and origin checks and
 * safe error handling (internal errors never leak stack traces or data).
 */
export function api<P = Record<string, string>>(permission: Permission | null, handler: Handler<P>) {
  return async (req: NextRequest, routeCtx: { params: Promise<P> }) => {
    try {
      checkOrigin(req);
      const user = await getCurrentUser();
      if (!user) throw new HttpError(401, "Please sign in.");
      if (permission && !can(user.role, permission)) throw new HttpError(403, "You do not have permission for this action.");
      const dataset = await getDataset();
      const params = (await routeCtx?.params) ?? ({} as P);
      for (const [k, v] of Object.entries(params as Record<string, unknown>)) {
        if (/id$/i.test(k) && typeof v === "string" && !UUID_RE.test(v)) throw new HttpError(404, "Not found.");
      }
      return await handler(req, { user, dataset }, params);
    } catch (err) {
      return errorResponse(err);
    }
  };
}

export function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) return NextResponse.json({ error: err.message }, { status: err.status });
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return NextResponse.json(
      { error: `Invalid input${first ? `: ${first.path.join(".")} ${first.message}` : ""}` },
      { status: 400 },
    );
  }
  console.error("[api] unhandled error", err);
  return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}

export function json(data: unknown, init?: ResponseInit) {
  return NextResponse.json(data, init);
}

export function requireLive(dataset: Dataset, what = "This action") {
  if (dataset === "demo") throw new HttpError(409, `${what} is disabled in demo mode. Switch to live data first.`);
}
