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
    <main className="grid min-h-dvh place-items-center px-5">
      <div className="w-full max-w-[380px]">
        <svg width="36" height="36" viewBox="0 0 26 26" aria-hidden><rect width="26" height="26" rx="7" className="fill-accent" /><rect x="6" y="14.5" width="14" height="5" rx="1" className="fill-[#ffd873]" /><path d="M6 11h14M6 7h9" className="stroke-on-accent" strokeWidth="2" strokeLinecap="round" /></svg>
        <h1 className="mt-4 text-[24px] leading-8 font-semibold">Sign in to Outreach</h1>
        <p className="mt-1 text-muted">We&apos;ll email you a sign-in link. Only the account owner can sign in.</p>
        {state === "sent" ? (
          <p role="status" className="mt-6 rounded-[10px] border border-go/25 bg-go-soft px-4 py-3 text-go">Check {email} for the sign-in link.</p>
        ) : (
          <form onSubmit={send} className="mt-6 flex flex-col gap-3">
            <label className="font-medium" htmlFor="email">Email</label>
            <input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="field !min-h-11" autoComplete="email" />
            <button type="submit" disabled={state === "sending"} className="inline-flex h-11 items-center justify-center gap-2 rounded-[8px] bg-accent font-medium text-on-accent transition-colors duration-150 hover:bg-accent-hover disabled:opacity-60">
              {state === "sending" && <Loader2 className="size-4 animate-spin" />}Email me a sign-in link
            </button>
            {err && <p role="alert" className="text-stop">{err}</p>}
          </form>
        )}
      </div>
    </main>
  );
}
