import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { exchangeCode, appUrl } from "@/lib/integrations/google";
export async function GET(req: Request) {
  const url = new URL(req.url);
  const store = await cookies();
  const state = store.get("g_state")?.value;
  if (!state || state !== url.searchParams.get("state")) return NextResponse.redirect(`${appUrl()}/settings?google=state_mismatch`);
  const code = url.searchParams.get("code");
  if (!code) return NextResponse.redirect(`${appUrl()}/settings?google=${encodeURIComponent(url.searchParams.get("error") || "denied")}`);
  try {
    await exchangeCode(code);
    return NextResponse.redirect(`${appUrl()}/settings?google=connected`);
  } catch (e) {
    return NextResponse.redirect(`${appUrl()}/settings?google=${encodeURIComponent(String(e).slice(0, 120))}`);
  }
}
