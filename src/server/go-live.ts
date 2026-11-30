import "server-only";
import crypto from "crypto";
import type { Role, User } from "@prisma/client";
import { getServerEnv } from "@/env";
import { db } from "./db";
import { audit } from "./audit";
import { hashPassword } from "./auth";
import { issueResetLink } from "./password-reset";
import { sendMail } from "./mail";
import { paymentsLive } from "./payments/stripe";
import { contractTemplateIsPlaceholder } from "./enrolment";
import { storagePersistent } from "./storage";

/**
 * Going live: getting from a database that was filled by the demo seed to one
 * that holds only real people.
 *
 * Demo accounts are the ones the seed creates — every one has an address on
 * the made-up `.demo` top-level domain (admin@platform.demo, alice@member.demo
 * …), and they all share one published password. A real address can never end
 * in `.demo`, so that suffix is the whole definition.
 */
export const isDemoEmail = (email: string) => email.toLowerCase().endsWith(".demo");

/** Demo accounts work on a developer's machine, and on a deployed site only
 *  when SHOW_DEMO_LOGINS=true has been set on purpose. Otherwise they cannot
 *  sign in at all — whether or not they have been removed yet. */
export const demoAccountsBlocked = () =>
  process.env.NODE_ENV === "production" && getServerEnv().SHOW_DEMO_LOGINS !== "true";

const realAdmins = () =>
  db.user.count({ where: { role: "ADMIN", status: "ACTIVE", NOT: { email: { endsWith: ".demo" } } } });

/**
 * Create the first real administrator and return a one-time link for them to
 * set their password. Works only while no real admin exists — after that,
 * admins are invited from Admin → Settings by someone already signed in.
 */
export async function createFirstAdmin(rawEmail: string, rawName: string): Promise<{ link: string } | { error: string }> {
  const email = rawEmail.toLowerCase().trim();
  const name = rawName.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return { error: "Enter a valid email address." };
  if (isDemoEmail(email)) return { error: "Use a real email address." };
  if (name.length < 2 || name.length > 120) return { error: "Enter the administrator's name." };
  if ((await realAdmins()) > 0) return { error: "An administrator already exists. Invite further staff from Admin → Settings." };
  if (await db.user.findUnique({ where: { email } })) return { error: "That address already has an account." };

  const user = await db.user.create({
    data: {
      email, name, role: "ADMIN", status: "ACTIVE", emailVerifiedAt: new Date(),
      passwordHash: await hashPassword(crypto.randomBytes(32).toString("hex")), // unusable until they set one
    },
  });
  await audit({
    actorName: "Go-live bootstrap", action: "golive.first_admin", entityType: "User", entityId: user.id,
    after: { email, name },
  });
  return { link: await issueResetLink(user.id) };
}

const STAFF_ROLES: readonly Role[] = ["ADMIN", "SALES_REP", "MENTOR", "INVESTOR", "CONSULTANT"];

/** Invite a member of staff or a partner. They receive a link to set their
 *  own password; nobody else ever knows it. Returns the link as well, for
 *  when mail delivery is not configured yet. */
export async function inviteStaff(actor: User, rawEmail: string, rawName: string, role: Role): Promise<{ link: string } | { error: string }> {
  const email = rawEmail.toLowerCase().trim();
  const name = rawName.trim();
  if (!STAFF_ROLES.includes(role)) return { error: "Choose a staff role." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || isDemoEmail(email)) return { error: "Enter a valid email address." };
  if (name.length < 2 || name.length > 120) return { error: "Enter their name." };
  if (await db.user.findUnique({ where: { email } })) return { error: "That address already has an account." };

  const user = await db.user.create({
    data: {
      email, name, role, status: "ACTIVE", emailVerifiedAt: new Date(),
      passwordHash: await hashPassword(crypto.randomBytes(32).toString("hex")),
    },
  });
  await audit({
    actorId: actor.id, actorName: actor.name, action: "staff.invite", entityType: "User", entityId: user.id,
    after: { email, name, role },
  });
  const link = await issueResetLink(user.id, 72 * 60);
  await sendMail(email, "You have been given access to 193 Countries Consortium",
    `Hello ${name}, ${actor.name} has created a ${role.replace("_", " ").toLowerCase()} account for you. ` +
    `Choose your password here: ${link} — the link works once and expires in 72 hours.`);
  return { link };
}

