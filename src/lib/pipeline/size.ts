/** Company size check (Session 5): 50-200 is the target band, near misses are fine, far outside is not. */
export type SizeVerdict = { ok: boolean; note: string };

export function sizeVerdict(n: number | null | undefined, min = 50, max = 200): SizeVerdict {
  if (n == null || !Number.isFinite(n) || n <= 0) return { ok: true, note: "Company size unknown, so size was not used" };
  if (n >= min && n <= max) return { ok: true, note: `${n} employees, inside the ${min}–${max} target` };
  if (n < min * 0.4) return { ok: false, note: `${n} employees is far below the ${min}–${max} target` };
  if (n > max * 2) return { ok: false, note: `${n} employees is far above the ${min}–${max} target` };
  return { ok: true, note: `${n} employees is just outside the ${min}–${max} target, close enough to accept` };
}

/** Hunter gives a band such as "201-500": judge the end of it nearest the target. */
export function sizeFromBand(band: string | null | undefined, min = 50, max = 200): number | null {
  if (!band) return null;
  const nums = (band.replace(/,/g, "").match(/\d+/g) || []).map(Number);
  if (!nums.length) return null;
  const [lo, hi] = [nums[0], nums[1] ?? nums[0]];
  if (hi < min) return hi;
  if (lo > max) return lo;
  return Math.min(Math.max(lo, min), hi);
}

/** Stage named on the company's own site is clearly outside Series A–C (used for domains typed in by hand). */
export function stageOutside(stage: string | null | undefined, allowed: string[]): boolean {
  if (!stage) return false;
  if (allowed.some((a) => stage.toLowerCase().includes(a.toLowerCase()))) return false;
  return /\b(pre-?seed|seed(?: round| stage| funding)?|series [d-k]|publicly traded|nasdaq|nyse)\b/i.test(stage);
}

/** Facts that rule a company out whatever its score: it already has what Sprinto sells, or it isn't B2B SaaS. */
export function hardStop(ev: { already_certified?: { value: unknown; certs?: string[] } | null; is_b2b_saas?: { value: unknown } | null }): string | null {
  if (ev.already_certified?.value === true) return `Already certified: ${(ev.already_certified.certs || []).join(", ") || "named certification found"}`;
  if (ev.is_b2b_saas?.value === false) return "Not B2B SaaS";
  return null;
}
