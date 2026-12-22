import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { googleAuthUrl } from "@/lib/integrations/google";
export async function GET() {
  if (!process.env.GOOGLE_CLIENT_ID) return NextResponse.json({ error: "GOOGLE_CLIENT_ID is not set" }, { status: 400 });
  const state = crypto.randomUUID();
  (await cookies()).set("g_state", state, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 600, path: "/" });
  return NextResponse.redirect(googleAuthUrl(state));
}
