import "server-only";
import { createHash } from "crypto";
import type { CreatedVia, Discount, Membership, PaymentPlan, Product } from "@prisma/client";
import { db } from "./db";
import { audit } from "./audit";
import { sendMail } from "./mail";
import { notify } from "./notify";
import { credit, reevaluateWallet } from "./wallet";
import { hashPassword } from "./auth";
import { checkCompany, evaluateCleanMatch } from "./companies-house";
import { autoAssignMentor } from "./mentoring";
import { AUTOMATION, AUTOMATION_ACTOR, automationEnabled } from "./settings";
import { atomic, lockMembership, lockPaymentPlan, type AfterCommit, type Tx } from "./tx";

const YEAR_MS = 365 * 24 * 3600 * 1000;

/** The contract is stored and rendered as HTML, and the member's name is
 *  typed by the applicant — so nothing reaches the template unescaped. */
const escapeHtml = (v: string) =>
  v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

const pounds = (minor: number) => `£${(minor / 100).toLocaleString("en-GB", { minimumFractionDigits: 2 })}`;

function contractHtml(rawProductName: string, rawMemberName: string, feeMinor: number, annual: boolean) {
  const productName = escapeHtml(rawProductName);
  const memberName = escapeHtml(rawMemberName);
  return `
    <h2>Membership Agreement — ${productName}</h2>
    <p><em>PLACEHOLDER CONTRACT TEXT — final legal wording to be supplied by the client's legal advisor before go-live.</em></p>
    <p>This agreement is entered into between the Membership Body ("the Organisation") and <strong>${memberName}</strong> ("the Member").</p>
    <p>1. The Member is granted the benefits of the ${productName} tier as published at the date of signature.</p>
    <p>2. The membership fee is <strong>${pounds(feeMinor)}</strong> ${annual ? "per year" : "(one-time)"}, payable in advance by card or, where offered, by Direct Debit instalments.</p>
    <p>3. Membership activates only once this agreement is signed and the first payment or Direct Debit mandate is confirmed.</p>
    <p>4. The Organisation processes personal data in accordance with UK GDPR and the Data Protection Act 2018.</p>
    <p>5. Either party may terminate in accordance with the published terms; statutory rights are unaffected.</p>`;
}

/** True while the agreement template still carries its placeholder wording —
 *  read by the go-live checklist, so it cannot be forgotten. */
export const contractTemplateIsPlaceholder = () => contractHtml("", "", 0, true).includes("PLACEHOLDER CONTRACT TEXT");

/**
 * What a membership costs: the figure frozen on it at contract time. Rows
 * created before the snapshot existed (totalMinor null) fall back to the
 * product's current fee less any discount — the old behaviour.
 */
export function chargeFor(m: Membership & { product: Product; discount?: Discount | null }): number {
  if (m.totalMinor != null) return m.totalMinor;
  const price = m.product.priceMinor;
  if (!m.discount?.active) return price;
  return m.discount.kind === "PERCENT"
    ? Math.round(price * (1 - m.discount.value / 100))
    : Math.max(0, price - m.discount.value);
}

/** Instalment n of a plan. Every instalment is the rounded-down share; the
 *  last one takes the remainder, so the plan collects exactly its total. */
export function instalmentAmount(plan: Pick<PaymentPlan, "months" | "instalmentMinor" | "totalMinor">, n: number): number {
  if (n === plan.months && plan.totalMinor != null) {
    return plan.totalMinor - plan.instalmentMinor * (plan.months - 1);
  }
  return plan.instalmentMinor;
}

/**
 * Start of the state machine: creates (or reuses) the user, creates the
 * membership in DRAFT, generates the tier contract, and advances to
 * AWAITING_SIGNATURE. Online self-service and Sales manual enrolment both
 * enter HERE — same contract, same gates, no side doors.
 */
