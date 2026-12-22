import { NextResponse } from "next/server";
import { authClient, isAllowed } from "@/lib/supabase-auth";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  if (code) {
    const supabase = await authClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(error.message)}`, url.origin));
    if (!isAllowed(data.user?.email)) {
      await supabase.auth.signOut();
      return NextResponse.redirect(new URL("/login?error=This%20email%20is%20not%20allowed", url.origin));
    }
  }
  return NextResponse.redirect(new URL("/", url.origin));
}
