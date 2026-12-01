---
tags: [backend, stable, decision]
updated: 2026-11-30
---

# Payments — Stripe Checkout

Real card payments for memberships. Decision: [[decisions-log]] ADR-0035.
Builds on the locking rules in [[integrity]].

> [!warning] Verified against a stand-in, not against Stripe
> Every path below was tested with `e2e/fake-stripe.mjs` (a local server that
> imitates the Stripe endpoints this project calls) and webhooks signed with
> the Stripe SDK's own test helper. **No request has yet been made to the real
> Stripe API.** Before go-live: set test keys, make one test payment with card
> `4242 4242 4242 4242`, and confirm the membership activates and the webhook
> shows "succeeded" in the Stripe dashboard.

## Switching it on

Set in the host's environment (see `.env.example`):

| Variable | Value |
|---|---|
| `STRIPE_SECRET_KEY` | `sk_test_…` to trial, `sk_live_…` to take money |
| `STRIPE_WEBHOOK_SECRET` | `whsec_…` of the endpoint `https://<domain>/api/webhooks/stripe` |
| `APP_URL` | the public site URL — Stripe returns the member to it |

Webhook events to subscribe: `checkout.session.completed`,
`checkout.session.async_payment_succeeded`,
`checkout.session.async_payment_failed`, `checkout.session.expired`.

With no `STRIPE_SECRET_KEY` the pay page is the old **simulated** screen and
no money moves. With it set, the simulated card path and the simulated Direct
Debit plan are both unreachable.

## The flow

1. `/pay/[membershipId]` → `payCardAction` → `startCheckout()`
   (`src/server/payments/stripe.ts`) creates a Checkout Session for the fee
   frozen on the membership (`chargeFor`), stores a `Payment` row (`PENDING`)
   and redirects to Stripe's hosted page. The card number never reaches us.
2. Stripe sends the member back to `/status/[id]?paid=1` **and** calls
   `POST /api/webhooks/stripe`.
3. Either one calls `settleGatewayPayment()` (`src/server/enrolment.ts`):
   membership lock → `Payment` → `SUCCEEDED`, ledger row (`STRIPE_CARD`,
   `providerRef` = the PaymentIntent id), activation — one transaction. The
   other finds it done.

**"Paid" is only ever what Stripe reports** — the signed webhook, or
`reconcileMembership()` asking Stripe about the session when the member lands
on `/status` or `/pay`. The `?paid=1` in the URL decides nothing.

## What is guarded

| Case | Result |
|---|---|
| Webhook redelivered / 8 at once | `WebhookEvent` unique key + the membership lock → one ledger row |
| Bad or missing signature | 400, nothing read from the body |
| Amount or currency differs from the checkout | `Payment` → `FAILED`, audit `payment.amount_mismatch`, nothing credited |
| Two checkouts both paid for one membership | second is `duplicate`: ledger row kept (the money is real) but not wallet-eligible; audit `payment.duplicate` — **staff refund it in the Stripe dashboard** |
| Member pays, then presses Back | `/pay` reconciles first and sends them to `/status` |
| Webhook never arrives | the return page reconciles; a member who closes the tab is caught by the webhook |
| Handler throws | 500 → Stripe retries; the event row keeps the error |

## Member and staff surfaces

- Member: **Membership & wallet** lists every ledger row with a **Receipt**
  link (Stripe's hosted receipt), and shows *Complete payment* on a signed,
  unpaid membership. Stripe also emails its own receipt (`receipt_email`).
- Staff: member 360° → **Email payment link** on a membership awaiting payment
  (once an hour at most). Payments still list on Admin → Payments.

## Not built yet

- **Direct Debit / instalments through a real provider.** Hidden while Stripe
  is on. Existing simulated plans are untouched.
- **Refunds from the admin.** Refund in the Stripe dashboard, then record it
  with Admin → manual ledger entry. `charge.refunded` is not handled.
- **Renewals** (a second year's payment) and **VAT invoices** with sequential
  numbers. Stripe's receipt is a receipt, not a VAT invoice.
- A daily reconciliation of Stripe payouts against the ledger.

## Testing

```bash
node e2e/fake-stripe.mjs &      # stand-in on :4242
STRIPE_SECRET_KEY=sk_test_fake STRIPE_API_BASE=http://localhost:4242 \
STRIPE_WEBHOOK_SECRET=whsec_test APP_URL=http://localhost:3000 yarn start
```

Sign a webhook in a test with
`stripe.webhooks.generateTestHeaderString({ payload, secret })`.