export async function startEnrolment(opts: {
  email: string; name: string; company?: string; password?: string;
  productCode: string; via: CreatedVia; salesRepId?: string; summitCategoryId?: string;
  orgName?: string; orgNumber?: string; orgDocs?: string[];
}) {
  const product = await db.product.findUniqueOrThrow({ where: { code: opts.productCode } });
  if (product.billing === "ONE_TIME" && opts.summitCategoryId) {
    // Validate the chosen category belongs to an OPEN summit before we sell the slot.
    const cat = await db.summitCategory.findUnique({
      where: { id: opts.summitCategoryId }, include: { summit: true },
    });
    if (!cat || cat.summit.status !== "OPEN") throw new Error("That Summit category is not open for applications.");
  }

  const email = opts.email.toLowerCase();
  const existing = await db.user.findUnique({ where: { email } });
  // An existing account is only ever reused for a member. Callers decide
  // whether the person in front of them may act for that account (the public
  // form requires them to be signed in as it) — this is the last line: a
  // staff or partner account can never be pulled into an enrolment.
  if (existing && existing.role !== "MEMBER") {
    throw new Error("That email belongs to a staff or partner account and cannot hold a membership.");
  }
  const passwordHash = existing ? null : await hashPassword(opts.password ?? crypto.randomUUID());

  // Automated Companies House cross-check — runs server-side at enrolment
  // (never client-trusted), so the review queue already has an authoritative
  // answer the moment the application appears, not just an uploaded PDF.
  // Also checks the applicant against the company's officers register.
  // A network call, so it happens before the transaction opens.
  let chFields = {};
  if (opts.orgNumber && opts.orgName) {
    const check = await checkCompany(opts.orgNumber, opts.orgName, opts.name);
    chFields = {
      chStatus: check.status, chOfficialName: check.officialName,
      chIncorporatedAt: check.incorporatedAt, chNameMatches: check.nameMatches,
      chCheckedAt: new Date(), chSimulated: check.simulated,
      chOfficers: check.officers, chDirectorMatch: check.directorMatch,
    };
  }

  // Account, membership, contract and audit row exist together or not at all.
  return atomic(async (tx, after) => {
    // Two submissions for the same new address: the second waits here, then
    // fails on the unique email rather than creating a second account.
    const user = existing ?? await tx.user.create({
      data: {
        email, name: opts.name, company: opts.company,
        role: "MEMBER", status: "PENDING", passwordHash: passwordHash as string,
      },
    });

    const membership = await tx.membership.create({
      data: {
        userId: user.id,
        productId: product.id,
        status: "AWAITING_SIGNATURE",
        createdVia: opts.via,
        salesRepId: opts.salesRepId,
        summitCategoryId: opts.summitCategoryId,
        orgName: opts.orgName,
        orgNumber: opts.orgNumber,
        orgDocs: opts.orgDocs ?? [],
        ...chFields,
        // The fee is frozen here and printed in the contract below: what the
        // applicant signs is what they are charged, whatever the product's
        // price does afterwards.
        priceMinor: product.priceMinor, discountMinor: 0, totalMinor: product.priceMinor,
        contract: {
          create: {
            status: "SENT",
            docHtml: contractHtml(product.name, opts.name, product.priceMinor, product.billing === "ANNUAL"),
          },
        },
      },
    });

    await audit({
      actorId: opts.salesRepId ?? user.id, actorName: opts.name,
      action: "enrolment.start", entityType: "Membership", entityId: membership.id,
      after: { product: product.name, via: opts.via, totalMinor: product.priceMinor },
    }, tx);
    after.push(() => sendMail(
      user.email,
      `Your ${product.name} agreement is ready to sign`,
      `Hello ${opts.name}, your membership agreement has been generated. Sign it online to continue your enrolment.`
    ));

    return { membershipId: membership.id, userId: user.id, created: !existing };
  });
}

/** E-signature completion (simulated provider). AWAITING_SIGNATURE → AWAITING_PAYMENT.
 *  Records what was signed (a hash of the document) and from where. */
