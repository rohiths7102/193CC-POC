"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/server/db";
import { requireUser } from "@/server/auth";
import { manualUnlock, credit } from "@/server/wallet";
import { atomic, lockUser } from "@/server/tx";
import { rateLimit } from "@/server/rate-limit";
import { notify } from "@/server/notify";
import { appUrl } from "@/lib/app-url";
import { inviteStaff, purgeDemoData, setStaffActive } from "@/server/go-live";
import type { Role } from "@prisma/client";
import { confirmApplication, cancelApplication } from "@/server/summit";
import { startEnrolment, collectNextInstalment, verifyMembership } from "@/server/enrolment";
import { audit } from "@/server/audit";
import { sendMail } from "@/server/mail";
import { checkCompany } from "@/server/companies-house";
import type { ArticleStatus, LeadStage, VideoStatus } from "@prisma/client";

/** The cached marketing pages that show prices, the Summit and its places. */
function revalidatePublic() {
  for (const p of ["/", "/summit", "/join", "/events/house-of-lords"]) revalidatePath(p);
}

// ── Admin: wallet & unlock overrides (reason mandatory, audited) ──
export async function manualUnlockAction(_prev: { error?: string } | undefined, formData: FormData) {
  const admin = await requireUser("manage_all_memberships");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!reason) return { error: "A reason is required — it is written to the audit log." };
  try {
    await manualUnlock({
      adminId: admin.id, adminName: admin.name,
      userId: String(formData.get("userId")), benefitKey: "main_event_delegate", reason,
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not unlock that benefit." };
  }
  revalidatePath("/portal/admin/members");
  return {};
}

export async function manualCreditAction(_prev: { error?: string } | undefined, formData: FormData) {
  const admin = await requireUser("manage_all_memberships");
  const amountMinor = Math.round(Number(formData.get("amount")) * 100);
  const reason = String(formData.get("reason") ?? "").trim();
  if (!reason) return { error: "A reason is required for manual ledger entries." };
  if (!Number.isFinite(amountMinor) || amountMinor === 0) return { error: "Enter a non-zero amount." };
  // One manual entry never exceeds £100,000 — a typo guard, and well inside
  // what the integer column can hold.
  if (Math.abs(amountMinor) > 10_000_000) return { error: "A single manual entry is limited to £100,000." };
  const userId = String(formData.get("userId"));
  if (!(await db.user.findUnique({ where: { id: userId }, select: { id: true } }))) return { error: "Member not found." };

  // Ledger row and its audit row commit together. A refund is checked, under
  // the member's lock, against what the ledger says they have actually paid.
  const refused = await atomic(async (tx, after) => {
    await lockUser(tx, userId);
    if (amountMinor < 0) {
      const paid = await tx.ledgerEntry.aggregate({ where: { userId }, _sum: { amountMinor: true } });
      if ((paid._sum.amountMinor ?? 0) + amountMinor < 0) {
        return `A refund cannot exceed what this member has paid (£${((paid._sum.amountMinor ?? 0) / 100).toFixed(2)}).`;
      }
    }
    await credit(tx, after, {
      userId, type: amountMinor > 0 ? "ADJUSTMENT" : "REFUND",
      amountMinor, provider: "MANUAL", reason, createdById: admin.id,
    });
    await audit({
      actorId: admin.id, actorName: admin.name, action: "ledger.manual",
      entityType: "User", entityId: userId, after: { amountMinor }, reason,
    }, tx);
    return null;
  });
  if (refused) return { error: refused };
  revalidatePath("/portal/admin/payments");
  return {};
}

export async function collectInstalmentAction(formData: FormData) {
  const actor = await requireUser("manage_all_memberships");
  // The button names the instalment it was drawn for, so a double-click (or
  // a stale page) collects that one instalment once, not the next one too.
  const instalment = Number(formData.get("instalment"));
  await collectNextInstalment(String(formData.get("membershipId")), {
    actor: { id: actor.id, name: actor.name },
    ...(Number.isInteger(instalment) && instalment > 0 ? { instalment } : {}),
  });
  revalidatePath("/portal/admin/payments");
  revalidatePath("/portal/admin/members");
}

/** Email a member the link to pay for a signed-but-unpaid membership. The
 *  link opens their own payment page once they are signed in. */
export async function sendPaymentLinkAction(formData: FormData) {
  const actor = await requireUser("manage_all_memberships");
  const membershipId = String(formData.get("membershipId"));
  const m = await db.membership.findUnique({ where: { id: membershipId }, include: { user: true, product: true } });
  if (!m || m.status !== "AWAITING_PAYMENT") return;
  // At most one reminder an hour per membership, whoever clicks.
  if (!(await rateLimit("pay-link", membershipId, 1, 3600)).ok) return;
  await sendMail(m.user.email, `Complete your ${m.product.name} payment`,
    `Hello ${m.user.name}, your agreement is signed and your membership is one step from active. ` +
    `Pay securely online here: ${appUrl()}/pay/${m.id} — you will be asked to sign in first. ` +
    `If you have forgotten your password, use "Forgot your password?" on the sign-in page.`);
  await audit({
    actorId: actor.id, actorName: actor.name, action: "payment.link_sent",
    entityType: "Membership", entityId: m.id, after: { member: m.user.name },
  });
  revalidatePath(`/portal/admin/members/${m.userId}`);
}

// ── Admin/Sales: summit console ──
export async function confirmSlotAction(formData: FormData) {
  const actor = await requireUser("approve_intent_waitlist");
  await confirmApplication(String(formData.get("applicationId")), { id: actor.id, name: actor.name });
  revalidatePublic();
  revalidatePath("/portal/admin/summit");
}

export async function cancelSlotAction(_prev: { error?: string } | undefined, formData: FormData) {
  const actor = await requireUser("approve_intent_waitlist");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!reason) return { error: "A reason is required to cancel a slot." };
  await cancelApplication(String(formData.get("applicationId")), { id: actor.id, name: actor.name }, reason);
  revalidatePublic();
  revalidatePath("/portal/admin/summit");
  return {};
}

