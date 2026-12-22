import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { zohoAuthUrl } from "@/lib/integrations/crm";
export async function GET() {
  if (!process.env.ZOHO_CLIENT_ID) return NextResponse.json({ error: "ZOHO_CLIENT_ID is not set" }, { status: 400 });
  const state = crypto.randomUUID();
  (await cookies()).set("z_state", state, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 600, path: "/" });
  return NextResponse.redirect(zohoAuthUrl(state));
}
