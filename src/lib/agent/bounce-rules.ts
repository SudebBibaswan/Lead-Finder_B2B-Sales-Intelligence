/** Reads delivery reports. Pure, so every shape can be tested. */
export type BounceMail = { from: string; text: string; raw?: string; failedTo?: string | null; subject?: string };

export function isBounceSender(from: string) {
  return /mailer-daemon|postmaster@|mail delivery (?:sub)?system/i.test(from);
}

export function parseBounce(m: BounceMail): { permanent: boolean; address: string | null; reason: string } | null {
  if (!isBounceSender(m.from)) return null;
  const all = `${m.subject || ""}\n${m.text}\n${m.raw || ""}`;
  const code = all.match(/\b([45])\.(\d{1,3})\.(\d{1,3})\b/);
  const delayed = /Action:\s*delayed|delivery incomplete|temporary problem|will (?:retry|keep trying)|has been delayed/i.test(all);
  const failed = /Action:\s*failed|address not found|wasn't delivered|couldn't be delivered|could not be delivered|undeliver|does not exist|doesn't exist|user unknown|mailbox unavailable|message blocked|delivery .{0,40}failed|failure notice/i.test(all);
  if (!code && !delayed && !failed) return null;
  const permanent = !delayed && (code ? code[1] === "5" || failed : failed);
  const EMAIL = /[^\s<>"';,:]+@[^\s<>"';,:]+\.[a-z]{2,}/i;
  const near = m.failedTo || all.match(/Final-Recipient:\s*rfc822;\s*(\S+)/i)?.[1] || all.match(/(?:delivered to|delivering (?:your message )?to)\s+(\S+@\S+)/i)?.[1] || "";
  const address = near.match(EMAIL)?.[0].replace(/[.>]+$/, "").toLowerCase() || null;
  const why = /not found|not exist|n't exist|user unknown|5\.1\.\d/i.test(all) ? "the address doesn't exist" : /full|5\.2\.2/i.test(all) ? "the mailbox is full" : /blocked|spam|policy|5\.7\.\d/i.test(all) ? "their server blocked it" : "their server refused it";
  return { permanent, address, reason: `${why}${code ? ` (${code[0]})` : ""}` };
}

export function tooManyBounces(bounced: number, sent: number, s: { bounceMinCount: number; bounceStopPercent: number }) {
  return bounced >= Math.max(1, s.bounceMinCount) && (bounced / Math.max(1, sent)) * 100 >= s.bounceStopPercent;
}
