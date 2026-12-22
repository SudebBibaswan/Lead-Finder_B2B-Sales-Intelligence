"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, post } from "@/components/client";

export function AddDomains() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  if (!open) return <Button onClick={() => setOpen(true)}>Add domains</Button>;
  return (
    <div className="w-[340px] rounded-[10px] border border-line bg-surface p-3.5 shadow-[var(--shadow-pop)]">
      <label htmlFor="domains" className="text-[13px] font-medium">Domains to research</label>
      <textarea
        id="domains"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={"acme.io\nexample.com"}
        rows={4}
        className="mt-1.5 w-full rounded-[7px] border border-line-strong p-2 text-[13px] focus:border-accent focus:outline-none"
      />
      <p className="text-[12px] text-faint">One per line. They skip funding discovery and go straight to research.</p>
      <div className="mt-2 flex items-center justify-end gap-2">
        {msg && <span className="mr-auto text-[12px] text-muted">{msg}</span>}
        <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        <Button
          variant="primary"
          disabled={busy || !text.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              const r = await post<{ added: number }>("/api/companies", { domains: text });
              setMsg(`Added ${r.added}. Run the queue from Overview.`);
              setText("");
              router.refresh();
            } catch (e) {
              setMsg((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Add to queue
        </Button>
      </div>
    </div>
  );
}
