import { handler } from "@/lib/api";
import { tick } from "@/lib/pipeline/runner";
export const maxDuration = 300;
export const POST = handler(async () => tick(45_000));
