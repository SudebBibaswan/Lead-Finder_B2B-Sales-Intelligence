import { handler } from "@/lib/api";
import { importContacts } from "@/lib/pipeline/import";
export const maxDuration = 120;
export const POST = handler(async (req) => {
  const { csv } = (await req.json()) as { csv?: string };
  if (!csv?.trim()) throw new Error("Choose a CSV file first");
  if (csv.length > 2_000_000) throw new Error("The file is over 2 MB. Split it and import the parts.");
  return importContacts(csv);
});
