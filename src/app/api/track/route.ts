import { createHash } from "crypto";
import { z } from "zod";
import { getServerEnv } from "@/env";
import { db } from "@/server/db";
import { ipFrom, rateLimit } from "@/server/rate-limit";
import { isBotUserAgent } from "@/utils/bot-ua";

/**
 * First-party page-view counter for the public site. No cookie, nothing
 * stored on the visitor's device, no third party. A visitor is a hash of
 * address + browser + today's date, so the same person is counted once a day
 * and cannot be recognised the next day or tied to an identity. The address
 * itself is never stored.
 */
const Body = z.object({ path: z.string().max(200), referrer: z.string().max(300).optional() });

const device = (ua: string) => (/ipad|tablet/i.test(ua) ? "tablet" : /mobi|iphone|android/i.test(ua) ? "mobile" : "desktop");

export async function POST(req: Request) {
  const ua = req.headers.get("user-agent") ?? "";
  const parsed = Body.safeParse(await req.json().catch(() => null));
  // Crawlers, the portal and anything malformed are simply not counted.
  if (!parsed.success || isBotUserAgent(ua) || !ua) return new Response(null, { status: 204 });
  const path = parsed.data.path.split("?")[0];
  if (!path.startsWith("/") || path.startsWith("/portal") || path.startsWith("/api")) return new Response(null, { status: 204 });

  const day = new Date().toISOString().slice(0, 10);
  const visitor = createHash("sha256")
    .update(`${ipFrom(req.headers)}|${ua}|${day}|${getServerEnv().SESSION_SECRET ?? ""}`).digest("hex").slice(0, 24);
  if (!(await rateLimit("track", visitor, 150, 600)).ok) return new Response(null, { status: 204 });

  // Keep only the referring site's name, and only when it is another site.
  let referrer: string | null = null;
  try {
    const host = parsed.data.referrer ? new URL(parsed.data.referrer).hostname.replace(/^www\./, "") : "";
    if (host && host !== new URL(req.url).hostname.replace(/^www\./, "")) referrer = host.slice(0, 100);
  } catch { /* not a URL */ }

  // Tokenised and profile pages are counted as one line each, never by id.
  const shown = path.replace(/^\/(sign|pay|status|verify-email|reset-password)\/.+$/, "/$1/…").slice(0, 120);
  await db.pageView.create({
    data: { path: shown, referrer, visitor, device: device(ua), country: req.headers.get("x-vercel-ip-country")?.slice(0, 2) ?? null },
  });
  return new Response(null, { status: 204 });
}
