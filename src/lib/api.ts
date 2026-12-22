import { NextResponse } from "next/server";

export function handler<T>(fn: (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<T>) {
  return async (req: Request, ctx: { params: Promise<Record<string, string>> }) => {
    try {
      const out = await fn(req, ctx);
      return NextResponse.json(out ?? { ok: true });
    } catch (e) {
      console.error(e);
      return NextResponse.json({ error: String((e as Error)?.message || e) }, { status: 400 });
    }
  };
}