// ── Admin: content approvals ──
export async function reviewArticleAction(formData: FormData) {
  const admin = await requireUser("approve_publish_content");
  const id = String(formData.get("id"));
  const decision = String(formData.get("decision")) as ArticleStatus;
  const note = String(formData.get("note") ?? "");
  if (!["IN_REVIEW", "CHANGES_REQUESTED", "APPROVED", "PUBLISHED"].includes(decision)) return;

  const article = await db.article.update({
    where: { id },
    data: {
      status: decision, reviewerId: admin.id, reviewNote: note || null,
      ...(decision === "PUBLISHED" ? { publishedAt: new Date() } : {}),
    },
    include: { member: true },
  });
  await audit({
    actorId: admin.id, actorName: admin.name, action: `article.${decision.toLowerCase()}`,
    entityType: "Article", entityId: id, after: { title: article.title }, reason: note || undefined,
  });
  await notify(article.memberId, {
    kind: "content", title: `Your article is ${decision.replace("_", " ").toLowerCase()}`,
    body: note || undefined, href: "/portal/content",
  });
  await sendMail(article.member.email, `Your article is ${decision.replace("_", " ").toLowerCase()}`,
    `"${article.title}" — status updated to ${decision.replace("_", " ").toLowerCase()}.${note ? ` Reviewer note: ${note}` : ""}`);
  revalidatePath("/portal/admin/approvals");
}

export async function advanceVideoAction(formData: FormData) {
  const actor = await requireUser("approve_publish_content");
  const id = String(formData.get("id"));
  const status = String(formData.get("status")) as VideoStatus;

  // Production data travels with the stage: shoot date when scheduling,
  // final asset when delivering (§5.8 — a pipeline, not a checklist).
  const shootRaw = formData.get("shootDate");
  const shootDate = shootRaw ? new Date(String(shootRaw)) : undefined;
  let assetPath: string | undefined;
  const asset = formData.get("asset");
  if (asset instanceof File && asset.size > 0) {
    const { saveUpload } = await import("@/server/storage");
    assetPath = await saveUpload(asset, "video");
  }

  await db.videoTask.update({
    where: { id },
    data: {
      status,
      ...(shootDate && !Number.isNaN(shootDate.getTime()) ? { shootDate } : {}),
      ...(assetPath ? { assetPath } : {}),
    },
  });
  await audit({ actorId: actor.id, actorName: actor.name, action: `video.${status.toLowerCase()}`, entityType: "VideoTask", entityId: id, after: { shootDate: shootDate?.toISOString(), assetPath } });
  revalidatePath("/portal/admin/approvals");
}

