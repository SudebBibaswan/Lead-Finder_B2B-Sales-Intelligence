import { NextResponse } from "next/server";
import { dailyRun } from "@/lib/pipeline/runner";
export const maxDuration = 300;
export async function GET(req: Request) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await dailyRun());
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
