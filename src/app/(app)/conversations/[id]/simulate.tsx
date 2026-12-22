"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button, post } from "@/components/client";

const EXAMPLES = [
  "Sounds interesting — we're starting SOC 2 next quarter. Happy to chat, when works?",
  "Does Thursday at 3pm work for you?",
  "Not a priority for us right now, thanks.",
  "What does Sprinto cost for a 60-person team?",
];

export function Simulate({ threadId }: { threadId: string }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  return (
    <section className="rounded-[10px] border border-dashed border-line-strong bg-surface/70 px-4 py-3.5">
      <h2 className="text-[13px] font-semibold">Test the agent with a pretend reply</h2>
      <p className="mt-0.5 text-[12px] text-muted">Runs the real agent on text you type. Nothing is emailed until you approve its draft in Review.</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {EXAMPLES.map((e) => (
          <button key={e} onClick={() => setText(e)} className="rounded-full border border-line-strong px-2 py-0.5 text-left text-[12px] text-muted hover:text-ink">{e.slice(0, 34)}…</button>
        ))}
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} aria-label="Pretend reply" className="mt-2 w-full rounded-[7px] border border-line-strong bg-surface p-2.5 text-[13px] focus:border-accent focus:outline-none" placeholder="Type what the prospect says" />
      <div className="mt-2 flex items-center gap-2">
        <Button
          variant="primary"
          disabled={busy || !text.trim()}
          onClick={async () => {
            setBusy(true); setMsg(null);
            try {
              const r = await post<{ outcome: string }>(`/api/threads/${threadId}/simulate`, { body: text });
              setMsg(`Agent outcome: ${r.outcome.replace("_", " ")}`);
              setText("");
              router.refresh();
            } catch (e) {
              setMsg((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy && <Loader2 className="size-3.5 animate-spin" />}Run agent
        </Button>
        {msg && <span className="text-[12px] text-muted">{msg}</span>}
      </div>
    </section>
  );
}
