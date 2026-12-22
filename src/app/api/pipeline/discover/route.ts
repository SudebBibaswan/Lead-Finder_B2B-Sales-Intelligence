import { handler } from "@/lib/api";
import { runDiscovery } from "@/lib/pipeline/runner";
export const maxDuration = 300;
export const POST = handler(async () => runDiscovery("manual"));
