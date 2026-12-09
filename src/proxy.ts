import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

const PUBLIC_PATHS = ["/login", "/setup"];

/*
  First line of defence only: visitors without a session cookie are sent to
  the login page before anything renders. The cookie is not verified here.
  Real checks happen in requireUser(), next to the data.
*/
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC_PATHS.includes(pathname)) return NextResponse.next();

  if (!getSessionCookie(request)) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

// Skipped for routes that check (or need no) sign-in themselves. The app's manifest
// and icons are asked for by the phone before anyone signs in. /api/changes
// is asked every 15 seconds by every open screen, so skipping saves a run each time.
export const config = {
  matcher: [
    "/((?!api/auth|api/health|api/keep-awake|api/changes|_next/static|_next/image|favicon.ico|robots.txt|manifest.webmanifest|.*\\.(?:png|svg|ico|webp|woff2)$).*)",
  ],
};