// ── Admin: mentor assignment (§5.5 — "Administrator assigns a Mentor/Consultant") ──
export async function assignMentorAction(_prev: { error?: string } | undefined, formData: FormData) {
  const admin = await requireUser("manage_all_memberships");
  const memberId = String(formData.get("memberId"));
  const mentorId = String(formData.get("mentorId"));
  const kind = String(formData.get("kind") ?? "senior");

  const mentor = await db.user.findUnique({ where: { id: mentorId } });
  if (!mentor || !["MENTOR", "CONSULTANT"].includes(mentor.role)) {
    return { error: "Pick a Mentor or Consultant account." };
  }
  // Manual override of the automatic assignment (src/server/mentoring.ts):
  // the staff choice replaces any other active mentor of the same kind.
  const replaced = await db.mentorAssignment.findMany({
    where: { memberId, kind, active: true, mentorId: { not: mentorId } },
    include: { mentor: { select: { name: true } } },
  });
  await db.$transaction([
    db.mentorAssignment.updateMany({
      where: { id: { in: replaced.map((r) => r.id) } },
      data: { active: false },
    }),
    db.mentorAssignment.upsert({
      where: { mentorId_memberId: { mentorId, memberId } },
      create: { mentorId, memberId, kind, active: true },
      update: { kind, active: true },
    }),
  ]);
  await audit({
    actorId: admin.id, actorName: admin.name, action: "mentoring.assign",
    entityType: "User", entityId: memberId,
    after: { mentor: mentor.name, kind, replaced: replaced.map((r) => r.mentor.name) },
  });
  revalidatePath(`/portal/admin/members/${memberId}`);
  return {};
}

export async function endAssignmentAction(formData: FormData) {
  const admin = await requireUser("manage_all_memberships");
  const id = String(formData.get("assignmentId"));
  const a = await db.mentorAssignment.update({ where: { id }, data: { active: false }, include: { mentor: true } });
  await audit({
    actorId: admin.id, actorName: admin.name, action: "mentoring.unassign",
    entityType: "User", entityId: a.memberId, after: { mentor: a.mentor.name },
  });
  revalidatePath(`/portal/admin/members/${a.memberId}`);
}

// ── Admin/Sales: invite a member to a Summit category (§5.7 — "pre-accepted profiles are invited online") ──
export async function inviteToSummitAction(_prev: { error?: string } | undefined, formData: FormData) {
  const actor = await requireUser("approve_intent_waitlist");
  const categoryId = String(formData.get("categoryId"));
  const memberId = String(formData.get("memberId"));

  const cat = await db.summitCategory.findUnique({ where: { id: categoryId }, include: { summit: true } });
  if (!cat || cat.summit.status !== "OPEN") return { error: "That category's Summit is not open." };

  // "One opportunity, one event, per annum": one live application per member per Summit,
  // across ALL its categories.
  const existing = await db.slotApplication.findFirst({
    where: {
      userId: memberId,
      category: { summitId: cat.summitId },
      status: { notIn: ["CANCELLED", "EXPIRED"] },
    },
    include: { category: true },
  });
  if (existing) {
    return { error: `This member already holds a live ${existing.category.kind.replace("_", " ").toLowerCase()} application for this Summit — one opportunity per event.` };
  }

  const member = await db.user.findUniqueOrThrow({ where: { id: memberId } });
  await db.slotApplication.create({ data: { categoryId, userId: memberId, status: "INVITED" } });
  await audit({
    actorId: actor.id, actorName: actor.name, action: "slot.invite",
    entityType: "SlotApplication", entityId: categoryId, after: { member: member.name, category: cat.kind },
  });
  await sendMail(member.email, "You're invited — UK Investors Summit",
    `Dear ${member.name}, your profile has been pre-accepted for the ${cat.kind.replace("_", " ").toLowerCase()} category. Sign in and upload your intent letter before the deadline to secure your slot.`);
  revalidatePath("/portal/admin/summit");
  return {};
}

