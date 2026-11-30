"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/server/db";
import { headers } from "next/headers";
import { burnPasswordCheck, createSession, currentUser, destroySession, verifyPassword } from "@/server/auth";
import { clearLimit, clientIp, ipFrom, isLimited, rateLimit } from "@/server/rate-limit";
import { requestPasswordReset, resetPassword } from "@/server/password-reset";
import { paymentsLive, startCheckout } from "@/server/payments/stripe";
import { demoAccountsBlocked, isDemoEmail } from "@/server/go-live";
import { enrolmentAccess, safeEnrolmentReturn } from "@/server/enrolment-access";
import { ROLE_HOME } from "@/server/rbac";
import { startEnrolment, markSigned, mockCardPayment, startDirectDebit } from "@/server/enrolment";
import { checkCompany, isValidCompanyNumber } from "@/server/companies-house";
import { issueEmailCode, confirmEmailCode } from "@/server/email-verification";

// Brute-force guard, counted in Postgres so it holds across instances and
// restarts (src/server/rate-limit.ts). Failed sign-ins are counted three ways:
//  - this address from this network: 5 → the ordinary "you mistyped" lock,
//    which someone elsewhere cannot trigger against you
//  - this address from anywhere: 20 → a spread-out attack on one account
//  - this network against any address: 50 → password spraying
const WINDOW = 15 * 60;
const TOO_MANY = { error: "Too many attempts — try again in a few minutes." };

export async function loginAction(_prev: { error?: string } | undefined, formData: FormData) {
  const email = String(formData.get("email") ?? "").toLowerCase().trim().slice(0, 254);
  const password = String(formData.get("password") ?? "").slice(0, 200);
  const ip = await clientIp();

  if (
    (await isLimited("login-pair", `${email}|${ip}`, 5)) ||
    (await isLimited("login-email", email, 20)) ||
    (await isLimited("login-ip", ip, 50))
  ) return TOO_MANY;

  // Demo accounts (one published password) cannot sign in on a live site.
  const user = isDemoEmail(email) && demoAccountsBlocked() ? null : await db.user.findUnique({ where: { email } });
  if (!user) await burnPasswordCheck(password); // same time taken as a real check
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    await rateLimit("login-pair", `${email}|${ip}`, 5, WINDOW);
    await rateLimit("login-email", email, 20, WINDOW);
    await rateLimit("login-ip", ip, 50, WINDOW);
    return { error: "Invalid email or password." };
  }
  await clearLimit("login-pair", `${email}|${ip}`);
  if (user.status === "SUSPENDED") return { error: "This account is suspended." };
  await createSession(user.id, user.role);
  // Someone sent here from an enrolment step goes back to it; the step
  // itself re-checks that this account may open it.
  const next = safeEnrolmentReturn(formData.get("next"));
  if (next) redirect(next);
  // An applicant who has not yet proven their email address goes straight
  // back to that step with a fresh code, not into the portal.
  if (user.role === "MEMBER" && !user.emailVerifiedAt) {
    const open = await db.membership.findFirst({
      where: { userId: user.id, status: { in: ["AWAITING_SIGNATURE", "AWAITING_PAYMENT"] } },
      orderBy: { createdAt: "desc" },
    });
    if (open) {
      if ((await rateLimit("email-resend-min", user.id, 1, 60)).ok) await issueEmailCode(user.id);
      redirect(`/verify-email/${open.id}`);
    }
  }
  redirect(ROLE_HOME[user.role]);
}

export async function logoutAction() {
  await destroySession();
  redirect("/");
}

/** Live, pre-submit preview — applicant sees the Companies House match
 *  instantly as they type, before the account even exists. Nothing is
 *  persisted here; the authoritative check re-runs inside startEnrolment(). */
export async function previewCompanyCheckAction(orgNumber: string, orgName: string, applicantName = "") {
  if (!orgNumber?.trim() || !orgName?.trim()) return null;
  // Public and unauthenticated: capped per visitor so it cannot be used to
  // spend the Companies House quota that real verifications depend on.
  if (!(await rateLimit("ch-preview", await clientIp(), 40, 5 * 60)).ok) return null;
  return checkCompany(orgNumber.trim(), orgName.trim(), applicantName.trim());
}

