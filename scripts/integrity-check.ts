/**
 * Integrity check — fires simultaneous requests at the money, verification
 * and rate-limit code and asserts that each thing happens exactly once.
 *
 *   yarn test:integrity        (needs DATABASE_URL pointing at a migrated,
 *                               seeded NON-production database)
 *
 * It creates its own applicants (integrity-…@test.invalid) and leaves them in
 * place; it never touches existing members. See obsidian/backend/integrity.md.
 */
import { PrismaClient } from "@prisma/client";
import { startEnrolment, markSigned, mockCardPayment, startDirectDebit, collectNextInstalment, verifyMembership } from "@/server/enrolment";
import { credit } from "@/server/wallet";
import { atomic } from "@/server/tx";
import { rateLimit } from "@/server/rate-limit";
import { cancelApplication } from "@/server/summit";
import { runTick } from "@/server/tick";

if (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production") {
  console.error("Refusing to run: this writes test data and the environment is production.");
  process.exit(1);
}

const db = new PrismaClient();
let failed = 0;
const check = (name: string, pass: boolean, detail: string | number = "") => {
  if (!pass) failed++;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${detail === "" ? "" : `  (${detail})`}`);
};
const stamp = Date.now();
let seq = 0;

/** Run `n` copies of `fn` at once; report how many resolved. */
async function race<T>(n: number, fn: (i: number) => Promise<T>) {
  const results = await Promise.allSettled(Array.from({ length: n }, (_, i) => fn(i)));
  return {
    ok: results.filter((r) => r.status === "fulfilled").length,
    values: results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])),
  };
}

async function applicant(productCode: string, extra: { orgDocs?: string[] } = {}) {
  const email = `integrity-${stamp}-${++seq}@test.invalid`;
  const { membershipId, userId } = await startEnrolment({
    email, name: `Integrity Test ${seq}`, password: "integrity-check-1", productCode, via: "ONLINE",
    ...(extra.orgDocs ? { orgName: "Integrity Ltd", orgNumber: "14499310", orgDocs: extra.orgDocs } : {}),
  });
  await db.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
  return { membershipId, userId, email };
}
const signed = async (productCode: string, extra: { orgDocs?: string[] } = {}) => {
  const a = await applicant(productCode, extra);
  await markSigned(a.membershipId, "Integrity Test", a.email);
  return a;
};

async function main() {
  // ── Signing ──
  {
    const a = await applicant("INDIVIDUAL");
    const r = await race(6, () => markSigned(a.membershipId, "Integrity Test", a.email, { ip: "203.0.113.9" }));
    const c = await db.contract.findUniqueOrThrow({ where: { membershipId: a.membershipId } });
    check("sign ×6 at once → signed once", r.ok === 1, `${r.ok} succeeded`);
    check("signature evidence stored (hash + address)", !!c.docHash && c.docHash.length === 64 && c.signedIp === "203.0.113.9");
    check("contract prints the fee", /membership fee is <strong>£/.test(c.docHtml));
  }

  // ── Card payment ──
  {
    const a = await signed("INDIVIDUAL");
    const r = await race(10, () => mockCardPayment(a.membershipId));
    const rows = await db.ledgerEntry.findMany({ where: { membershipId: a.membershipId } });
    const m = await db.membership.findUniqueOrThrow({ where: { id: a.membershipId }, include: { product: true } });
    const welcomes = await db.emailOutbox.count({ where: { toEmail: a.email, subject: { startsWith: "Welcome" } } });
    const activations = await db.auditLog.count({ where: { action: "membership.activate", entityId: a.membershipId } });
    check("pay ×10 at once → one succeeds", r.ok === 1, `${r.ok} succeeded`);
    check("pay ×10 → one ledger row", rows.length === 1, `${rows.length} rows`);
    check("pay ×10 → active, one welcome, one activation record", m.status === "ACTIVE" && welcomes === 1 && activations === 1, `${m.status}, ${welcomes} welcome, ${activations} audit`);
    check("charged the amount frozen at contract time", rows[0]?.amountMinor === m.totalMinor);
  }

  // ── Price snapshot ──
  {
    const a = await signed("INDIVIDUAL");
    const before = await db.membership.findUniqueOrThrow({ where: { id: a.membershipId }, include: { product: true } });
    await db.product.update({ where: { id: before.productId }, data: { priceMinor: before.product.priceMinor + 99_900 } });
    try {
      await mockCardPayment(a.membershipId);
      const row = await db.ledgerEntry.findFirstOrThrow({ where: { membershipId: a.membershipId } });
      check("fee raised after signing → still charged the signed fee", row.amountMinor === before.product.priceMinor, row.amountMinor);
    } finally {
      await db.product.update({ where: { id: before.productId }, data: { priceMinor: before.product.priceMinor } });
    }
  }

  // ── Direct Debit ──
  {
    const a = await signed("ENT_STANDARD");
    const start = await race(5, () => startDirectDebit(a.membershipId, 6));
    check("start Direct Debit ×5 at once → one plan", start.ok === 1 && (await db.paymentPlan.count({ where: { membershipId: a.membershipId } })) === 1, `${start.ok} succeeded`);

    // Staff "collect now" and the scheduler, all at once, repeatedly.
    await db.paymentPlan.update({ where: { membershipId: a.membershipId }, data: { nextCollectionAt: new Date(Date.now() - 1000) } });
    // The staff button names the instalment it means (here: the 2nd).
    const mixed = await race(8, (i) => collectNextInstalment(a.membershipId, i % 2 ? { dueBy: new Date() } : { instalment: 2 }));
    const afterMixed = await db.paymentPlan.findUniqueOrThrow({ where: { membershipId: a.membershipId } });
    const collectedNow = mixed.values.filter((v) => v === "collected").length;
    check("collect ×8 at once (staff clicks + scheduler) → one instalment taken", afterMixed.collected === 2 && collectedNow === 1, `collected=${afterMixed.collected}, ${collectedNow} succeeded`);
    for (let n = 3; n <= 6; n++) await race(3, () => collectNextInstalment(a.membershipId, { instalment: n }));
    const rows = await db.ledgerEntry.findMany({ where: { membershipId: a.membershipId }, orderBy: { instalmentNo: "asc" } });
    const m = await db.membership.findUniqueOrThrow({ where: { id: a.membershipId } });
    const total = rows.reduce((s, r) => s + r.amountMinor, 0);
    check("plan complete → exactly 6 instalments, numbered 1–6", rows.map((r) => r.instalmentNo).join() === "1,2,3,4,5,6", rows.map((r) => r.instalmentNo).join());
    check("instalments sum to exactly the membership fee", total === m.totalMinor, `${total} vs ${m.totalMinor}`);

    const dup = await db.ledgerEntry.create({
      data: { userId: a.userId, membershipId: a.membershipId, type: "INSTALMENT", amountMinor: 1, provider: "MOCK_DD", instalmentNo: 3 },
    }).then(() => false, () => true);
    check("database refuses a second row for the same instalment", dup);
  }

  // ── A plan whose membership has ended is not charged ──
  {
    const a = await signed("ENT_STANDARD");
    await startDirectDebit(a.membershipId, 3);
    await db.membership.update({ where: { id: a.membershipId }, data: { status: "CANCELLED" } });
    const out = await collectNextInstalment(a.membershipId);
    const rows = await db.ledgerEntry.count({ where: { membershipId: a.membershipId } });
    const plan = await db.paymentPlan.findUniqueOrThrow({ where: { membershipId: a.membershipId } });
    check("cancelled membership → plan cancelled, nothing charged", out === "plan_cancelled" && rows === 1 && plan.status === "CANCELLED", `${out}, ${rows} row, ${plan.status}`);
  }

  // ── Organisation verification ──
  {
    const a = await signed("ENT_STANDARD", { orgDocs: ["orgdoc-00000000-test.pdf"] });
    await mockCardPayment(a.membershipId);
    const pending = await db.membership.findUniqueOrThrow({ where: { id: a.membershipId } });
    check("paid with documents pending → held for verification", pending.status === "PENDING_VERIFICATION", pending.status);
    const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
    const r = await race(5, () => verifyMembership(a.membershipId, "approve", { id: admin.id, name: admin.name }));
    const activations = await db.auditLog.count({ where: { action: "membership.activate", entityId: a.membershipId } });
    const done = await db.membership.findUniqueOrThrow({ where: { id: a.membershipId } });
    check("approve ×5 at once → approved once, activated once", r.ok === 1 && activations === 1 && done.status === "ACTIVE", `${r.ok} succeeded, ${activations} activation`);
  }

  // ── Benefit unlock ──
  {
    const rule = await db.thresholdRule.findFirst({ where: { active: true } });
    if (rule) {
      // Enrol on a product whose payments count towards the rule.
      const ids = (rule.qualifyingProductIds as string[]) ?? [];
      const product = await db.product.findFirstOrThrow({ where: ids.length ? { id: { in: ids } } : {} });
      const a = await applicant(product.code);
      await race(6, () => atomic((tx, after) => credit(tx, after, {
        userId: a.userId, membershipId: a.membershipId, type: "ADJUSTMENT",
        amountMinor: rule.thresholdMinor, provider: "MANUAL", reason: "integrity check",
      })));
      const unlocks = await db.benefitUnlock.count({ where: { userId: a.userId, benefitKey: rule.benefitKey, revokedAt: null } });
      const notices = await db.emailOutbox.count({ where: { toEmail: a.email, subject: "Major Event benefit unlocked" } });
      check("6 credits at once, each crossing the threshold → one unlock, one notice", unlocks === 1 && notices === 1, `${unlocks} unlock, ${notices} notice`);
    }
  }

  // ── Append-only tables ──
  {
    const entry = await db.ledgerEntry.findFirstOrThrow();
    const log = await db.auditLog.findFirstOrThrow();
    const blocked = async (p: Promise<unknown>) => p.then(() => false, () => true);
    check("ledger rows cannot be edited", await blocked(db.ledgerEntry.update({ where: { id: entry.id }, data: { amountMinor: 1 } })));
    check("ledger rows cannot be deleted", await blocked(db.ledgerEntry.delete({ where: { id: entry.id } })));
    check("audit rows cannot be edited", await blocked(db.auditLog.update({ where: { id: log.id }, data: { action: "x" } })));
    check("audit rows cannot be deleted", await blocked(db.auditLog.delete({ where: { id: log.id } })));
  }

  // ── Rate limiter ──
  {
    const r = await race(12, () => rateLimit("integrity", `k-${stamp}`, 5, 60));
    check("12 hits at once against a limit of 5 → 5 allowed", r.values.filter((v) => v.ok).length === 5, r.values.filter((v) => v.ok).length);
  }

  // ── Summit: cancelling twice frees one seat ──
  {
    const confirmed = await db.slotApplication.findFirst({
      where: { status: "CONFIRMED", category: { applications: { some: { status: "WAITLISTED" } }, summit: { event: { startsAt: { gt: new Date() } } } } },
    });
    if (confirmed) {
      const admin = await db.user.findFirstOrThrow({ where: { role: "ADMIN" } });
      const before = await db.slotApplication.count({ where: { categoryId: confirmed.categoryId, status: "WAITLISTED" } });
      await race(4, () => cancelApplication(confirmed.id, { id: admin.id, name: admin.name }, "integrity check"));
      const after = await db.slotApplication.count({ where: { categoryId: confirmed.categoryId, status: "WAITLISTED" } });
      check("cancel ×4 at once → exactly one waitlisted applicant promoted", before - after === 1, `${before - after} promoted`);
    } else {
      console.log("SKIP  summit cancel race (no confirmed slot with a waitlist in this database)");
    }
  }

  // ── Scheduler ──
  {
    const [a, b] = await Promise.all([runTick(), runTick()]);
    check("two ticks at once → one runs, one stands down", [a, b].filter((r) => r.skipped).length === 1);
    const again = await runTick();
    check("tick runs again afterwards (lease released)", !again.skipped);
  }
}

main()
  .catch((e) => { failed++; console.error("ERROR", e); })
  .finally(async () => {
    await db.$disconnect();
    console.log(failed ? `\n${failed} check(s) failed` : "\nAll integrity checks passed");
    process.exit(failed ? 1 : 0);
  });
