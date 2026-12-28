import { NextResponse, type NextRequest } from "next/server";
import { LOCAL_ONLY } from "@/lib/access";

/** There is no sign-in: anyone with the link can open the app. Only the routes in LOCAL_ONLY are held back. */
export function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  // Old bookmarks and emailed links to the removed sign-in page.
  if (path === "/login" || path === "/auth/callback") return NextResponse.redirect(new URL("/", req.url));

  const ownComputer = process.env.NODE_ENV === "development" && ["localhost", "127.0.0.1"].includes(req.nextUrl.hostname);
  if (!ownComputer && LOCAL_ONLY.some((p) => path === p || path.startsWith(`${p}/`))) {
    return NextResponse.json({ error: "Settings and connected accounts can only be changed on your own computer (localhost)." }, { status: 403 });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|ico)$).*)"],
};
