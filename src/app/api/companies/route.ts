import { handler } from "@/lib/api";
import { addManual } from "@/lib/pipeline/discover";
export const POST = handler(async (req) => {
  const { domains } = (await req.json()) as { domains: string };
  const list = String(domains || "").split(/[\s,;]+/).filter(Boolean).slice(0, 100);
  return { added: await addManual(list, null) };
});
