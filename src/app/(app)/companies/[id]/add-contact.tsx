"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button, post, toast } from "@/components/client";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="mb-1 block text-[13px] font-medium">{label}</span>{children}</label>;
}

export function AddContact({ companyId, hasContact }: { companyId: string; hasContact: boolean }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ first_name: "", last_name: "", email: "", position: "", rung: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();
  if (!open)
    return (
      <div className="border-t border-line px-2 py-2 md:px-3">
        <Button variant="ghost" onClick={() => setOpen(true)}>{hasContact ? "Use a different person" : "Add a contact yourself"}</Button>
      </div>
    );
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <form
      className="flex flex-col gap-3 border-t border-line px-4 py-4 md:px-5"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true); setErr(null);
        try {
          const r = await post<{ blocked: string | null }>(`/api/companies/${companyId}/contact`, { ...f, rung: f.rung ? Number(f.rung) : undefined });
          if (r.blocked) toast(`Saved, but blocked: ${r.blocked}`, "stop");
          else toast("Contact saved. A draft is written on the next queue run.");
          setOpen(false);
          router.refresh();
        } catch (x) {
          setErr((x as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="First name"><input className="field" autoFocus autoComplete="off" value={f.first_name} onChange={set("first_name")} /></Field>
        <Field label="Last name"><input className="field" autoComplete="off" value={f.last_name} onChange={set("last_name")} /></Field>
      </div>
      <Field label="Work email"><input className="field" type="email" required autoComplete="off" value={f.email} onChange={set("email")} /></Field>
      <Field label="Job title"><input className="field" required placeholder="Head of Security" value={f.position} onChange={set("position")} /></Field>
      <Field label="Role type (optional)">
        <select className="field" value={f.rung} onChange={set("rung")}>
          <option value="">Not set</option>
          <option value="1">Security or compliance</option>
          <option value="2">IT or infrastructure</option>
          <option value="3">CTO or VP Engineering</option>
          <option value="4">Founder or CEO</option>
        </select>
      </Field>
      <p className="text-[13px] text-muted">The never-contact list and Zoho CRM checks still run before anything is drafted.</p>
      {err && <p role="alert" className="text-[13px] text-stop">{err}</p>}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}Save contact</Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}
