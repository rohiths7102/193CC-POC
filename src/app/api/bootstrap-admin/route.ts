import crypto from "crypto";
import { z } from "zod";
import { getServerEnv } from "@/env";
import { createFirstAdmin } from "@/server/go-live";
import { ipFrom, rateLimit } from "@/server/rate-limit";

/**
 * Creates the FIRST real administrator and answers with a one-time link for
 * them to set their password. For a database that so far holds only demo
 * accounts (or none), where there is nobody who could invite anyone.
 *
 *   curl -X POST https://<site>/api/bootstrap-admin \
 *     -H "Authorization: Bearer $BOOTSTRAP_TOKEN" -H "Content-Type: application/json" \
 *     -d '{"email":"you@yourdomain.com","name":"Your Name"}'
 *
 * Closed three ways: it does not exist unless BOOTSTRAP_TOKEN is set (24+
 * characters); the token must match; and it refuses once any real
 * administrator exists. Remove BOOTSTRAP_TOKEN afterwards.
 */
export const dynamic = "force-dynamic";

const Body = z.object({ email: z.string().max(254), name: z.string().max(120) });

export async function POST(req: Request) {
  const token = getServerEnv().BOOTSTRAP_TOKEN;
  if (!token || token.length < 24) return Response.json({ error: "Not found" }, { status: 404 });
  if (!(await rateLimit("bootstrap", ipFrom(req.headers), 5, 3600)).ok) {
    return Response.json({ error: "Too many attempts." }, { status: 429 });
  }
  const given = Buffer.from(req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "");
  const expected = Buffer.from(token);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return Response.json({ error: "Unauthorised" }, { status: 401 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Send { email, name }." }, { status: 400 });

  const result = await createFirstAdmin(parsed.data.email, parsed.data.name);
  if ("error" in result) return Response.json({ error: result.error }, { status: 409 });
  return Response.json({
    data: { setPasswordLink: result.link, note: "Open this link once to choose a password. It expires in 30 minutes. Then remove BOOTSTRAP_TOKEN." },
  });
}
