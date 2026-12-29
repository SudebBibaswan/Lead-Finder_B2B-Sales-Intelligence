import { handler } from "@/lib/api";
import { db } from "@/lib/db";
import { outbox } from "@/lib/pipeline/outbox";
import { getPause } from "@/lib/state";
export const dynamic = "force-dynamic";
/** What is waiting to go out. `watch` lists the ones the page showed last time, so it can say what became of them. */
export const GET = handler(async (req) => {
  const watch = (new URL(req.url).searchParams.get("watch") || "").split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 100);
  const [items, pause] = await Promise.all([outbox(), getPause()]);
  const left = watch.filter((id) => !items.some((i) => i.id === id));
  const { data } = left.length ? await db().from("drafts").select("id,status,prompt_meta").in("id", left) : { data: [] };
  return { items, pause, settled: (data || []).map((d) => ({ id: d.id, status: d.status, error: (d.prompt_meta as { send_error?: string } | null)?.send_error || null })) };
});
