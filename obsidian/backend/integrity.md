---
tags: [backend, stable, decision]
updated: 2026-11-30
---

# Integrity — money, state changes, sessions, limits

How the platform makes sure each thing happens **once**, and that sign-in state
can be taken away. Decision record: [[decisions-log]] ADR-0034. This is the
real backend (`src/server/*`, Prisma on Postgres) — the Payload / Supabase notes
in this folder describe the starter's defaults, which this project does not use.

## The rule for anything that changes state

Use `atomic()` from `src/server/tx.ts`:

```ts
await atomic(async (tx, after) => {
  await lockMembership(tx, id);                 // 1. queue competing requests
  const m = await tx.membership.findUniqueOrThrow({ where: { id } });
  if (m.status !== "AWAITING_PAYMENT") throw …   // 2. check state UNDER the lock
  await credit(tx, after, { … });                // 3. write through `tx`
  await audit({ … }, tx);
  after.push(() => sendMail(…));                 // 4. side effects after commit
});
```

- **Lock, then check.** A status read before the lock can be stale by the time
  the write lands — that was the double-charge. Locks: `lockMembership`,
  `lockPaymentPlan`, `lockSummitCategory`, `lockUser` (wallet, unlocks,
  mentoring allowance).
- **Write through `tx`.** Ledger row, status change and audit row commit
  together or not at all. `audit(entry, tx)` and `credit(tx, after, …)` take it.
- **`after` is for the outside world.** Email, Companies House, mentor
  assignment: pushed to `after`, run once the transaction has committed, and a
  failure there is logged, never reported as a failed payment. Never `await` a
  network call inside the transaction.
- **Idempotent on repeat.** `activateTx` does nothing to an already-active
  membership; the staff "Collect" button names the instalment it means.

## What the database itself guarantees

Migration `20261130120000_integrity_foundation`:

| Guarantee | How |
|---|---|
| Ledger and audit rows are never edited or deleted | `append_only` triggers (function `forbid_mutation`) — in the migration; they used to exist only if the demo seed had run |
| An instalment is never taken twice | unique `(membershipId, instalmentNo)` on `LedgerEntry` |
| The fee signed is the fee charged | `Membership.priceMinor / discountMinor / totalMinor`, frozen in `startEnrolment` and printed in the contract; `chargeFor()` reads it |
| Instalments sum to the fee | `PaymentPlan.totalMinor`; each instalment is rounded down and the last takes the remainder (`instalmentAmount`) |
| What was signed, and from where | `Contract.docHash` (SHA-256 of `docHtml`), `signedIp`, `signedUserAgent` |

Triggers and the unique key are invisible to `prisma migrate diff`; they live
only in that migration's SQL.

## Sessions

`src/server/auth.ts`. The cookie (`mp_session`) is a signed JWT carrying a
`Session` row's id; `currentUser()` loads that row on every request. No row,
revoked, or expired → signed out. So:

- sign out deletes the row — a copied cookie is dead at once
- a password reset and an erasure delete every row for the user
- cookies issued before 2026-11-30 carry no session id and are rejected

`src/proxy.ts` still checks only the JWT signature (it is the coarse role →
path gate); the page or action behind it always calls `requireUser()`.

## Password reset

`src/server/password-reset.ts`, pages `/forgot-password` and
`/reset-password/[token]` (views in `src/views/auth/`). 32 random bytes in the
link, only their SHA-256 stored, 30 minutes, single use, asking again cancels
older links, using one signs the account out everywhere. The request form
answers identically whether or not the address has an account.

> [!warning] The link is in the Email log
> `sendMail` records every message body in `EmailOutbox`, so an admin can read
> a live reset link there. Admins can already act for any member; revisit when
> the outbox gets statuses and redaction (stage 3).

## Rate limits

`src/server/rate-limit.ts` — fixed-window counters in the `RateLimit` table,
one SQL statement per hit, keys stored hashed. `rateLimit(scope, id, limit,
windowSec)` counts a hit; `isLimited` reads without counting; `clearLimit`
forgets. The caller's address comes from `ipFrom()` — the platform's header,
never the left-most `X-Forwarded-For`.

| What | Limit |
|---|---|
| Failed sign-ins, one address from one network | 5 / 15 min |
| Failed sign-ins, one address from anywhere | 20 / 15 min |
| Failed sign-ins, one network, any address | 50 / 15 min |
| Email verification code | 5 tries per code, then the code is burned |
| Resend verification code | 1 / min and 5 / hour |
| Password reset requests | 3 / hour per address, 10 / hour per network |
| Companies House live preview | 40 / 5 min per network |
| Assistant | 20 / 10 min per visitor, 3000 / day site-wide |

## The scheduler

`src/server/tick.ts` holds a **lease** (`JobLease` row, 5 minutes), not a
database lock: no connection is pinned while jobs run, and a runner that dies
lets the lease expire. Direct Debit collection re-checks "is it due" under the
plan's row lock, so the scheduler and a staff member cannot both take an
instalment. A plan whose membership is no longer live is cancelled, not charged.

## Proving it

```bash
yarn test:integrity     # needs DATABASE_URL → a migrated, seeded, NON-production database
```

`scripts/integrity-check.ts` fires simultaneous requests (10 payments at once,
staff + scheduler collecting together, 5 approvals at once, …) and asserts each
happens once. It refuses to run in production. Run it after touching anything
in `enrolment.ts`, `wallet.ts`, `summit.ts`, `tick.ts` or `tx.ts`.

## Not done yet

- Payments and e-signature are still **simulated** (`MOCK_CARD` / `MOCK_DD`).
  `mockCardPayment` is the shape a real gateway's webhook handler must keep.
- The email code is stored in plain text (the staff phone-enrolment view reads
  it while mail is not delivered); hash it when Postmark is switched on.
- No two-factor sign-in for staff; password minimum is still 8 characters.
- A failed Direct Debit marks the plan `AT_RISK` and stops — no retry schedule.