/** Switch a staff account off (signed out everywhere at once) or back on. */
export async function setStaffActive(actor: User, userId: string, active: boolean): Promise<{ error?: string }> {
  const target = await db.user.findUnique({ where: { id: userId } });
  if (!target || target.role === "MEMBER") return { error: "Not a staff account." };
  if (target.id === actor.id) return { error: "You cannot deactivate your own account." };
  if (!active && target.role === "ADMIN" && target.status === "ACTIVE" && !isDemoEmail(target.email) && (await realAdmins()) <= 1) {
    return { error: "This is the only administrator." };
  }
  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { status: active ? "ACTIVE" : "SUSPENDED" } }),
    ...(active ? [] : [db.session.deleteMany({ where: { userId } }), db.passwordReset.deleteMany({ where: { userId } })]),
  ]);
  await audit({
    actorId: actor.id, actorName: actor.name, action: active ? "staff.reactivate" : "staff.deactivate",
    entityType: "User", entityId: userId, after: { email: target.email, role: target.role },
  });
  return {};
}

/** What a purge would remove, and what it would touch on real people's records. */
export async function demoSummary() {
  const demo = await db.user.findMany({ where: { email: { endsWith: ".demo" } }, select: { id: true, role: true } });
  const ids = demo.map((u) => u.id);
  const [memberships, ledger, realMentored] = await Promise.all([
    db.membership.count({ where: { userId: { in: ids } } }),
    db.ledgerEntry.count({ where: { userId: { in: ids } } }),
    db.mentorAssignment.count({ where: { mentorId: { in: ids }, memberId: { notIn: ids } } }),
  ]);
  return {
    accounts: demo.length,
    staff: demo.filter((u) => u.role !== "MEMBER").length,
    memberships, ledger,
    /** Real members currently assigned to a demo mentor — they will need a new one. */
    realMentored,
  };
}

/**
 * Remove every demo account and everything that belongs to it, in one
 * transaction — it all goes or none of it does.
 *
 * The ledger and audit log are append-only by database trigger. Demo rows in
 * them were never real money or real actions, so the triggers are switched
 * off inside this transaction only, and are back on when it commits (or rolls
 * back). Real people's rows are never deleted: where one of them points at a
 * demo staff member (who enrolled them, who approved something) that pointer
 * is cleared.
 */
