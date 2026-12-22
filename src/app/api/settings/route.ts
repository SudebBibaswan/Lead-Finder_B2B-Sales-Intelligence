import { handler } from "@/lib/api";
import { saveSettings, getSettings } from "@/lib/settings";
export const GET = handler(async () => getSettings());
export const POST = handler(async (req) => saveSettings(await req.json()));
