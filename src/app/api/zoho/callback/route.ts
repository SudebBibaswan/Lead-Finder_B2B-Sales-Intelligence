import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { exchangeZohoCode } from "@/lib/integrations/crm";
import { appUrl } from "@/lib/integrations/google";
export async function GET(req: Request) {
  const url = new URL(req.url);
  const state = (await cookies()).get("z_state")?.value;
  if (!state || state !== url.searchParams.get("state")) return NextResponse.redirect(`${appUrl()}/settings?zoho=state_mismatch`);
  const code = url.searchParams.get("code");
  if (!code) return NextResponse.redirect(`${appUrl()}/settings?zoho=${encodeURIComponent(url.searchParams.get("error") || "denied")}`);
  try {
    // Zoho tells us which regional accounts server the user belongs to
    await exchangeZohoCode(code, url.searchParams.get("accounts-server"));
    return NextResponse.redirect(`${appUrl()}/settings?zoho=connected`);
  } catch (e) {
    return NextResponse.redirect(`${appUrl()}/settings?zoho=${encodeURIComponent(String(e).slice(0, 120))}`);
  }
}
