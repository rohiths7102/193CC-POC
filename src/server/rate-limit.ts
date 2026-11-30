import "server-only";
import { createHash } from "crypto";
import { headers } from "next/headers";
import { db } from "./db";

/**
 * Rate limits that hold across every server instance and survive restarts —
 * counters live in Postgres (table RateLimit), not in process memory.
 *
 * Fixed window: the first hit opens a window of `windowSec`; hits inside it
 * count up; the first hit after it expires starts again at 1. One statement,
 * so concurrent requests cannot both read "under the limit".
 *
 * Keys are stored hashed: the table never holds an email address or an IP.
 */
const keyOf = (scope: string, id: string) =>
  `${scope}:${createHash("sha256").update(id).digest("hex").slice(0, 32)}`;

/** Count one hit. `ok` is false once the window holds more than `limit`. */
export async function rateLimit(scope: string, id: string, limit: number, windowSec: number): Promise<{ ok: boolean }> {
  const key = keyOf(scope, id);
  const rows = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimit" ("key", "count", "resetAt")
    VALUES (${key}, 1, (now() AT TIME ZONE 'utc') + (${windowSec} * interval '1 second'))
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."resetAt" <= (now() AT TIME ZONE 'utc') THEN 1 ELSE "RateLimit"."count" + 1 END,
      "resetAt" = CASE WHEN "RateLimit"."resetAt" <= (now() AT TIME ZONE 'utc')
        THEN (now() AT TIME ZONE 'utc') + (${windowSec} * interval '1 second') ELSE "RateLimit"."resetAt" END
    RETURNING "count"`;
  return { ok: (rows[0]?.count ?? 1) <= limit };
}

/** Is this key already over `limit`? Reads without counting a hit. */
export async function isLimited(scope: string, id: string, limit: number): Promise<boolean> {
  const row = await db.rateLimit.findUnique({ where: { key: keyOf(scope, id) } });
  return !!row && row.resetAt > new Date() && row.count >= limit;
}

/** Forget a key — e.g. failed sign-ins, once a sign-in succeeds. */
export async function clearLimit(scope: string, id: string): Promise<void> {
  await db.rateLimit.deleteMany({ where: { key: keyOf(scope, id) } });
}

/**
 * The caller's address as the hosting platform reports it. The left-most
 * X-Forwarded-For entry is whatever the client chose to send, so it is never
 * used: Vercel's own header first, then the proxy-set real IP, then the hop
 * nearest to us.
 */
export function ipFrom(h: Headers): string {
  return (
    h.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    h.get("x-real-ip")?.trim() ||
    h.get("x-forwarded-for")?.split(",").pop()?.trim() ||
    "unknown"
  );
}

export const clientIp = async () => ipFrom(await headers());
