import { NextResponse } from "next/server";
// HubSpot was replaced by Zoho CRM. This file can be deleted.
export async function POST() {
  return NextResponse.json({ error: "HubSpot was replaced by Zoho CRM" }, { status: 410 });
}
