import "server-only";
import { logged, httpError, withRetry, PermanentError } from "../log";

const BASE = "https://generativelanguage.googleapis.com/v1beta";
export const FAST_MODEL = process.env.GEMINI_MODEL_FAST || "gemini-3.5-flash-lite";
export const SMART_MODEL = process.env.GEMINI_MODEL_SMART || "gemini-3.8-flash";
const EMBED_MODELS = (process.env.GEMINI_EMBED_MODEL || "gemini-embedding-2,gemini-embedding-001").split(",").map((m) => m.trim()).filter(Boolean);

function key() {
  const k = process.env.GEMINI_API_KEY;
  if (!k) throw new Error("GEMINI_API_KEY is not set.");
  return k;
}

type Ctx = { companyId?: string | null; threadId?: string | null };

/** Calls Gemini and returns parsed JSON. The prompt must describe the JSON shape. */
const FALLBACK_MODELS = (process.env.GEMINI_MODEL_FALLBACKS || "gemini-3.5-flash,gemini-3.5-flash-lite").split(",").map((m) => m.trim()).filter(Boolean);

type Opts = {
  system: string;
  prompt: string;
  model?: string;
  temperature?: number;
  ctx?: Ctx;
  tag?: string;
  /** Live replies: light model first, and the next model joins in after a few seconds. */
  fast?: boolean;
};

/**
 * Works down a list of models. The next one starts when the current one fails, or joins in when it is slow,
 * and the first answer wins. So one overloaded or hanging model can't block a reply or a draft.
 */
export async function geminiJSON<T>(opts: Opts): Promise<T> {
  const first = opts.model || FAST_MODEL;
  const chain = opts.fast
    ? [FAST_MODEL, FAST_MODEL, ...FALLBACK_MODELS.filter((m) => m !== FAST_MODEL), SMART_MODEL, FAST_MODEL]
    : [first, ...FALLBACK_MODELS.filter((m) => m !== first), first, FAST_MODEL];
  const joinAfter = opts.fast ? 3_500 : 15_000;
  return new Promise<T>((resolve, reject) => {
    let next = 0, running = 0, done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (fn: () => void) => { if (!done) { done = true; clearTimeout(timer); fn(); } };
    const start = () => {
      clearTimeout(timer);
      if (done || next >= chain.length) return;
      const model = chain[next++];
      running++;
      if (next < chain.length) timer = setTimeout(start, joinAfter);
      geminiOnce<T>({ ...opts, model }, next).then(
        (v) => finish(() => resolve(v)),
        (e) => {
          running--;
          if (done) return;
          // A bad key or bad request fails the same way on every model. A retired model doesn't.
          if (e instanceof PermanentError && !/404|no longer available|not found/i.test(String(e))) return finish(() => reject(e));
          if (next < chain.length) { clearTimeout(timer); timer = setTimeout(start, 400); }
          else if (!running) finish(() => reject(e));
        },
      );
    };
    start();
  });
}

async function geminiOnce<T>(opts: Opts & { model: string }, attempt: number): Promise<T> {
  const o = await logged(
    `gemini.${opts.tag || "generate"}`,
    { model: opts.model, prompt: opts.prompt.slice(0, 1500) },
    async () => {
      const res = await fetch(`${BASE}/models/${opts.model}:generateContent?key=${key()}`, { signal: AbortSignal.timeout(opts.fast ? 10_000 : 45_000),
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: opts.system }] },
          contents: [{ role: "user", parts: [{ text: opts.prompt }] }],
          // Gemini 3.x: Google recommends leaving temperature at its default.
          generationConfig: { responseMimeType: "application/json" },
        }),
      });
      const text = await res.text();
      if (!res.ok) throw httpError("Gemini", res.status, text);
      const json = JSON.parse(text);
      const out: string = json?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
      const tokens = json?.usageMetadata?.totalTokenCount || 0;
      return { data: parseJSON<T>(out), tokens };
    },
    opts.ctx,
    (x) => x.tokens,
    attempt,
  );
  return o.data;
}

function parseJSON<T>(s: string): T {
  const cleaned = s.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  return JSON.parse(cleaned) as T;
}

/** 768-dim embedding for the corrections store. Tries each embedding model in turn if one is retired. */
export async function embed(text: string, ctx?: Ctx): Promise<number[]> {
  let last: unknown;
  for (const model of EMBED_MODELS) {
    try {
      return await embedWith(model, text, ctx);
    } catch (e) {
      last = e;
      if (!/404|no longer available|not found|not supported/i.test(String(e))) throw e;
    }
  }
  throw last;
}

async function embedWith(model: string, text: string, ctx?: Ctx): Promise<number[]> {
  return withRetry((attempt) =>
    logged(
      "gemini.embed",
      { model, chars: text.length },
      async () => {
        const res = await fetch(`${BASE}/models/${model}:embedContent?key=${key()}`, { signal: AbortSignal.timeout(45_000),
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: `models/${model}`,
            content: { parts: [{ text: text.slice(0, 8000) }] },
            outputDimensionality: 768,
          }),
        });
        const t = await res.text();
        if (!res.ok) throw httpError("Gemini embed", res.status, t);
        const values: number[] = JSON.parse(t)?.embedding?.values || [];
        if (values.length !== 768) throw new Error(`Gemini embed returned ${values.length} dimensions, expected 768`);
        // normalise (needed when truncating dimensions)
        const n = Math.sqrt(values.reduce((s, v) => s + v * v, 0)) || 1;
        return values.map((v) => v / n);
      },
      ctx,
      () => 1,
      attempt,
    ),
  );
}