export async function purgeDemoData(actor: User): Promise<{ removed: Record<string, number> } | { error: string }> {
  if (actor.role !== "ADMIN" || isDemoEmail(actor.email)) return { error: "Only a real administrator can remove the demo data." };

  const removed = await db.$transaction(async (tx) => {
    const demo = await tx.user.findMany({ where: { email: { endsWith: ".demo" } }, select: { id: true } });
    const ids = demo.map((u) => u.id);
    if (ids.length === 0) return {} as Record<string, number>;
    const mids = (await tx.membership.findMany({ where: { userId: { in: ids } }, select: { id: true } })).map((m) => m.id);
    const assignments = { OR: [{ mentorId: { in: ids } }, { memberId: { in: ids } }] };
    const n: Record<string, number> = {};

    await tx.$executeRawUnsafe(`ALTER TABLE "LedgerEntry" DISABLE TRIGGER append_only`);
    await tx.$executeRawUnsafe(`ALTER TABLE "AuditLog" DISABLE TRIGGER append_only`);

    // Children first — every relation here is RESTRICT.
    n.investorInterests = (await tx.investorInterest.deleteMany({ where: { OR: [{ investorId: { in: ids } }, { pitch: { memberId: { in: ids } } }] } })).count;
    n.pitches = (await tx.pitch.deleteMany({ where: { memberId: { in: ids } } })).count;
    n.mentoringSessions = (await tx.mentoringSession.deleteMany({ where: { assignment: assignments } })).count;
    n.mentorAssignments = (await tx.mentorAssignment.deleteMany({ where: assignments })).count;
    n.articles = (await tx.article.deleteMany({ where: { memberId: { in: ids } } })).count;
    n.videoTasks = (await tx.videoTask.deleteMany({ where: { memberId: { in: ids } } })).count;
    n.eventRegistrations = (await tx.eventRegistration.deleteMany({ where: { userId: { in: ids } } })).count;
    n.slotApplications = (await tx.slotApplication.deleteMany({ where: { userId: { in: ids } } })).count;
    n.leads = (await tx.lead.deleteMany({ where: { salesRepId: { in: ids } } })).count;
    n.benefitUnlocks = (await tx.benefitUnlock.deleteMany({ where: { userId: { in: ids } } })).count;
    n.ledgerEntries = (await tx.ledgerEntry.deleteMany({ where: { OR: [{ userId: { in: ids } }, { membershipId: { in: mids } }] } })).count;
    n.payments = (await tx.payment.deleteMany({ where: { membershipId: { in: mids } } })).count;
    n.paymentPlans = (await tx.paymentPlan.deleteMany({ where: { membershipId: { in: mids } } })).count;
    n.contracts = (await tx.contract.deleteMany({ where: { membershipId: { in: mids } } })).count;
    n.memberships = (await tx.membership.deleteMany({ where: { id: { in: mids } } })).count;
    n.emails = (await tx.emailOutbox.deleteMany({ where: { toEmail: { endsWith: ".demo" } } })).count;
    n.auditRows = (await tx.auditLog.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { entityId: { in: [...ids, ...mids] } }] } })).count;

    // Real records that point at a demo staff member keep everything but the pointer.
    await tx.membership.updateMany({ where: { salesRepId: { in: ids } }, data: { salesRepId: null } });
    await tx.membership.updateMany({ where: { verifiedById: { in: ids } }, data: { verifiedById: null } });
    await tx.ledgerEntry.updateMany({ where: { createdById: { in: ids } }, data: { createdById: null } });
    await tx.benefitUnlock.updateMany({ where: { adminId: { in: ids } }, data: { adminId: null } });
    await tx.slotApplication.updateMany({ where: { decidedById: { in: ids } }, data: { decidedById: null } });
    await tx.article.updateMany({ where: { reviewerId: { in: ids } }, data: { reviewerId: null } });
    // Discount codes a demo admin approved: unused ones go, used ones pass to the real admin.
    n.discounts = (await tx.discount.deleteMany({ where: { approvedById: { in: ids }, memberships: { none: {} } } })).count;
    await tx.discount.updateMany({ where: { approvedById: { in: ids } }, data: { approvedById: actor.id } });

    n.accounts = (await tx.user.deleteMany({ where: { id: { in: ids } } })).count; // sessions + reset links cascade

    await tx.$executeRawUnsafe(`ALTER TABLE "LedgerEntry" ENABLE TRIGGER append_only`);
    await tx.$executeRawUnsafe(`ALTER TABLE "AuditLog" ENABLE TRIGGER append_only`);
    return n;
  }, { maxWait: 10_000, timeout: 60_000 });

  await audit({
    actorId: actor.id, actorName: actor.name, action: "golive.demo_purged",
    entityType: "System", entityId: "demo-data", after: removed,
    reason: "Demo accounts and their data removed before go-live.",
  });
  return { removed };
}

/** The state an administrator needs to see before telling anyone the site is live. */
export async function goLiveChecklist() {
  const env = getServerEnv();
  const [demo, admins] = await Promise.all([demoSummary(), realAdmins()]);
  return {
    demo, admins, contractIsPlaceholder: contractTemplateIsPlaceholder(),
    paymentsLive: paymentsLive(),
    webhookConfigured: Boolean(env.STRIPE_WEBHOOK_SECRET),
    mailConfigured: Boolean(env.POSTMARK_SERVER_TOKEN),
    companiesHouseLive: Boolean(env.COMPANIES_HOUSE_API_KEY),
    storagePersistent: storagePersistent(),
    demoLoginsShown: env.SHOW_DEMO_LOGINS === "true",
    appUrlSet: Boolean(env.APP_URL),
    cronSecretSet: Boolean(env.CRON_SECRET),
  };
}