// ── Admin: create a Summit (event + 3 categories) ──
export async function createSummitAction(_prev: { error?: string } | undefined, formData: FormData) {
  const admin = await requireUser("configure_system");
  const name = String(formData.get("name") ?? "").trim();
  const venue = String(formData.get("venue") ?? "").trim();
  const startsAt = new Date(String(formData.get("startsAt")));
  const deadlineAt = new Date(String(formData.get("deadlineAt")));
  const capacity = Math.max(1, Number(formData.get("capacity")) || 15);
  if (!name || !venue) return { error: "Name and venue are required." };
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(deadlineAt.getTime())) return { error: "Set both dates." };
  if (deadlineAt >= startsAt) return { error: "The intent-letter deadline must be before the event date." };

  const event = await db.event.create({
    data: {
      kind: "SUMMIT", name, venue, startsAt,
      summit: { create: {
        deadlineAt,
        categories: { create: [
          { kind: "PRESENTATION", capacity },
          { kind: "BRAND_LAUNCH", capacity },
          { kind: "AWARD", capacity },
        ]},
      }},
    },
  });
  await audit({
    actorId: admin.id, actorName: admin.name, action: "summit.create",
    entityType: "Event", entityId: event.id, after: { name, venue, capacity },
  });
  revalidatePath("/portal/admin/summit");
  revalidatePublic();
  return {};
}

// ── Admin: GDPR right-to-erasure (anonymise; financial ledger retained lawfully) ──
export async function eraseMemberAction(_prev: { error?: string } | undefined, formData: FormData) {
  const admin = await requireUser("manage_all_memberships");
  const userId = String(formData.get("userId"));
  const reason = String(formData.get("reason") ?? "").trim();
  if (!reason) return { error: "A reason is required — erasures are audited." };

  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user || user.role !== "MEMBER") return { error: "Only member accounts can be erased." };

  await db.$transaction([
    db.user.update({
      where: { id: userId },
      data: {
        name: "Erased Member",
        email: `erased-${userId.slice(0, 8)}@erased.invalid`,
        company: null,
        passwordHash: "erased",
        status: "SUSPENDED",
        // The public profile and any pending email code go with the identity.
        profilePublic: false, profileSlug: null, profileBio: null, logoPath: null, photoPath: null,
        emailCode: null, emailCodeExpires: null,
      },
    }),
    // Every membership still in play ends, and so does any Direct Debit plan:
    // an erased person is never billed again.
    db.membership.updateMany({
      where: { userId, status: { in: ["DRAFT", "AWAITING_SIGNATURE", "AWAITING_PAYMENT", "PENDING_VERIFICATION", "ACTIVE"] } },
      data: { status: "CANCELLED" },
    }),
    db.paymentPlan.updateMany({
      where: { membership: { userId }, status: { in: ["ACTIVE", "AT_RISK"] } },
      data: { status: "CANCELLED", nextCollectionAt: null },
    }),
    db.session.deleteMany({ where: { userId } }),
    db.passwordReset.deleteMany({ where: { userId } }),
    // Contracts + append-only ledger are retained under legal-obligation basis
    // (financial records); identity fields above are gone.
    db.pitch.deleteMany({ where: { memberId: userId } }),
    db.article.deleteMany({ where: { memberId: userId, status: { not: "PUBLISHED" } } }),
    db.lead.deleteMany({ where: { email: user.email } }),
  ]);
  await audit({
    actorId: admin.id, actorName: admin.name, action: "gdpr.erase",
    entityType: "User", entityId: userId, reason,
  });
  revalidatePath("/portal/admin/members");
  return {};
}

// ── Admin: re-run the Companies House cross-check (e.g. after a real API
//    key is configured, or the applicant corrected a typo'd number) ──
export async function recheckCompanyAction(formData: FormData) {
  const admin = await requireUser("approve_intent_waitlist");
  const membershipId = String(formData.get("membershipId"));
  const m = await db.membership.findUniqueOrThrow({ where: { id: membershipId } });
  if (!m.orgNumber || !m.orgName) return;

  const applicant = await db.user.findUnique({ where: { id: m.userId }, select: { name: true } });
  const check = await checkCompany(m.orgNumber, m.orgName, applicant?.name ?? "");
  await db.membership.update({
    where: { id: membershipId },
    data: {
      chStatus: check.status, chOfficialName: check.officialName,
      chIncorporatedAt: check.incorporatedAt, chNameMatches: check.nameMatches,
      chCheckedAt: new Date(), chSimulated: check.simulated,
      chOfficers: check.officers, chDirectorMatch: check.directorMatch,
    },
  });
  await audit({
    actorId: admin.id, actorName: admin.name, action: "verification.ch_recheck",
    entityType: "Membership", entityId: membershipId,
    after: { status: check.status, nameMatches: check.nameMatches, simulated: check.simulated },
  });
  revalidatePath("/portal/admin/verification");
}