export async function markSigned(
  membershipId: string, signerName: string, signerEmail: string,
  evidence: { ip?: string; userAgent?: string } = {},
) {
  await atomic(async (tx, after) => {
    await lockMembership(tx, membershipId);
    const m = await tx.membership.findUniqueOrThrow({
      where: { id: membershipId }, include: { contract: true, product: true, user: true },
    });
    if (m.status !== "AWAITING_SIGNATURE" || !m.contract) throw new Error(`Cannot sign from state ${m.status}`);
    // A signature bound to an unproven email address is worthless.
    if (!m.user.emailVerifiedAt) throw new Error("Confirm your email address before signing the agreement.");

    const docHash = createHash("sha256").update(m.contract.docHtml).digest("hex");
    await tx.contract.update({
      where: { membershipId },
      data: {
        status: "SIGNED", signedAt: new Date(), signerName, signerEmail, docHash,
        signedIp: evidence.ip?.slice(0, 64), signedUserAgent: evidence.userAgent?.slice(0, 300),
      },
    });
    await tx.membership.update({ where: { id: membershipId }, data: { status: "AWAITING_PAYMENT" } });
    await audit({
      actorName: signerName, action: "contract.signed",
      entityType: "Membership", entityId: membershipId,
      after: { product: m.product.name, signerName, docHash },
    }, tx);
    after.push(() => sendMail(signerEmail, "Contract signed — one step left",
      `Thank you ${signerName}. Your signed agreement is stored on your record. Complete payment to activate your membership.`));
  });
}

/**
 * Activation, inside the caller's transaction and under the membership lock.
 * Idempotent: an already-active membership is left exactly as it is, so a
 * repeated payment callback or a second approval can never restart the
 * period or send a second welcome.
 */
async function activateTx(tx: Tx, after: AfterCommit, membershipId: string) {
  const m = await tx.membership.findUniqueOrThrow({
    where: { id: membershipId }, include: { user: true, product: true, contract: true },
  });
  if (m.status === "ACTIVE") return;
  if (m.status !== "AWAITING_PAYMENT" && m.status !== "PENDING_VERIFICATION") {
    throw new Error(`Cannot activate from state ${m.status}`);
  }
  if (m.contract?.status !== "SIGNED") throw new Error("Cannot activate before the contract is signed.");

  // Enterprise organisation gate (client change, Jul 13 notes): uploaded org
  // documents must be admin-verified before the account goes live. Signed +
  // paid + docs pending → PENDING_VERIFICATION, and verifyMembership() below
  // re-enters this function once an admin approves.
  const hasOrgDocs = Array.isArray(m.orgDocs) && (m.orgDocs as string[]).length > 0;
  if (hasOrgDocs && !m.verifiedAt) {
    if (m.status === "PENDING_VERIFICATION") return;
    await tx.membership.update({ where: { id: membershipId }, data: { status: "PENDING_VERIFICATION" } });
    await audit({
      action: "membership.pending_verification", entityType: "Membership", entityId: membershipId,
      after: { product: m.product.name, member: m.user.name, orgName: m.orgName, docs: (m.orgDocs as string[]).length },
    }, tx);
    // Rule-based verification first — after commit, because it calls
    // Companies House: a clean live match activates straight away (and sends
    // the welcome email instead).
    after.push(async () => {
      if ((await autoVerifyOrganisation(membershipId)) === "approved") return;
      await sendMail(m.user.email, "Documents received — verification in progress",
        `Hello ${m.user.name}, your agreement is signed and payment confirmed. Your organisation documents are now with our verification team — this is usually completed the same day, and your membership activates the moment it clears.`);
    });
    return;
  }

  const start = new Date();
  let end: Date;
  if (m.product.billing === "ANNUAL") {
    end = new Date(start.getTime() + YEAR_MS);
  } else {
    // Temporary membership: time-limited to its Summit — event date + 7 days (DECISIONS #9).
    const cat = m.summitCategoryId
      ? await tx.summitCategory.findUnique({
          where: { id: m.summitCategoryId },
          include: { summit: { include: { event: true } } },
        })
      : null;
    end = cat
      ? new Date(cat.summit.event.startsAt.getTime() + 7 * 24 * 3600 * 1000)
      : new Date(start.getTime() + 30 * 24 * 3600 * 1000);
  }

  await tx.membership.update({
    where: { id: membershipId },
    data: { status: "ACTIVE", periodStart: start, periodEnd: end },
  });
  await tx.user.update({ where: { id: m.userId }, data: { status: "ACTIVE" } });

  // Temporary members enter the intent-letter workflow the moment they activate.
  if (m.summitCategoryId) {
    await tx.slotApplication.upsert({
      where: { categoryId_userId: { categoryId: m.summitCategoryId, userId: m.userId } },
      create: { categoryId: m.summitCategoryId, userId: m.userId, status: "INVITED" },
      update: {},
    });
  }
  await audit({
    action: "membership.activate", entityType: "Membership", entityId: membershipId,
    after: { product: m.product.name, member: m.user.name },
  }, tx);
  after.push(() => notify(m.userId, {
    kind: "membership", title: `Your ${m.product.name} is active`,
    body: "Welcome. Your benefits are open in your dashboard.", href: "/portal/dashboard",
  }));
  after.push(() => sendMail(m.user.email, `Welcome — your ${m.product.name} is active`,
    `Hello ${m.user.name}, your membership is now active. Sign in to your dashboard to explore your benefits.`));
  // Mentoring tiers get a mentor without waiting for staff (manual override:
  // assignMentorAction). After commit, so an assignment problem can never
  // undo an activation.
  after.push(() => autoAssignMentor(membershipId));
}

