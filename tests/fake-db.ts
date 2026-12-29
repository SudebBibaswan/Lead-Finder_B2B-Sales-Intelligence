/** A small in-memory stand-in for the Supabase client: just the calls the app makes. */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
export const store: Record<string, Row[]> = {};
let n = 0;
const KEYS: Record<string, string> = { suppression_list: "email_or_domain", app_state: "key", integrations: "provider" };
const FK: Record<string, string> = { contacts: "contact_id", companies: "company_id" };
const DEFAULTS: Record<string, () => Row> = {
  threads: () => ({ state: { reply_status: "no_reply", calendar_checked: false, times_proposed: [], rejected_times: [], reply_round: 0, meeting_status: "unscheduled", crm_logged: false, escalated: false, escalation_reason: null }, needs_attention: false }),
  messages: () => ({ processed: false }), drafts: () => ({ status: "pending", prompt_meta: {} }),
};

class Query implements PromiseLike<any> {
  private f: ((r: Row) => boolean)[] = [];
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private payload: any; private on?: string; private cols = "*"; private one = false; private lim = Infinity; private ord?: [string, boolean]; private head = false;
  constructor(private t: string) { store[t] ||= []; }
  select(c = "*", o?: any) { this.cols = c; this.head = !!o?.head; return this; }
  insert(p: any) { this.op = "insert"; this.payload = p; return this; }
  update(p: any) { this.op = "update"; this.payload = p; return this; }
  upsert(p: any, o?: any) { this.op = "upsert"; this.payload = p; this.on = o?.onConflict; return this; }
  delete() { this.op = "delete"; return this; }
  eq(k: string, v: any) { this.f.push((r) => r[k] === v); return this; }
  neq(k: string, v: any) { this.f.push((r) => r[k] !== v); return this; }
  in(k: string, v: any[]) { this.f.push((r) => v.includes(r[k])); return this; }
  not(k: string) { this.f.push((r) => r[k] != null); return this; }
  is(k: string, v: any) { this.f.push((r) => (r[k] ?? null) === v); return this; }
  like(k: string, v: string) { const re = new RegExp(`^${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*")}$`); this.f.push((r) => re.test(r[k] ?? "")); return this; }
  lte(k: string, v: any) { this.f.push((r) => r[k] != null && r[k] <= v); return this; }
  gt(k: string, v: any) { this.f.push((r) => r[k] != null && r[k] > v); return this; }
  gte(k: string, v: any) { this.f.push((r) => r[k] != null && r[k] >= v); return this; }
  lt(k: string, v: any) { this.f.push((r) => r[k] != null && r[k] < v); return this; }
  contains(k: string, v: Row) { this.f.push((r) => Object.entries(v).every(([a, b]) => r[k]?.[a] === b)); return this; }
  order(k: string, o?: any) { this.ord = [k, o?.ascending !== false]; return this; }
  limit(x: number) { this.lim = x; return this; }
  single() { this.one = true; return this; }
  maybeSingle() { this.one = true; return this; }
  private join(r: Row) {
    const out = { ...r };
    for (const [t, k] of Object.entries(FK)) if (this.cols.includes(`${t}(`)) out[t] = store[t]?.find((x) => x.id === r[k]) || null;
    return out;
  }
  private run() {
    const all = store[this.t];
    const hit = () => all.filter((r) => this.f.every((fn) => fn(r)));
    let rows: Row[];
    if (this.op === "insert" || this.op === "upsert") {
      rows = [];
      for (const p of [this.payload].flat()) {
        // The same unique indexes the real database has.
        if (this.t === "sends" && p.draft_id && all.some((r) => r.draft_id === p.draft_id)) return { data: null, error: { message: "duplicate key value violates unique constraint sends_one_per_draft" } };
        if (this.op === "insert" && this.t === "app_state" && all.some((r) => r.key === p.key)) return { data: null, error: { message: "duplicate key" } };
        if (this.op === "insert" && this.t === "messages" && p.gmail_message_id && all.some((r) => r.gmail_message_id === p.gmail_message_id)) return { data: null, error: { message: "duplicate key" } };
        const key = this.on || KEYS[this.t] || "id";
        const old = this.op === "upsert" && all.find((r) => r[key] === p[key]);
        if (old) { Object.assign(old, p); rows.push(old); continue; }
        const row = { id: `${this.t}-${++n}`, created_at: new Date().toISOString(), ...DEFAULTS[this.t]?.(), ...p };
        all.push(row); rows.push(row);
      }
    } else if (this.op === "update") { rows = hit(); rows.forEach((r) => Object.assign(r, this.payload)); }
    else if (this.op === "delete") { rows = hit(); store[this.t] = all.filter((r) => !rows.includes(r)); }
    else rows = hit();
    const count = rows.length;
    if (this.ord) { const [k, asc] = this.ord; rows = [...rows].sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (asc ? 1 : -1)); }
    rows = rows.slice(0, this.lim).map((r) => structuredClone(this.join(r)));
    return { data: this.head ? null : this.one ? rows[0] ?? null : rows, error: null, count };
  }
  then<A, B>(ok?: ((v: any) => A | PromiseLike<A>) | null, no?: ((e: any) => B | PromiseLike<B>) | null) { return Promise.resolve().then(() => this.run()).then(ok, no); }
}
export const db = () => ({ from: (t: string) => new Query(t), rpc: async () => ({ data: [], error: null }) });
export function reset() { for (const k of Object.keys(store)) delete store[k]; }
