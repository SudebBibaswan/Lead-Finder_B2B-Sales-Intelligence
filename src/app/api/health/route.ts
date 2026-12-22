import { handler } from "@/lib/api";
import { integrationStatus } from "@/lib/health";
export const GET = handler(async () => integrationStatus());
