import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { LOCAL_ONLY, OPEN_ACCESS } from "@/lib/access";

const PUBLIC = ["/auth/callback", "/api/cron"];

export async function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (PUBLIC.some((p) => path.startsWith(p))) return NextResponse.next();

  // Local development on your own machine: no sign-in, and settings can be changed.
  if (process.env.NODE_ENV === "development" && ["localhost", "127.0.0.1"].includes(req.nextUrl.hostname)) {
    return path === "/login" ? NextResponse.redirect(new URL("/", req.url)) : NextResponse.next();
  }

  if (OPEN_ACCESS) {
    if (path === "/login") return NextResponse.redirect(new URL("/", req.url));
    if (LOCAL_ONLY.some((p) => path === p || path.startsWith(`${p}/`))) {
      return NextResponse.json({ error: "Settings and connected accounts can only be changed on your own computer (localhost)." }, { status: 403 });
    }
    return NextResponse.next();
  }

  if (path === "/login") return NextResponse.next();
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return path.startsWith("/api") ? NextResponse.json({ error: "Supabase is not configured" }, { status: 500 }) : NextResponse.redirect(new URL("/login?setup=1", req.url));
  }

  let res = NextResponse.next({ request: req });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => req.cookies.set(name, value));
        res = NextResponse.next({ request: req });
        list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
      },
    },
  });
  const { data: { user } } = await supabase.auth.getUser();
  const allowed = (process.env.ALLOWED_EMAIL || "").toLowerCase().split(",").map((s) => s.trim());
  const ok = !!user?.email && allowed.includes(user.email.toLowerCase());
  if (!ok) {
    if (path.startsWith("/api")) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    return NextResponse.redirect(new URL("/login", req.url));
  }
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|ico)$).*)"],
};