/** Resend the 6-digit code from the verify-email step. */
export async function resendEmailCodeAction(_prev: { error?: string; sent?: boolean } | undefined, formData: FormData) {
  const membershipId = String(formData.get("membershipId"));
  const m = await db.membership.findUnique({ where: { id: membershipId } });
  if (!m || !(await enrolmentAccess(m))) return { error: "Application not found." };
  // One a minute, five an hour — a code cannot be used to flood an inbox.
  if (
    !(await rateLimit("email-resend-min", m.userId, 1, 60)).ok ||
    !(await rateLimit("email-resend-hour", m.userId, 5, 3600)).ok
  ) return { error: "A code was sent a moment ago — wait a minute before asking for another." };
  await issueEmailCode(m.userId);
  return { sent: true };
}

/** Confirm the emailed code, then continue to the contract. */
export async function confirmEmailCodeAction(_prev: { error?: string } | undefined, formData: FormData) {
  const membershipId = String(formData.get("membershipId"));
  const code = String(formData.get("code") ?? "");
  const m = await db.membership.findUnique({ where: { id: membershipId } });
  if (!m || !(await enrolmentAccess(m))) return { error: "Application not found." };

  const result = await confirmEmailCode(m.userId, code);
  if (!result.ok) return { error: result.error ?? "Could not confirm that code." };
  redirect(`/sign/${membershipId}`);
}

const EnrolSchema = z.object({
  name: z.string().trim().min(2, "Please enter your full name.").max(120, "That name is too long."),
  email: z.string().trim().toLowerCase().email("Please enter a valid email address.").max(254),
  company: z.string().trim().max(160).optional(),
  password: z.string().min(8, "Password must be at least 8 characters.").max(200),
  productCode: z.string().max(40),
});

