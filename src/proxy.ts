import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/shared/constants";

/**
 * Fast redirect for signed-out visitors. This is a convenience only: every page
 * and API route validates the session against the database itself.
 */
export function proxy(request: NextRequest) {
  if (!request.cookies.has(SESSION_COOKIE)) {
    const url = new URL("/login", request.url);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|login|setup|_next/static|_next/image|favicon.ico).*)"],
};