// ── Admin: organisation verification queue (client change, Jul 13 notes) ──
export async function verifyOrgAction(_prev: { error?: string } | undefined, formData: FormData) {
  const admin = await requireUser("approve_intent_waitlist");
  const membershipId = String(formData.get("membershipId"));
  const decision = formData.get("decision") === "approve" ? "approve" as const : "reject" as const;
  const reason = String(formData.get("reason") ?? "").trim() || undefined;
  try {
    await verifyMembership(membershipId, decision, { id: admin.id, name: admin.name }, reason);
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Verification action failed." };
  }
  revalidatePath("/portal/admin/verification");
  revalidatePath("/portal/admin/members");
  return {};
}

// ── Admin: product fee editing (§3 — "fees configurable, not hard-coded") ──
export async function updatePriceAction(_prev: { error?: string } | undefined, formData: FormData) {
  const admin = await requireUser("configure_system");
  const productId = String(formData.get("productId"));
  const price = Math.round(Number(formData.get("price")) * 100);
  if (!Number.isFinite(price) || price <= 0) return { error: "Enter a valid fee." };
  const before = await db.product.findUniqueOrThrow({ where: { id: productId } });
  await db.product.update({ where: { id: productId }, data: { priceMinor: price } });
  await audit({
    actorId: admin.id, actorName: admin.name, action: "product.price_change",
    entityType: "Product", entityId: productId,
    before: { priceMinor: before.priceMinor }, after: { priceMinor: price },
  });
  revalidatePath("/portal/admin/settings");
  revalidatePublic();
  return {};
}

// ── Sales: leads + manual enrolment ──
export async function saveLeadAction(_prev: { error?: string } | undefined, formData: FormData) {
  const rep = await requireUser("enrol_members");
  const id = String(formData.get("id") ?? "");
  const data = {
    name: String(formData.get("name") ?? "").trim(),
    email: String(formData.get("email") ?? "").trim(),
    company: String(formData.get("company") ?? "") || null,
    stage: String(formData.get("stage") ?? "NEW") as LeadStage,
    notes: String(formData.get("notes") ?? "") || null,
  };
  if (!data.name || !data.email) return { error: "Name and email are required." };
  if (id) {
    const lead = await db.lead.findUnique({ where: { id } });
    if (!lead || (lead.salesRepId !== rep.id && rep.role !== "ADMIN")) return { error: "Not your lead." };
    await db.lead.update({ where: { id }, data });
  } else {
    await db.lead.create({ data: { ...data, salesRepId: rep.id } });
  }
  revalidatePath("/portal/sales");
  return {};
}

export async function manualEnrolAction(_prev: { error?: string } | undefined, formData: FormData) {
  const rep = await requireUser("enrol_members");
  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const productCode = String(formData.get("productCode"));
  if (!name || !email) return { error: "Name and email are required." };
  if (name.length > 120 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Enter a valid name and email address." };
  }
  let started: { membershipId: string; userId: string };
  try {
    started = await startEnrolment({
      name, email, company: String(formData.get("company") ?? "").trim().slice(0, 160) || undefined,
      productCode, via: "MANUAL", salesRepId: rep.id,
    });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not start enrolment." };
  }
  const { membershipId, userId } = started;
  // Same gates as online: the member's email must be proven before signature.
  // Issue the code now and land on the verify step — in demo mode the verify
  // page shows the code inline to the enrolling staff member (role-gated),
  // so a phone enrolment completes live without inbox access.
  const member = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!member.emailVerifiedAt) {
    const { issueEmailCode } = await import("@/server/email-verification");
    await issueEmailCode(userId);
    redirect(`/verify-email/${membershipId}`);
  }
  redirect(`/sign/${membershipId}?manual=1`);
}

