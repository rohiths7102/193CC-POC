import { handleWebhook } from "@/server/payments/stripe";

/**
 * Stripe → us. Authenticated by the signature over the raw body (so the body
 * must be read as text, never parsed first), not by a session: this route is
 * called by Stripe's servers. Not wrapped in `handle()` for that reason — its
 * caller expects Stripe's plain 2xx/4xx/5xx contract, not the JSON envelope.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const { status, body } = await handleWebhook(await req.text(), req.headers.get("stripe-signature"));
  return new Response(body, { status });
}