export type AutoVerifyOutcome = "approved" | "exception" | "skipped";

/**
 * Automatic organisation verification. Re-runs the LIVE Companies House check
 * at decision time and approves only a clean match (see evaluateCleanMatch).
 * Anything else stays PENDING_VERIFICATION for staff with the reason stored
 * on the membership (autoVerifyReason) and in the audit log.
 *
 * Idempotent and race-safe: the membership is claimed by stamping
 * autoVerifyAt in a conditional update, so it is evaluated at most once no
 * matter how often the tick sweep runs. Returns "skipped" when switched off,
 * already evaluated, or no longer pending.
 */
export async function autoVerifyOrganisation(membershipId: string): Promise<AutoVerifyOutcome> {
  if (!(await automationEnabled(AUTOMATION.orgVerify))) return "skipped";

  const now = new Date();
  const claim = await db.membership.updateMany({
    where: { id: membershipId, status: "PENDING_VERIFICATION", autoVerifyAt: null, verifiedAt: null },
    data: { autoVerifyAt: now },
  });
  if (claim.count === 0) return "skipped";

  const m = await db.membership.findUniqueOrThrow({
    where: { id: membershipId }, include: { user: true, product: true },
  });

  const exception = async (reasons: string[], extra: Record<string, string | boolean | null> = {}) => {
    const reason = reasons.join("; ");
    await db.membership.update({
      where: { id: membershipId },
      data: { autoVerifyOutcome: "exception", autoVerifyReason: reason },
    });
    await audit({
      actorName: AUTOMATION_ACTOR, action: "verification.auto_exception",
      entityType: "Membership", entityId: membershipId,
      after: { member: m.user.name, orgName: m.orgName, orgNumber: m.orgNumber, ...extra },
      reason: `Left for staff review: ${reason}`,
    });
    return "exception" as const;
  };

  if (m.rejectedReason) return exception(["staff previously requested corrections on this application"]);
  if (!m.orgNumber || !m.orgName) return exception(["no company name/number supplied"]);

  // A failed lookup is an exception for staff, not a crash: the claim above
  // is already spent, so throwing here would strand the application.
  let check: Awaited<ReturnType<typeof checkCompany>>;
  try {
    check = await checkCompany(m.orgNumber, m.orgName, m.user.name);
  } catch (e) {
    return exception([`Companies House lookup failed (${e instanceof Error ? e.message : "unknown error"}) — use Re-check`]);
  }
  await db.membership.update({
    where: { id: membershipId },
    data: {
      chStatus: check.status, chOfficialName: check.officialName,
      chIncorporatedAt: check.incorporatedAt, chNameMatches: check.nameMatches,
      chCheckedAt: now, chSimulated: check.simulated,
      chOfficers: check.officers, chDirectorMatch: check.directorMatch,
    },
  });
  const { clean, reasons } = evaluateCleanMatch(check, m.user.name);
  const evidence = {
    chStatus: check.status, officialName: check.officialName,
    nameMatches: check.nameMatches, directorMatch: check.directorMatch, simulated: check.simulated,
  };
  if (!clean) return exception(reasons, evidence);

  const reason =
    `Automatic: Companies House ${m.orgNumber} is active, registered name "${check.officialName}" matches, ` +
    `and ${m.user.name} is a listed current officer.`;
  // Staff may have decided while the lookup ran — the lock makes one winner.
  const approved = await atomic(async (tx, after) => {
    await lockMembership(tx, membershipId);
    const cur = await tx.membership.findUniqueOrThrow({ where: { id: membershipId } });
    if (cur.status !== "PENDING_VERIFICATION" || cur.verifiedAt) return false;
    await tx.membership.update({
      where: { id: membershipId },
      data: {
        verifiedAt: now, verifiedById: null,
        autoVerifyOutcome: "approved", autoVerifyReason: reason,
      },
    });
    await audit({
      actorName: AUTOMATION_ACTOR, action: "verification.auto_approve",
      entityType: "Membership", entityId: membershipId,
      after: { member: m.user.name, orgName: m.orgName, orgNumber: m.orgNumber, automatic: true, ...evidence },
      reason,
    }, tx);
    await activateTx(tx, after, membershipId); // gate now passes → activation + welcome email
    return true;
  });
  if (!approved) return "skipped";
  return "approved";
}

