"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button, post, toast } from "@/components/client";

const EXAMPLES = [
  ["Interested", "Sounds interesting — we're starting SOC 2 next quarter. Happy to chat, when works?"],
  ["Picks a time", "Does Thursday at 3pm work for you?"],
  ["Not now", "Not a priority for us right now, thanks."],
  ["Asks the price", "What does Sprinto cost for a 60-person team?"],
];

export function Simulate({ threadId }: { threadId: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  return (
    <form
      className="rounded-[12px] border border-line bg-surface px-4 py-4 md:px-5"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setErr(null);
        try {
          const r = await post<{ outcome: string }>(`/api/threads/${threadId}/simulate`, { body: text });
          toast(`Agent finished: ${r.outcome.replace(/_/g, " ")}`);
          setText("");
          router.refresh();
        } catch (x) {
          setErr((x as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 className="text-[15px] font-semibold"><label htmlFor="pretend">Paste or pretend a reply</label></h2>
      <p id="pretend-hint" className="mt-0.5 text-muted">Runs the real agent on this text. Nothing is emailed until you approve its draft in Review.</p>
      <textarea id="pretend" aria-describedby="pretend-hint" value={text} onChange={(e) => setText(e.target.value)} rows={3} className="field mt-3" placeholder="What the prospect wrote" />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-[13px] text-muted">Try:</span>
        {EXAMPLES.map(([label, full]) => (
          <button key={label} type="button" onClick={() => setText(full)} className="h-8 rounded-full border border-line-strong px-3 text-[13px] text-muted transition-colors duration-150 hover:border-faint hover:text-ink max-md:h-10">{label}</button>
        ))}
        <Button type="submit" variant="primary" className="ml-auto" disabled={busy || !text.trim()}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}Run agent</Button>
      </div>
      {err && <p role="alert" className="mt-2 text-stop">{err}</p>}
    </form>
  );
}
