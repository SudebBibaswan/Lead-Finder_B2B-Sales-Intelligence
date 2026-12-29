/** Runs once when the app starts. On your computer it turns on background work; a deployed copy has no process to keep it running. */
export async function register() {
  // The import sits inside this check so the build leaves it out of the middleware bundle.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.VERCEL || process.env.OUTREACH_WORKER === "off" || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
    const { startWorker } = await import("./lib/worker");
    startWorker();
  }
}
