export async function register() {
  // On a long-lived server (local dev, Docker, Render, Railway) run the
  // housekeeping loop in-process every 60s. On serverless hosts the process
  // is torn down between requests, so Vercel Cron calls /api/cron/tick
  // instead — same work, different trigger. VERCEL is set automatically there.
  // NEXT_RUNTIME must be read as this literal: Next replaces it at build time
  // and drops the whole block from the Edge bundle, which cannot load the
  // Node-only server code below. Reading it through env.ts defeats that.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getServerEnv } = await import("./env");
    if (getServerEnv().VERCEL) return;
    const { runTick } = await import("./server/tick");
    setInterval(() => {
      runTick().catch((e) => console.error("[tick]", e));
    }, 60_000);
  }
}
