"use client";
import { Button } from "@/components/client";

export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-[520px] py-20 text-center">
      <h1 className="text-[20px] font-semibold">This page could not load</h1>
      <p className="mt-2 text-muted">Usually the database or a connected service didn&apos;t answer. Try again. If it keeps happening, check Connections in Settings.</p>
      {error.digest && <p className="mt-2 text-[13px] text-faint">Reference {error.digest}</p>}
      <div className="mt-5"><Button variant="primary" onClick={reset}>Try again</Button></div>
    </div>
  );
}
