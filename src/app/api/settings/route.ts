import { handler } from "@/lib/api";
import { saveSettings, getSettings, type Settings } from "@/lib/settings";
import { validZone } from "@/lib/pipeline/hours";
export const GET = handler(async () => getSettings());
export const POST = handler(async (req) => {
  const b = (await req.json()) as Partial<Settings>;
  const range = (k: keyof Settings, lo: number, hi: number, label: string) => {
    if (b[k] === undefined) return;
    const v = Number(b[k]);
    if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`${label} must be between ${lo} and ${hi}`);
  };
  range("undoSeconds", 0, 600, "Undo time");
  range("dailySendCap", 1, 500, "Daily send limit");
  range("emailMaxWords", 40, 400, "Longest email");
  range("bounceStopPercent", 1, 50, "The bounce limit");
  range("bounceMinCount", 1, 50, "The smallest number of bounces");
  range("sendHourStart", 0, 23, "The first sending hour");
  range("sendHourEnd", 1, 24, "The last sending hour");
  if (b.sendHourStart !== undefined && b.sendHourEnd !== undefined && Number(b.sendHourEnd) <= Number(b.sendHourStart)) throw new Error("Sending hours must end after they start");
  if (b.timezone !== undefined && !validZone(b.timezone)) throw new Error(`“${b.timezone}” isn't a timezone. Use a name such as Asia/Kolkata.`);
  if (b.followUpDays) b.followUpDays = b.followUpDays.map(Number).filter((x) => Number.isFinite(x) && x >= 1 && x <= 60).slice(0, 4);
  return saveSettings(b);
});