/** Admin decision on an organisation's uploaded documents (§verification queue).
 *  Approve → records verifier and completes the normal activation.
 *  Reject → stays PENDING_VERIFICATION with a logged reason; member is emailed. */
export async function verifyMembership(
  membershipId: string,
  decision: "approve" | "reject",
  admin: { id: string; name: string },
  reason?: string,
) {
  if (decision === "reject" && !reason?.trim()) throw new Error("A reason is required to reject verification.");

  await atomic(async (tx, after) => {
    // Two staff deciding at once, or staff racing the automatic rule: the
    // lock queues them and the second sees the first one's result.
    await lockMembership(tx, membershipId);
    const m = await tx.membership.findUniqueOrThrow({
      where: { id: membershipId }, include: { user: true, product: true },
    });
    if (m.status !== "PENDING_VERIFICATION") throw new Error(`Membership is ${m.status}, not pending verification.`);
    if (m.verifiedAt) throw new Error("This organisation has already been verified.");

    if (decision === "approve") {
      await tx.membership.update({
        where: { id: membershipId },
        data: { verifiedById: admin.id, verifiedAt: new Date(), rejectedReason: null },
      });
      await audit({
        actorId: admin.id, actorName: admin.name, action: "verification.approve",
        entityType: "Membership", entityId: membershipId,
        after: { member: m.user.name, orgName: m.orgName },
      }, tx);
      await activateTx(tx, after, membershipId); // gate now passes → full activation + welcome email
    } else {
      await tx.membership.update({ where: { id: membershipId }, data: { rejectedReason: reason } });
      await audit({
        actorId: admin.id, actorName: admin.name, action: "verification.reject",
        entityType: "Membership", entityId: membershipId,
        after: { member: m.user.name, orgName: m.orgName }, reason,
      }, tx);
      after.push(() => notify(m.userId, {
        kind: "verification", title: "We need another look at your documents",
        body: reason, href: `/status/${membershipId}`,
      }));
      after.push(() => sendMail(m.user.email, "We need another look at your documents",
        `Hello ${m.user.name}, our verification team reviewed your organisation documents and needs a correction before we can activate your membership: ${reason}. Please reply to this email with the corrected documents, or contact the membership office.`));
    }
  });
}

/**
 * Simulated one-time card payment. AWAITING_PAYMENT → ACTIVE.
 *
 * The shape a real gateway's confirmation handler must keep: take the
 * membership lock, check the state under it, then write the ledger row and
 * the activation in the same transaction. A second click or a repeated
 * callback waits on the lock, then finds the membership no longer awaiting
 * payment and stops — one payment, one ledger row, one activation.
 */
export async function mockCardPayment(membershipId: string) {
  await atomic(async (tx, after) => {
    await lockMembership(tx, membershipId);
    const m = await tx.membership.findUniqueOrThrow({
      where: { id: membershipId }, include: { product: true, discount: true },
    });
    if (m.status !== "AWAITING_PAYMENT") throw new Error(`Cannot pay from state ${m.status}`);

    // Wallet credits the amount ACTUALLY PAID (DECISIONS #11).
    await credit(tx, after, {
      userId: m.userId, membershipId, type: "CHARGE", amountMinor: chargeFor(m),
      provider: "MOCK_CARD", reason: `${m.product.name} — full payment (simulated card)`,
    });
    await activateTx(tx, after, membershipId);
  });
}

