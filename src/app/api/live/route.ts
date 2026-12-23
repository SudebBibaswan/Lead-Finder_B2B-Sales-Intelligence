import { handler } from "@/lib/api";
import { liveSnapshot } from "@/lib/live";
export const dynamic = "force-dynamic";
export const GET = handler(async () => liveSnapshot());
