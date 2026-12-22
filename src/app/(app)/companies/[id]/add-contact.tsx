"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button, post } from "@/components/client";

const input = "w-full rounded-[7px] border border-line-strong bg-surface px-2.5 py-1.5 text-[13px] focus:border-accent focus:outline-none";

export function AddContact({ companyId, hasContact }: { companyId: string; hasContact: boolean }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ first_name: "", last_name: "", email: "", position: "", rung: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const router = useRouter();
  if (!open)
    return (
      <div className="border-t border-line px-4 py-3">
        <Button variant="ghost" onClick={() => setOpen(true)}>{hasContact ? "Use a different person" : "Add a contact yourself"}</Button>
      </div>
    );
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <form
      className="flex flex-col gap-2 border-t border-line px-4 py-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setMsg(null);
        try {
          const r = await post<{ blocked: string | null }>(`/api/companies/${companyId}/contact`, { ...f, rung: f.rung ? Number(f.rung) : undefined });
          setMsg(r.blocked ? `Saved, but blocked: ${r.blocked}` : "Saved. A draft will be written on the next queue run.");
          setOpen(false);
          router.refresh();
        } catch (err) {
          setMsg((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <input className={input} placeholder="First name" value={f.first_name} onChange={set("first_name")} aria-label="First name" />
        <input className={input} placeholder="Last name" value={f.last_name} onChange={set("last_name")} aria-label="Last name" />
      </div>
      <input className={input} type="email" required placeholder="Work email" value={f.email} onChange={set("email")} aria-label="Work email" />
      <input className={input} required placeholder="Title, e.g. Head of Security" value={f.position} onChange={set("position")} aria-label="Title" />
      <select className={input} value={f.rung} onChange={set("rung")} aria-label="Ladder rung">
        <option value="">Ladder rung (optional)</option>
        <option value="1">1 · Security / Compliance</option>
        <option value="2">2 · IT / Infrastructure</option>
        <option value="3">3 · CTO / VP Engineering</option>
        <option value="4">4 · Founder / CEO</option>
      </select>
      <p className="text-[12px] text-faint">The suppression list and Zoho CRM checks still run before anything is drafted.</p>
      <div className="flex items-center gap-2">
        <Button type="submit" variant="primary" disabled={busy}>{busy && <Loader2 className="size-3.5 animate-spin" />}Save contact</Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        {msg && <span className="text-[12px] text-muted">{msg}</span>}
      </div>
    </form>
  );
}