/**
 * Money has arrived through the payment gateway for one checkout. Called by
 * the webhook AND by the return page — whichever gets there first does the
 * work, the other finds it done. Same shape as mockCardPayment: membership
 * lock, state checked under it, ledger + activation in one transaction.
 *
 * `paidMinor` is what the gateway says it took. It must equal what the
 * checkout was opened for; anything else is recorded as failed, not credited.
 */
export async function settleGatewayPayment(input: {
  checkoutSessionId: string; paymentIntentId: string; paidMinor: number; currency: string; receiptUrl?: string | null;
}): Promise<"settled" | "already_settled" | "duplicate" | "mismatch" | "unknown"> {
  const payment = await db.payment.findUnique({ where: { checkoutSessionId: input.checkoutSessionId } });
  if (!payment) return "unknown";

  return atomic(async (tx, after) => {
    await lockMembership(tx, payment.membershipId);
    const p = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
    if (p.status === "SUCCEEDED") return "already_settled";

    if (input.paidMinor !== p.amountMinor || input.currency.toUpperCase() !== p.currency) {
      await tx.payment.update({ where: { id: p.id }, data: { status: "FAILED", paymentIntentId: input.paymentIntentId } });
      await audit({
        action: "payment.amount_mismatch", entityType: "Payment", entityId: p.id,
        after: { expectedMinor: p.amountMinor, paidMinor: input.paidMinor, currency: input.currency },
        reason: "Gateway amount differs from the checkout amount — not credited; review in the Stripe dashboard.",
      }, tx);
      return "mismatch";
    }

    const m = await tx.membership.findUniqueOrThrow({
      where: { id: p.membershipId }, include: { product: true, user: true },
    });
    // Two checkouts were both paid for one membership: the money is real, so
    // it is recorded, but it buys nothing — flagged for staff to refund.
    const duplicate = m.status !== "AWAITING_PAYMENT";

    await tx.payment.update({
      where: { id: p.id },
      data: {
        status: "SUCCEEDED", paidAt: new Date(), duplicate,
        paymentIntentId: input.paymentIntentId, receiptUrl: input.receiptUrl ?? null,
      },
    });
    await tx.ledgerEntry.create({
      // Not credit(): the wallet/threshold evaluation runs below for a normal
      // payment, and must not run at all for a duplicate.
      data: {
        userId: m.userId, membershipId: m.id, type: "CHARGE", amountMinor: p.amountMinor, currency: p.currency,
        provider: "STRIPE_CARD", providerRef: input.paymentIntentId, walletEligible: !duplicate,
        reason: duplicate
          ? `${m.product.name} — DUPLICATE card payment, to be refunded`
          : `${m.product.name} — full payment (card)`,
      },
    });
    await audit({
      actorId: m.userId, actorName: m.user.name,
      action: duplicate ? "payment.duplicate" : "payment.succeeded", entityType: "Payment", entityId: p.id,
      after: { amountMinor: p.amountMinor, paymentIntentId: input.paymentIntentId, membershipId: m.id },
    }, tx);
    if (duplicate) return "duplicate";

    await reevaluateWallet(tx, after, m.userId);
    await activateTx(tx, after, m.id);
    after.push(() => notify(m.userId, {
      kind: "payment", title: `Payment received: ${pounds(p.amountMinor)}`,
      body: `For ${m.product.name}. Your receipt is under Membership & wallet.`, href: "/portal/membership",
    }));
    after.push(() => sendMail(m.user.email, "Payment received — thank you",
      `Hello ${m.user.name}, we have received your payment of ${pounds(p.amountMinor)} for ${m.product.name}.` +
      (input.receiptUrl ? ` Your receipt: ${input.receiptUrl}` : "") +
      ` You can see all your payments under Membership & wallet in your dashboard.`));
    return "settled";
  });
}

