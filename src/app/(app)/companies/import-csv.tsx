"use client";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Upload } from "lucide-react";
import { Button, post } from "@/components/client";
import { readContacts } from "@/lib/pipeline/csv";

type Done = { companies: number; people: number; skipped: { row: number; text: string }[] };
const n = (x: number, one: string, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;

function Skipped({ list }: { list: { row: number; text: string }[] }) {
  if (!list.length) return null;
  return (
    <div className="mt-3 text-[13px]">
      <p className="font-medium text-hold">{n(list.length, "row")} left out</p>
      <ul className="mt-1 max-h-32 overflow-y-auto text-muted" tabIndex={0} aria-label="Rows left out">{list.map((p, i) => <li key={i} className="[overflow-wrap:anywhere]">{p.row ? `Row ${p.row}: ` : ""}{p.text}</li>)}</ul>
    </div>
  );
}

export function ImportCsv() {
  const dialog = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const [csv, setCsv] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const read = useMemo(() => (csv.trim() ? readContacts(csv) : null), [csv]);
  const people = read?.contacts.filter((c) => c.email).length || 0;
  const open = () => { setCsv(""); setName(""); setErr(null); setDone(null); dialog.current?.showModal(); };

  async function run() {
    setBusy(true); setErr(null);
    try { setDone(await post<Done>("/api/import", { csv })); router.refresh(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <>
      <Button onClick={open}><Upload className="size-4" aria-hidden />Import CSV</Button>
      <dialog ref={dialog} aria-labelledby="import-title" className="m-auto w-[min(640px,calc(100vw-32px))] rounded-[14px] bg-surface text-ink shadow-[var(--shadow-pop)]">
        <div className="p-5">
          <h2 id="import-title" className="text-[17px] font-semibold">Import contacts from a CSV</h2>
          {done ? (
            <>
              <p className="mt-2" role="status">Added {n(done.people, "contact")} and {n(done.companies, "new company", "new companies")}. New companies are researched and scored before anything is written to them.</p>
              <Skipped list={done.skipped} />
              <div className="mt-4 flex justify-end"><Button variant="primary" onClick={() => dialog.current?.close()}>Done</Button></div>
            </>
          ) : (
            <>
              <p className="mt-1 text-muted">The first row needs column names. It understands company, website or domain, email, first name, last name, title and timezone. Nobody is emailed by importing.</p>
              <label className="mt-4 flex min-h-11 cursor-pointer items-center gap-3 rounded-[8px] border border-dashed border-line-strong px-3.5 py-2 focus-within:outline-2 focus-within:outline-accent hover:bg-paper">
                <Upload className="size-4 shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{name || "Choose a CSV file"}</span>
                <input type="file" accept=".csv,.tsv,.txt,text/csv" className="sr-only" onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setErr(null);
                  if (f.size > 2_000_000) { setErr("The file is over 2 MB. Split it and import the parts."); return; }
                  setName(f.name); setCsv(await f.text());
                  e.target.value = "";
                }} />
              </label>
              <label className="mt-3 block text-[13px] text-muted">Or paste the rows
                <textarea value={csv} onChange={(e) => { setCsv(e.target.value); setName(""); }} rows={4} placeholder={"company,domain,email,first name,title\nAcme,acme.io,sam@acme.io,Sam,CTO"} className="field mt-1 font-mono !text-[13px]" />
              </label>
              {read && read.contacts.length > 0 && (
                <div className="mt-3 overflow-x-auto rounded-[8px] border border-line" tabIndex={0} role="region" aria-label="Preview">
                  <table className="w-full text-[13px]">
                    <thead><tr>{["Company", "Name", "Email", "Title"].map((h) => <th key={h} className="px-3 py-1.5 text-left font-medium text-muted">{h}</th>)}</tr></thead>
                    <tbody>{read.contacts.slice(0, 4).map((c) => <tr key={c.row} className="border-t border-line whitespace-nowrap"><td className="px-3 py-1.5">{c.company || c.domain}</td><td className="px-3 py-1.5">{[c.first_name, c.last_name].filter(Boolean).join(" ") || "–"}</td><td className="px-3 py-1.5">{c.email || "Will be looked up"}</td><td className="px-3 py-1.5">{c.position || "–"}</td></tr>)}</tbody>
                  </table>
                  {read.contacts.length > 4 && <p className="border-t border-line px-3 py-1.5 text-[13px] text-muted">and {read.contacts.length - 4} more</p>}
                </div>
              )}
              {read && <Skipped list={read.problems} />}
              <p role="alert" className="mt-2 text-[13px] text-stop empty:hidden">{err}</p>
              <div className="mt-4 flex justify-end gap-2">
                <Button variant="ghost" onClick={() => dialog.current?.close()}>Cancel</Button>
                <Button variant="primary" disabled={busy || !read?.contacts.length} onClick={run}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{read?.contacts.length ? `Import ${people ? n(people, "contact") : n(read.contacts.length, "company", "companies")}` : "Import"}</Button>
              </div>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