export async function startEnrolmentAction(_prev: { error?: string } | undefined, formData: FormData) {
  const parsed = EnrolSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    company: formData.get("company") || undefined,
    password: formData.get("password"),
    productCode: formData.get("productCode"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const summitCategoryId = String(formData.get("summitCategoryId") || "") || undefined;

  // An email that already has an account can only be used by the person
  // signed in as that account. Knowing someone's address must never be
  // enough to start, find or continue an application in their name — so
  // this runs before anything is stored.
  const existing = await db.user.findUnique({ where: { email: parsed.data.email } });
  if (existing) {
    const viewer = await currentUser();
    if (viewer?.id !== existing.id) {
      return { error: "An account with this email already exists. Sign in to continue your application." };
    }
    const open = await db.membership.findFirst({
      where: { userId: existing.id, status: { in: ["DRAFT", "AWAITING_SIGNATURE", "AWAITING_PAYMENT"] } },
    });
    if (open) redirect(`/sign/${open.id}`);
  }

  // Business memberships (Enterprise tiers AND the event-linked Temporary
  // membership) must supply organisation details + documents at enrolment;
  // these are verified by staff before activation. Must stay in step with the
  // `org` prop on EnrolForm — only the Individual tier is exempt.
  const isOrgTier = parsed.data.productCode !== "INDIVIDUAL";
  let orgName: string | undefined, orgNumber: string | undefined;
  const orgDocs: string[] = [];
  if (isOrgTier) {
    orgName = String(formData.get("orgName") ?? "").trim() || undefined;
    orgNumber = String(formData.get("orgNumber") ?? "").trim() || undefined;
    if (!orgName) return { error: "Enter your organisation's registered name." };
    // Company registration number is mandatory — it is how we verify the
    // organisation against Companies House. No number, no enrolment.
    if (!orgNumber) return { error: "Enter your company registration number so we can verify your organisation." };
    // Reject malformed company numbers outright rather than letting a
    // meaningless value flow through and look "checked".
    if (!isValidCompanyNumber(orgNumber)) {
      return { error: "That company registration number isn't valid. UK numbers are 8 digits (e.g. 14499310), or 2 letters followed by 6 digits (e.g. SC123456)." };
    }
    const files = formData.getAll("orgDocs").filter((f): f is File => f instanceof File && f.size > 0);
    if (files.length === 0) return { error: "Upload at least one organisation document (e.g. certificate of incorporation)." };
    if (files.length > 5) return { error: "Upload at most 5 organisation documents." };
    const { saveUpload } = await import("@/server/storage");
    try {
      for (const f of files) orgDocs.push(await saveUpload(f, "orgdoc"));
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Could not store that document." };
    }
  }

  let result: { membershipId: string; userId: string; created: boolean };
  try {
    result = await startEnrolment({
      ...parsed.data, via: "ONLINE", summitCategoryId,
      orgName, orgNumber, orgDocs: orgDocs.length ? orgDocs : undefined,
      company: parsed.data.company ?? orgName,
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not start enrolment." };
  }
  const { membershipId, userId, created } = result;
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  // A session is issued only for the account this request just created.
  // An existing account reaches here already signed in (checked above).
  if (created) await createSession(user.id, "MEMBER"); // pending member session so they can sign & pay

  // Prove they own the address before anything gets signed in their name.
  if (!user.emailVerifiedAt) {
    await issueEmailCode(user.id);
    redirect(`/verify-email/${membershipId}`);
  }
  redirect(`/sign/${membershipId}`);
}

export async function signContractAction(_prev: { error?: string } | undefined, formData: FormData) {
  const membershipId = String(formData.get("membershipId"));
  const signerName = String(formData.get("signerName") ?? "").trim();
  const agreed = formData.get("agreed") === "on";
  if (signerName.length < 2) return { error: "Type your full legal name to sign." };
  if (!agreed) return { error: "You must confirm you have read the agreement." };

  const m = await db.membership.findUnique({ where: { id: membershipId }, include: { user: true } });
  if (!m || !(await enrolmentAccess(m))) return { error: "Enrolment not found." };
  try {
    const h = await headers();
    await markSigned(membershipId, signerName.slice(0, 120), m.user.email, {
      ip: ipFrom(h), userAgent: h.get("user-agent") ?? undefined,
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not sign." };
  }
  redirect(`/pay/${membershipId}`);
}

export async function payCardAction(_prev: { error?: string } | undefined, formData: FormData) {
  const membershipId = String(formData.get("membershipId"));
  const m = await db.membership.findUnique({ where: { id: membershipId } });
  if (!m || !(await enrolmentAccess(m))) return { error: "Enrolment not found." };

  // Real payments: hand over to Stripe's hosted checkout. Nothing is marked
  // paid here — that happens only when Stripe confirms it.
  if (paymentsLive()) {
    if (!(await rateLimit("checkout", membershipId, 10, 3600)).ok) return TOO_MANY;
    let url: string;
    try {
      url = await startCheckout(membershipId);
    } catch (e) {
      console.error("[stripe] checkout failed", e);
      return { error: "We could not open the secure payment page. Please try again in a moment." };
    }
    redirect(url);
  }

  try {
    await mockCardPayment(membershipId);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Payment failed." };
  }
  redirect(`/status/${membershipId}`);
}

export async function payDirectDebitAction(_prev: { error?: string } | undefined, formData: FormData) {
  const membershipId = String(formData.get("membershipId"));
  const months = Number(formData.get("months")) === 3 ? 3 : 6;
  // The instalment plan is still simulated. Once real card payments are on it
  // must not be reachable, or it would activate a membership for nothing.
  if (paymentsLive()) return { error: "Direct Debit instalments are not available online yet — please pay by card or contact the membership office." };
  const m = await db.membership.findUnique({ where: { id: membershipId } });
  if (!m || !(await enrolmentAccess(m))) return { error: "Enrolment not found." };
  try {
    await startDirectDebit(membershipId, months as 3 | 6);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not set up Direct Debit." };
  }
  redirect(`/status/${membershipId}`);
}

/** Step 1 of password recovery. Always answers the same way, so it cannot be
 *  used to find out which addresses have accounts. */
export async function forgotPasswordAction(_prev: { error?: string; sent?: boolean } | undefined, formData: FormData) {
  const email = String(formData.get("email") ?? "").toLowerCase().trim().slice(0, 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter your email address." };
  const ip = await clientIp();
  const allowed =
    (await rateLimit("reset-email", email, 3, 3600)).ok && (await rateLimit("reset-ip", ip, 10, 3600)).ok;
  if (allowed) await requestPasswordReset(email);
  return { sent: true };
}

const NewPassword = z.object({
  password: z.string().min(8, "Password must be at least 8 characters.").max(200),
  confirm: z.string(),
}).refine((v) => v.password === v.confirm, { message: "The two passwords do not match." });

/** Step 2: the emailed link. Single use; signs the account out everywhere. */
export async function resetPasswordAction(_prev: { error?: string } | undefined, formData: FormData) {
  const parsed = NewPassword.safeParse({ password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  if (!(await rateLimit("reset-use", await clientIp(), 10, 3600)).ok) return TOO_MANY;
  const { ok } = await resetPassword(String(formData.get("token") ?? ""), parsed.data.password);
  if (!ok) return { error: "This link has expired or has already been used. Ask for a new one." };
  redirect("/login?reset=1");
}