// ── Mentor/Consultant: log delivery ──
export async function logSessionAction(_prev: { error?: string } | undefined, formData: FormData) {
  const actor = await requireUser("access_assigned_members");
  const id = String(formData.get("sessionId"));
  const notes = String(formData.get("notes") ?? "").trim();
  const session = await db.mentoringSession.findUnique({
    where: { id }, include: { assignment: true },
  });
  if (!session || session.assignment.mentorId !== actor.id) return { error: "Not your session." };
  await db.mentoringSession.update({
    where: { id },
    data: { status: "DELIVERED", notes: notes || null, loggedById: actor.id },
  });
  await audit({
    actorId: actor.id, actorName: actor.name, action: "mentoring.delivered",
    entityType: "MentoringSession", entityId: id, after: { durationMin: session.durationMin },
  });
  revalidatePath("/portal/mentor");
  return {};
}

// ── Investor: express interest (consent-scoped) ──
export async function expressInterestAction(_prev: { error?: string } | undefined, formData: FormData) {
  const investor = await requireUser("view_dealflow");
  const pitchId = String(formData.get("pitchId"));
  const pitch = await db.pitch.findUnique({ where: { id: pitchId } });
  if (!pitch || !pitch.visibilityConsent) return { error: "This pitch is not visible to investors." };
  await db.investorInterest.upsert({
    where: { pitchId_investorId: { pitchId, investorId: investor.id } },
    create: { pitchId, investorId: investor.id, note: String(formData.get("note") ?? "") || null },
    update: { note: String(formData.get("note") ?? "") || null },
  });
  await audit({
    actorId: investor.id, actorName: investor.name, action: "dealflow.interest",
    entityType: "Pitch", entityId: pitchId,
  });
  revalidatePath("/portal/investor");
  return {};
}

// ── Admin: settings ──
export async function saveSettingAction(formData: FormData) {
  const admin = await requireUser("configure_system");
  const key = String(formData.get("key"));
  const raw = String(formData.get("value"));
  const value = raw === "true" ? true : raw === "false" ? false : Number.isFinite(Number(raw)) && raw !== "" ? Number(raw) : raw;
  const before = await db.setting.findUnique({ where: { key } });
  await db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
  await audit({
    actorId: admin.id, actorName: admin.name, action: "settings.update",
    entityType: "Setting", entityId: key,
    before: before ? { value: before.value as object } : undefined,
    after: { value },
  });
  revalidatePath("/portal/admin/settings");
}

// ── Admin: staff accounts & go-live ──

/** Invite a member of staff. The link is also returned so the admin can pass
 *  it on by hand while mail delivery is not configured. */
export async function inviteStaffAction(_prev: { error?: string; link?: string; email?: string } | undefined, formData: FormData) {
  const admin = await requireUser("configure_system");
  const email = String(formData.get("email") ?? "");
  const result = await inviteStaff(admin, email, String(formData.get("name") ?? ""), String(formData.get("role") ?? "") as Role);
  if ("error" in result) return { error: result.error };
  revalidatePath("/portal/admin/settings");
  return { link: result.link, email: email.toLowerCase().trim() };
}

export async function setStaffActiveAction(_prev: { error?: string } | undefined, formData: FormData) {
  const admin = await requireUser("configure_system");
  const result = await setStaffActive(admin, String(formData.get("userId")), formData.get("active") === "true");
  if (result.error) return { error: result.error };
  revalidatePath("/portal/admin/settings");
  return {};
}

/** Remove every demo account and its data. The admin must type the phrase —
 *  this cannot be undone. */
export async function purgeDemoDataAction(_prev: { error?: string; done?: boolean; accounts?: number } | undefined, formData: FormData) {
  const admin = await requireUser("configure_system");
  if (String(formData.get("confirm") ?? "").trim() !== "REMOVE DEMO DATA") {
    return { error: "Type REMOVE DEMO DATA exactly to confirm." };
  }
  let result: Awaited<ReturnType<typeof purgeDemoData>>;
  try {
    result = await purgeDemoData(admin);
  } catch (e) {
    console.error("[go-live] purge failed", e);
    return { error: "Nothing was removed — the clean-up failed and was rolled back. Check the server log." };
  }
  if ("error" in result) return { error: result.error };
  revalidatePath("/portal/admin", "layout");
  revalidatePath("/", "layout");
  return { done: true, accounts: result.removed.accounts ?? 0 };
}
