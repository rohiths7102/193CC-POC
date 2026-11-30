import "server-only";
import crypto from "crypto";
import { db } from "./db";
import { audit } from "./audit";
import { sendMail } from "./mail";
import { hashPassword } from "./auth";
import { atomic } from "./tx";
import { appUrl } from "@/lib/app-url";
import { getServerEnv } from "@/env";

/**
 * Password reset by emailed link.
 *
 *  - The link carries 32 random bytes; only their SHA-256 is stored, so the
 *    database (or a backup of it) cannot be used to reset anyone's password.
 *  - A link works once, for 30 minutes, and asking again cancels older links.
 *  - Using it signs the account out everywhere.
 *  - The request never says whether the address has an account.
 */
const TTL_MIN = 30;
const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export async function requestPasswordReset(rawEmail: string): Promise<void> {
  const email = rawEmail.toLowerCase().trim();
  const user = await db.user.findUnique({ where: { email } });
  // Suspended (including erased) accounts cannot be recovered this way, and
  // neither can a demo account on a live site.
  if (!user || user.status === "SUSPENDED") return;
  if (email.endsWith(".demo") && process.env.NODE_ENV === "production" && getServerEnv().SHOW_DEMO_LOGINS !== "true") return;

  const token = crypto.randomBytes(32).toString("hex");
  await db.$transaction([
    db.passwordReset.deleteMany({ where: { userId: user.id } }),
    db.passwordReset.create({
      data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + TTL_MIN * 60_000) },
    }),
  ]);
  await sendMail(
    user.email,
    "Reset your 193 Countries Consortium password",
    `Hello ${user.name}, use this link to choose a new password: ${appUrl()}/reset-password/${token} ` +
      `It works once and expires in ${TTL_MIN} minutes. If you did not ask for it, ignore this email — your password has not changed.`
  );
}

/** A one-time set-password link for an account — the same mechanism as a
 *  reset, used to hand a new staff account to its owner. Replaces any earlier
 *  link for that account. */
export async function issueResetLink(userId: string, ttlMin = TTL_MIN): Promise<string> {
  const token = crypto.randomBytes(32).toString("hex");
  await db.$transaction([
    db.passwordReset.deleteMany({ where: { userId } }),
    db.passwordReset.create({
      data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + ttlMin * 60_000) },
    }),
  ]);
  return `${appUrl()}/reset-password/${token}`;
}

/** Is this token usable right now? (For the page, before showing the form.) */
export async function resetTokenValid(token: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(token)) return false;
  const row = await db.passwordReset.findUnique({ where: { tokenHash: hashToken(token) } });
  return !!row && !row.usedAt && row.expiresAt > new Date();
}

export async function resetPassword(token: string, newPassword: string): Promise<{ ok: boolean }> {
  if (!/^[0-9a-f]{64}$/.test(token)) return { ok: false };
  const passwordHash = await hashPassword(newPassword);
  return atomic(async (tx) => {
    // Conditional update = claim: of two simultaneous uses, one matches.
    const claim = await tx.passwordReset.updateMany({
      where: { tokenHash: hashToken(token), usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (claim.count === 0) return { ok: false };
    const row = await tx.passwordReset.findUniqueOrThrow({ where: { tokenHash: hashToken(token) }, include: { user: true } });
    if (row.user.status === "SUSPENDED") return { ok: false };
    await tx.user.update({
      where: { id: row.userId },
      // Following a link sent to the address is proof of owning it.
      data: { passwordHash, emailVerifiedAt: row.user.emailVerifiedAt ?? new Date() },
    });
    await tx.session.deleteMany({ where: { userId: row.userId } });
    await tx.notification.create({
      data: { userId: row.userId, kind: "account", title: "Your password was changed", body: "If this was not you, contact the membership office straight away." },
    });
    await audit({
      actorId: row.userId, actorName: row.user.name, action: "auth.password_reset",
      entityType: "User", entityId: row.userId,
    }, tx);
    return { ok: true };
  });
}
