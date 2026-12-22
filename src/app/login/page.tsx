"use client";
import { useState } from "react";
import { createBrowserClient } from "@supabase/ssr";
import { Loader2 } from "lucide-react";

export default function Login() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [err, setErr] = useState<string | null>(typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("error") : null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setState("sending"); setErr(null);
    const supabase = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
    const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: `${window.location.origin}/auth/callback` } });
    if (error) { setErr(error.message); setState("error"); } else setState("sent");
  }

  return (
    <main className="grid min-h-screen place-items-center px-5">
      <div className="w-full max-w-[380px]">
        <svg width="28" height="28" viewBox="0 0 18 18" aria-hidden><rect x="1" y="1" width="16" height="16" rx="3" fill="#172033" /><path d="M5 9.5l2.5 2.5L13 6.5" stroke="#ffe58a" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
        <h1 className="mt-4 text-[22px] font-semibold">Sign in to Outreach</h1>
        <p className="mt-1 text-muted">We&apos;ll email you a sign-in link. Only the account owner can sign in.</p>
        {state === "sent" ? (
          <p className="mt-6 rounded-md border border-go/30 bg-go-soft px-4 py-3 text-[13px] text-go">Check {email} for the sign-in link.</p>
        ) : (
          <form onSubmit={send} className="mt-6 flex flex-col gap-3">
            <label className="text-[13px] font-medium" htmlFor="email">Email</label>
            <input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="h-9 rounded-[7px] border border-line-strong bg-surface px-3 focus:border-accent focus:outline-none" autoComplete="email" />
            <button type="submit" disabled={state === "sending"} className="inline-flex h-9 items-center justify-center gap-2 rounded-[7px] bg-accent text-[13px] font-medium text-white disabled:opacity-60">
              {state === "sending" && <Loader2 className="size-4 animate-spin" />}Email me a sign-in link
            </button>
            {err && <p className="text-[13px] text-stop">{err}</p>}
          </form>
        )}
      </div>
    </main>
  );
}
