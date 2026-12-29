"use client";
import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import clsx from "clsx";

type Choice = "system" | "light" | "dark";
const OPTIONS = [["system", "Match computer", Monitor], ["light", "Light", Sun], ["dark", "Dark", Moon]] as const;
const query = "(prefers-color-scheme: dark)";
const read = (): Choice => { try { const t = localStorage.getItem("theme"); return t === "dark" || t === "light" ? t : "system"; } catch { return "system"; } };
const apply = (c: Choice) => {
  if (c === "dark" || (c === "system" && matchMedia(query).matches)) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme;
};

/** Follows the computer unless you pick one. */
export function ThemePicker({ big }: { big?: boolean }) {
  const [choice, setChoice] = useState<Choice>("system");
  useEffect(() => {
    setChoice(read());
    const m = matchMedia(query);
    const onChange = () => { const c = read(); setChoice(c); apply(c); };
    m.addEventListener("change", onChange);
    window.addEventListener("storage", onChange); // another tab changed it
    return () => { m.removeEventListener("change", onChange); window.removeEventListener("storage", onChange); };
  }, []);
  return (
    <div role="group" aria-label="Theme" className="flex gap-0.5 rounded-[8px] bg-sunken p-0.5">
      {OPTIONS.map(([k, label, Icon]) => (
        <button key={k} aria-label={label} title={label} aria-pressed={choice === k}
          onClick={() => {
            setChoice(k);
            try { if (k === "system") localStorage.removeItem("theme"); else localStorage.setItem("theme", k); } catch { /* private window: applies until reload */ }
            apply(k);
          }}
          className={clsx("grid flex-1 place-items-center rounded-[6px] transition-colors duration-150", big ? "h-11" : "h-7", choice === k ? "bg-surface text-ink shadow-[var(--shadow-card)]" : "text-muted hover:text-ink")}>
          <Icon className="size-4" strokeWidth={1.8} aria-hidden />
        </button>
      ))}
    </div>
  );
}
