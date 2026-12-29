"use client";
import { Undo2 } from "lucide-react";
import { ActionButton, Button } from "@/components/client";
import { sendTime, useOutbox } from "@/components/outbox";
import { Panel, Pill } from "@/components/ui";

/** Approved emails that haven't left yet, and the rare one nobody can be sure about. */
export function Waiting() {
  const { items, timezone, undo, busy, pause } = useOutbox();
  const unsure = items.filter((i) => i.status === "failed"), waiting = items.filter((i) => i.status !== "failed");
  if (!items.length) return null;
  return (
    <div className="mb-5 flex flex-col gap-5">
      {unsure.length > 0 && (
        <Panel title="Check your Sent folder" aside={<span className="text-muted">Gmail didn&apos;t confirm these. They are never sent again by themselves.</span>}>
          <ul>{unsure.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-4 py-3 md:px-5">
              <span className="min-w-0 flex-[1_1_280px]"><span className="font-medium">{i.company}</span> <span className="text-muted [overflow-wrap:anywhere]">{i.subject}</span>{i.note && <span className="block text-[13px] text-stop">{i.note}</span>}</span>
              <ActionButton url={`/api/drafts/${i.id}/settle`} body={{ sent: true }} done="Marked as sent">It was sent</ActionButton>
              <ActionButton url={`/api/drafts/${i.id}/settle`} body={{ sent: false }} variant="ghost" done="Back in Review" confirm={`Put the email to ${i.company} back in Review? Only do this if it isn't in your Sent folder, or they could get it twice.`}>It wasn&apos;t, put it back</ActionButton>
            </li>
          ))}</ul>
        </Panel>
      )}
      {waiting.length > 0 && (
        <Panel title={`Waiting to go out (${waiting.length})`}>
          <ul>{waiting.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-4 py-3 md:px-5">
              <span className="min-w-0 flex-[1_1_280px]"><span className="font-medium">{i.company}</span> <span className="text-muted [overflow-wrap:anywhere]">{i.subject}</span>{i.note && !pause.paused && <span className="block text-[13px] text-muted">{i.note}</span>}</span>
              {i.status === "sending" ? <Pill tone="accent">Sending</Pill> : pause.paused ? <Pill tone="stop">Paused</Pill> : i.sendAt && <span className="tabular text-[13px] text-muted">{sendTime(i.sendAt, timezone)}</span>}
              {i.status === "approved" && <Button disabled={busy === i.id} onClick={() => undo(i.id)}><Undo2 className="size-4" aria-hidden />Undo</Button>}
            </li>
          ))}</ul>
        </Panel>
      )}
    </div>
  );
}
