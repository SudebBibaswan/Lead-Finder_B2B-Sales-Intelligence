import { Check } from "lucide-react";
import { setupStages } from "@/lib/setup";
import { LinkButton, PageHeader, Panel, cx } from "@/components/ui";

export const metadata = { title: "Setup" };

export default async function Setup() {
  const stages = await setupStages();
  const must = stages.flatMap((s) => s.steps).filter((s) => !s.optional);
  const left = must.filter((s) => !s.done).length;
  const next = must.find((s) => !s.done)?.key;
  return (
    <>
      <PageHeader title="Setup" sub={left ? `${must.length - left} of ${must.length} steps done. Each one ticks itself when the app sees it working. You can stop after part 2 and keep testing on yourself.` : "Everything is set up."} />
      <div className="flex max-w-[860px] flex-col gap-5">
        {stages.map((st) => (
          <Panel key={st.title} title={st.title} aside={<span className="tabular text-muted">{st.steps.filter((s) => s.done).length} of {st.steps.length} done</span>}>
            <ol>
              {st.steps.map((s) => (
                <li key={s.key} aria-current={s.key === next ? "step" : undefined} className={cx("flex flex-wrap items-start gap-x-3 gap-y-2 border-t border-line px-4 py-3.5 md:px-5", s.key === next && "bg-accent-soft")}>
                  <span className={cx("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2", s.done ? "border-go bg-go text-surface" : "border-line-strong bg-surface")}>{s.done && <Check className="size-3" strokeWidth={3.5} aria-hidden />}<span className="sr-only">{s.done ? "Done" : "To do"}</span></span>
                  <div className="min-w-0 flex-[1_1_300px]">
                    <p className="font-medium">{s.title}{s.optional && <span className="font-normal text-muted"> (optional)</span>}</p>
                    <p className="text-[13px] text-muted">{s.why}</p>
                    {!s.done && <p className="mt-1 text-[13px] text-ink-2 [overflow-wrap:anywhere]">{s.how}</p>}
                  </div>
                  {!s.done && s.href && <LinkButton href={s.href} primary={s.key === next}>{s.action}</LinkButton>}
                </li>
              ))}
            </ol>
          </Panel>
        ))}
      </div>
    </>
  );
}
