import "server-only";
import type { LedgerType, PayProvider } from "@prisma/client";
import { db } from "./db";
import { audit } from "./audit";
import { sendMail } from "./mail";
import { notify } from "./notify";
import { atomic, lockUser, type AfterCommit, type Tx } from "./tx";

/** Current wallet balance (pence) — sum of wallet-eligible ledger entries. */
export async function walletBalance(userId: string): Promise<number> {
  const agg = await db.ledgerEntry.aggregate({
    where: { userId, walletEligible: true },
    _sum: { amountMinor: true },
  });
  return agg._sum.amountMinor ?? 0;
}

export async function thresholdProgress(userId: string) {
  const rule = await db.thresholdRule.findFirst({ where: { active: true } });
  const balance = await walletBalance(userId);
  const unlock = rule
    ? await db.benefitUnlock.findFirst({ where: { userId, benefitKey: rule.benefitKey, revokedAt: null } })
    : null;
  return {
    balance,
    threshold: rule?.thresholdMinor ?? 260000,
    remaining: Math.max(0, (rule?.thresholdMinor ?? 260000) - balance),
    unlocked: Boolean(unlock),
    unlock,
  };
}

/**
 * The ONLY way money enters the system. Appends a ledger entry, then
 * re-evaluates every active threshold rule for the user — crossing a
 * threshold creates a BenefitUnlock exactly once, audited, with a
 * notification. Refunds (negative) never auto-revoke.
 *
 * Runs inside the caller's transaction (see `atomic` in ./tx): the ledger row
 * commits or rolls back with whatever it pays for, and the user row lock
 * makes "exactly once" true under concurrent credits.
 */
export async function credit(tx: Tx, after: AfterCommit, opts: {
  userId: string;
  membershipId?: string;
  type: LedgerType;
  amountMinor: number;
  provider: PayProvider;
  reason?: string;
  createdById?: string;
  walletEligible?: boolean;
  /** Direct Debit instalment number — unique per membership in the database. */
  instalmentNo?: number;
}) {
  await lockUser(tx, opts.userId);
  const entry = await tx.ledgerEntry.create({
    data: {
      userId: opts.userId,
      membershipId: opts.membershipId,
      type: opts.type,
      amountMinor: opts.amountMinor,
      provider: opts.provider,
      reason: opts.reason,
      createdById: opts.createdById,
      walletEligible: opts.walletEligible ?? true,
      instalmentNo: opts.instalmentNo,
    },
  });
  await evaluateThresholds(tx, after, opts.userId, entry.id);
  return entry;
}

/** Re-run the threshold rules after a ledger row written outside credit()
 *  (a gateway payment, whose row carries the gateway's own reference). */
export async function reevaluateWallet(tx: Tx, after: AfterCommit, userId: string) {
  await lockUser(tx, userId);
  await evaluateThresholds(tx, after, userId);
}

/** Caller holds the user lock (credit() takes it). */
async function evaluateThresholds(tx: Tx, after: AfterCommit, userId: string, triggerEntryId?: string) {
  const rules = await tx.thresholdRule.findMany({ where: { active: true } });
  if (!rules.length) return;

  const entries = await tx.ledgerEntry.findMany({
    where: { userId, walletEligible: true },
    include: { membership: true },
  });

  const user = await tx.user.findUnique({ where: { id: userId } });

  for (const rule of rules) {
    const qualifying = (rule.qualifyingProductIds as string[]) ?? [];
    const total = entries
      .filter((e) => qualifying.length === 0 || (e.membership && qualifying.includes(e.membership.productId)))
      .reduce((sum, e) => sum + e.amountMinor, 0);

    const existing = await tx.benefitUnlock.findFirst({
      where: { userId, benefitKey: rule.benefitKey, revokedAt: null },
    });

    if (total >= rule.thresholdMinor && !existing) {
      await tx.benefitUnlock.create({
        data: {
          userId, benefitKey: rule.benefitKey, source: "RULE",
          ruleId: rule.id, ledgerEntryId: triggerEntryId,
        },
      });
      await audit({
        action: "benefit.unlock", entityType: "User", entityId: userId,
        after: { rule: rule.name, benefitKey: rule.benefitKey, creditedMinor: total },
      }, tx);
      if (user) {
        after.push(() => notify(userId, {
          kind: "membership", title: "Major Event benefit unlocked",
          body: "You can now book your place at the House of Lords event.", href: "/portal/dashboard",
        }));
        after.push(() => sendMail(
          user.email,
          "Major Event benefit unlocked",
          `Congratulations ${user.name} — your credited balance has reached £${(total / 100).toFixed(2)}, unlocking the Major Event (House of Lords) benefit. Book your place from your dashboard.`
        ));
      }
    }
  }
}

/** Admin override — unlock with a mandatory logged reason. One live unlock
 *  per benefit: a second request for the same benefit is refused. */
export async function manualUnlock(opts: {
  adminId: string; adminName: string; userId: string; benefitKey: string; reason: string;
}) {
  if (!opts.reason.trim()) throw new Error("A reason is required for manual overrides.");
  return atomic(async (tx) => {
    await lockUser(tx, opts.userId);
    const existing = await tx.benefitUnlock.findFirst({
      where: { userId: opts.userId, benefitKey: opts.benefitKey, revokedAt: null },
    });
    if (existing) throw new Error("This benefit is already unlocked for this member.");
    const unlock = await tx.benefitUnlock.create({
      data: {
        userId: opts.userId, benefitKey: opts.benefitKey,
        source: "MANUAL", adminId: opts.adminId, reason: opts.reason,
      },
    });
    await audit({
      actorId: opts.adminId, actorName: opts.adminName,
      action: "benefit.manual_unlock", entityType: "User", entityId: opts.userId,
      after: { benefitKey: opts.benefitKey }, reason: opts.reason,
    }, tx);
    return unlock;
  });
}
