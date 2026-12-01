import "server-only";
import Stripe from "stripe";
import { getServerEnv } from "@/env";
import { db } from "../db";
import { audit } from "../audit";
import { chargeFor, settleGatewayPayment } from "../enrolment";
import { appUrl } from "@/lib/app-url";

/**
 * Card payments through Stripe Checkout (Stripe's own hosted page).
 *
 * The card number never touches this server: we ask Stripe for a checkout
 * page for an exact amount, send the member there, and Stripe tells us when
 * it has been paid. "Paid" is only ever decided from what Stripe reports —
 * the signed webhook, or a direct lookup of the session — never from the
 * member's browser arriving back on our site.
 */
export const paymentsLive = () => Boolean(getServerEnv().STRIPE_SECRET_KEY);

let client: Stripe | undefined;
function stripe(): Stripe {
  const env = getServerEnv();
  if (!env.STRIPE_SECRET_KEY) throw new Error("Card payments are not configured.");
  if (!client) {
    // STRIPE_API_BASE points the SDK at a local test double; never set in production.
    const base = env.STRIPE_API_BASE ? new URL(env.STRIPE_API_BASE) : null;
    client = new Stripe(env.STRIPE_SECRET_KEY, {
      maxNetworkRetries: 2,
      ...(base ? { host: base.hostname, port: Number(base.port) || undefined, protocol: base.protocol === "http:" ? "http" as const : "https" as const } : {}),
    });
  }
  return client;
}

/**
 * Open a checkout for a membership that is awaiting payment; returns the URL
 * to send the member to. The amount is the fee frozen on the membership.
 */
export async function startCheckout(membershipId: string): Promise<string> {
  const m = await db.membership.findUniqueOrThrow({
    where: { id: membershipId }, include: { product: true, discount: true, user: true },
  });
  if (m.status !== "AWAITING_PAYMENT") throw new Error(`Cannot pay from state ${m.status}`);
  const amountMinor = chargeFor(m);
  if (amountMinor <= 0) throw new Error("Nothing to pay on this membership.");

  const base = appUrl();
  const session = await stripe().checkout.sessions.create({
    mode: "payment",
    client_reference_id: m.id,
    customer_email: m.user.email,
    line_items: [{
      quantity: 1,
      price_data: {
        currency: m.currency.toLowerCase(),
        unit_amount: amountMinor,
        product_data: { name: `${m.product.name} — 193 Countries Consortium` },
      },
    }],
    payment_intent_data: { receipt_email: m.user.email, metadata: { membershipId: m.id } },
    metadata: { membershipId: m.id },
    success_url: `${base}/status/${m.id}?paid=1`,
    cancel_url: `${base}/pay/${m.id}`,
  });
  if (!session.url) throw new Error("The payment page could not be opened. Please try again.");

  await db.payment.create({
    data: {
      membershipId: m.id, userId: m.userId, provider: "STRIPE_CARD",
      amountMinor, currency: m.currency, checkoutSessionId: session.id,
    },
  });
  await audit({
    actorId: m.userId, actorName: m.user.name, action: "payment.checkout_opened",
    entityType: "Membership", entityId: m.id, after: { amountMinor, checkoutSessionId: session.id },
  });
  return session.url;
}

/** Record what Stripe says about one checkout session. Safe to call any number of times. */
async function settleSession(session: Stripe.Checkout.Session) {
  if (session.payment_status !== "paid") return "not_paid" as const;
  const intentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  if (!intentId || session.amount_total == null || !session.currency) return "not_paid" as const;

  // The receipt link lives on the charge. Nice to have — never a reason to
  // fail a payment that Stripe has confirmed.
  let receiptUrl: string | null = null;
  try {
    const intent = await stripe().paymentIntents.retrieve(intentId, { expand: ["latest_charge"] });
    const charge = intent.latest_charge;
    if (charge && typeof charge !== "string") receiptUrl = charge.receipt_url ?? null;
  } catch (e) {
    console.error("[stripe] receipt lookup failed", e);
  }

  return settleGatewayPayment({
    checkoutSessionId: session.id, paymentIntentId: intentId,
    paidMinor: session.amount_total, currency: session.currency, receiptUrl,
  });
}

/**
 * The member has come back from Stripe but the webhook may not have arrived
 * yet (or may be misconfigured). Ask Stripe directly about this membership's
 * open checkouts, so activation never depends on the webhook alone.
 */
export async function reconcileMembership(membershipId: string): Promise<void> {
  if (!paymentsLive()) return;
  const open = await db.payment.findMany({
    where: { membershipId, status: "PENDING" }, orderBy: { createdAt: "desc" }, take: 5,
  });
  for (const p of open) {
    try {
      const session = await stripe().checkout.sessions.retrieve(p.checkoutSessionId);
      if (session.payment_status === "paid") await settleSession(session);
      else if (session.status === "expired") {
        await db.payment.updateMany({ where: { id: p.id, status: "PENDING" }, data: { status: "EXPIRED" } });
      }
    } catch (e) {
      console.error("[stripe] reconcile failed", p.checkoutSessionId, e);
    }
  }
}

/**
 * Verify and apply one webhook delivery. Throws only when the delivery should
 * be retried by Stripe (bad signature is NOT retried — it is refused).
 */
export async function handleWebhook(rawBody: string, signature: string | null): Promise<{ status: number; body: string }> {
  const secret = getServerEnv().STRIPE_WEBHOOK_SECRET;
  if (!secret || !paymentsLive()) return { status: 503, body: "Payments are not configured." };
  if (!signature) return { status: 400, body: "Missing signature." };

  let event: Stripe.Event;
  try {
    event = await stripe().webhooks.constructEventAsync(rawBody, signature, secret);
  } catch {
    return { status: 400, body: "Invalid signature." };
  }

  // First delivery wins; a redelivery of a processed event is acknowledged
  // and skipped. An event that failed last time is processed again.
  const seen = await db.webhookEvent.upsert({
    where: { provider_eventId: { provider: "stripe", eventId: event.id } },
    create: { provider: "stripe", eventId: event.id, type: event.type },
    update: {},
  });
  if (seen.processedAt) return { status: 200, body: "Already processed." };

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        await settleSession(event.data.object);
        break;
      case "checkout.session.expired":
        await db.payment.updateMany({
          where: { checkoutSessionId: event.data.object.id, status: "PENDING" }, data: { status: "EXPIRED" },
        });
        break;
      case "checkout.session.async_payment_failed":
        await db.payment.updateMany({
          where: { checkoutSessionId: event.data.object.id, status: "PENDING" }, data: { status: "FAILED" },
        });
        break;
      default:
        break; // not something this platform acts on
    }
    await db.webhookEvent.update({ where: { id: seen.id }, data: { processedAt: new Date(), error: null } });
    return { status: 200, body: "ok" };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[stripe] webhook failed", event.id, event.type, message);
    await db.webhookEvent.update({ where: { id: seen.id }, data: { error: message.slice(0, 500) } });
    return { status: 500, body: "Processing failed — will be retried." }; // Stripe redelivers on 5xx
  }
}