/** Simulated Direct Debit: mandate + first instalment confirms activation. */
export async function startDirectDebit(membershipId: string, months: 3 | 6) {
  await atomic(async (tx, after) => {
    await lockMembership(tx, membershipId);
    const m = await tx.membership.findUniqueOrThrow({
      where: { id: membershipId }, include: { product: true, discount: true },
    });
    if (m.status !== "AWAITING_PAYMENT") throw new Error(`Cannot start Direct Debit from state ${m.status}`);
    if (!m.product.allowsDirectDebit) throw new Error("Direct Debit is not available on this membership.");

    // Same total as paying by card. Rounded down per instalment; the last
    // one carries the remainder (instalmentAmount).
    const totalMinor = chargeFor(m);
    const plan = await tx.paymentPlan.create({
      data: {
        membershipId, months, totalMinor, instalmentMinor: Math.floor(totalMinor / months), collected: 1,
        nextCollectionAt: new Date(Date.now() + 30 * 24 * 3600 * 1000),
      },
    });
    await credit(tx, after, {
      userId: m.userId, membershipId, type: "INSTALMENT", amountMinor: instalmentAmount(plan, 1),
      provider: "MOCK_DD", reason: `Direct Debit instalment 1 of ${months} (simulated Bacs)`, instalmentNo: 1,
    });
    await activateTx(tx, after, membershipId);
  });
}

export type CollectionOutcome = "collected" | "not_due" | "plan_cancelled";

/**
 * Collect the next DD instalment — the scheduler (`dueBy` set: only if it has
 * fallen due) or a staff member (no `dueBy`: collect now; `instalment` says
 * which one they asked for, so asking twice collects once).
 *
 * Both paths queue on the plan's row lock and read `collected` under it, so
 * they can never take the same instalment; the ledger's unique
 * (membershipId, instalmentNo) key is the database's own backstop. A plan
 * whose membership has ended is cancelled instead of charged.
 */
export async function collectNextInstalment(
  membershipId: string,
  opts: { actor?: { id: string; name: string }; dueBy?: Date; instalment?: number } = {},
): Promise<CollectionOutcome> {
  return atomic(async (tx, after) => {
    await lockPaymentPlan(tx, membershipId);
    const plan = await tx.paymentPlan.findUniqueOrThrow({
      where: { membershipId }, include: { membership: { include: { product: true, user: true } } },
    });
    const scheduled = Boolean(opts.dueBy);
    if (plan.status !== "ACTIVE") {
      if (scheduled) return "not_due";
      throw new Error(`Plan is ${plan.status}`);
    }
    if (plan.collected >= plan.months) {
      if (scheduled) return "not_due";
      throw new Error("Plan already fully collected.");
    }
    if (opts.dueBy && (!plan.nextCollectionAt || plan.nextCollectionAt > opts.dueBy)) return "not_due";

    const live = plan.membership.status === "ACTIVE" || plan.membership.status === "PENDING_VERIFICATION";
    if (!live) {
      await tx.paymentPlan.update({ where: { membershipId }, data: { status: "CANCELLED", nextCollectionAt: null } });
      await audit({
        actorId: opts.actor?.id, actorName: opts.actor?.name,
        action: "dd.plan_cancelled", entityType: "PaymentPlan", entityId: plan.id,
        after: { membershipStatus: plan.membership.status, collected: plan.collected, months: plan.months },
        reason: "Membership is no longer live — collection stopped.",
      }, tx);
      return "plan_cancelled";
    }

    const n = plan.collected + 1;
    // A staff request names the instalment it meant; if that one has already
    // been taken (double-click, stale page), there is nothing to do.
    if (opts.instalment && opts.instalment !== n) return "not_due";
    const amountMinor = instalmentAmount(plan, n);
    await credit(tx, after, {
      userId: plan.membership.userId, membershipId, type: "INSTALMENT",
      amountMinor, provider: "MOCK_DD",
      reason: `Direct Debit instalment ${n} of ${plan.months} (simulated Bacs)`,
      createdById: opts.actor?.id, instalmentNo: n,
    });
    await tx.paymentPlan.update({
      where: { membershipId },
      data: {
        collected: n,
        status: n >= plan.months ? "COMPLETE" : "ACTIVE",
        nextCollectionAt: n >= plan.months ? null : new Date(Date.now() + 30 * 24 * 3600 * 1000),
      },
    });
    after.push(() => notify(plan.membership.userId, {
      kind: "payment", title: `Instalment ${n} of ${plan.months} collected`,
      body: `£${(amountMinor / 100).toFixed(2)} for ${plan.membership.product.name}.`, href: "/portal/membership",
    }));
    after.push(() => sendMail(
      plan.membership.user.email,
      `Direct Debit instalment ${n} of ${plan.months} collected`,
      `We have collected £${(amountMinor / 100).toFixed(2)} for your ${plan.membership.product.name}.`
    ));
    return "collected";
  });
}
