import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "./db";

/**
 * One unit of work: every write commits together or not at all, and anything
 * the outside world can see (email, a call to another service, a follow-on
 * job) happens only after the commit — never for work that rolled back.
 *
 *   await atomic(async (tx, after) => {
 *     await lockMembership(tx, id);          // serialise competing requests
 *     ...check state, write ledger + status + audit through `tx`...
 *     after.push(() => sendMail(...));       // runs once, post-commit
 *   });
 *
 * State checks belong INSIDE, after the lock: a check made before it can be
 * stale by the time the write happens, which is how a double-click used to
 * charge twice.
 */
export type Tx = Prisma.TransactionClient;
export type AfterCommit = Array<() => Promise<unknown>>;

export async function atomic<T>(fn: (tx: Tx, after: AfterCommit) => Promise<T>): Promise<T> {
  const after: AfterCommit = [];
  const result = await db.$transaction((tx) => fn(tx, after), { maxWait: 10_000, timeout: 20_000 });
  for (const effect of after) {
    // The work is committed; a failed notification must not report it as failed.
    try {
      await effect();
    } catch (e) {
      console.error("[after-commit]", e);
    }
  }
  return result;
}

/** Row locks. Each waits for any transaction already holding the row, so the
 *  caller's next read sees that transaction's result. */
export const lockMembership = (tx: Tx, id: string) =>
  tx.$queryRaw`SELECT id FROM "Membership" WHERE id = ${id} FOR UPDATE`;

export const lockPaymentPlan = (tx: Tx, membershipId: string) =>
  tx.$queryRaw`SELECT id FROM "PaymentPlan" WHERE "membershipId" = ${membershipId} FOR UPDATE`;

export const lockSummitCategory = (tx: Tx, id: string) =>
  tx.$queryRaw`SELECT id FROM "SummitCategory" WHERE id = ${id} FOR UPDATE`;

/** Everything that moves a person's wallet or benefits queues here, so two
 *  credits for one person can never both decide "threshold just crossed". */
export const lockUser = (tx: Tx, id: string) =>
  tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;
