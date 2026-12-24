"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus } from "lucide-react";
import { Button, post, toast } from "@/components/client";

export function AddDomains() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const n = text.split(/[\s,;]+/).filter(Boolean).length;
  return (
    <>
      <Button onClick={() => dialog.current?.showModal()}><Plus className="size-4" aria-hidden />Add domains</Button>
      <dialog ref={dialog} aria-labelledby="add-title" className="m-auto w-[min(460px,calc(100vw-32px))] rounded-[14px] bg-surface text-ink shadow-[var(--shadow-pop)]">
        <form
          className="p-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!n) { setErr("Add at least one domain, such as acme.io."); return; }
            setBusy(true); setErr(null);
            try {
              const r = await post<{ added: number }>("/api/companies", { domains: text });
              toast(`${r.added} added to the queue. Process it from Overview.`);
              setText("");
              dialog.current?.close();
              router.refresh();
            } catch (x) {
              setErr((x as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <h2 id="add-title" className="text-[17px] font-semibold">Add domains to research</h2>
          <p id="domains-hint" className="mt-1 text-muted">One per line. They skip the funding search and go straight to research and scoring.</p>
          <label htmlFor="domains" className="mt-4 mb-1 block text-[14px] font-medium">Domains</label>
          <textarea id="domains" autoFocus aria-describedby="domains-hint domains-err" aria-invalid={!!err} value={text} onChange={(e) => { setText(e.target.value); setErr(null); }} placeholder={"acme.io\nexample.com"} rows={6} className="field" />
          <p id="domains-err" role="alert" className="mt-1 text-[13px] text-stop">{err}</p>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => dialog.current?.close()}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{n > 1 ? `Add ${n} to queue` : "Add to queue"}</Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
