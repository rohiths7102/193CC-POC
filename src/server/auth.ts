import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import * as bcrypt from "bcryptjs";
import type { Role, User } from "@prisma/client";
import { db } from "./db";
import { can, type Permission } from "./rbac";
import { getServerEnv, sessionSecret } from "@/env";

const COOKIE = "mp_session";
const PROD = process.env.NODE_ENV === "production";
const SESSION_DAYS = 7;

/**
 * Sign-in state lives in the database, not only in the cookie. The cookie is
 * a signed JWT carrying a Session row's id; every request looks that row up.
 * So signing out, a password reset, or an erasure ends the sign-in at once —
 * a copied cookie stops working the moment its row is gone.
 */
export async function createSession(userId: string, role: Role) {
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 3600 * 1000);
  const session = await db.session.create({ data: { userId, expiresAt } });
  const jwt = await new SignJWT({ uid: userId, role, sid: session.id })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(sessionSecret());
  (await cookies()).set(COOKIE, jwt, {
    httpOnly: true, sameSite: "lax", secure: PROD,
    path: "/", maxAge: SESSION_DAYS * 24 * 3600,
  });
}

/** What the cookie claims — signature and expiry checked, the row not yet. */
async function readCookie(): Promise<{ uid: string; sid: string } | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, sessionSecret(), { algorithms: ["HS256"] });
    // Cookies issued before sessions were stored carry no `sid`: signed out.
    if (typeof payload.uid !== "string" || typeof payload.sid !== "string") return null;
    return { uid: payload.uid, sid: payload.sid };
  } catch {
    return null;
  }
}

/** Sign out this browser: the session row goes, then the cookie. */
export async function destroySession() {
  const claim = await readCookie();
  if (claim) await db.session.deleteMany({ where: { id: claim.sid } });
  (await cookies()).delete(COOKIE);
}

/** Sign out everywhere — after a password reset, or when an account is closed. */
export async function revokeAllSessions(userId: string) {
  await db.session.deleteMany({ where: { userId } });
}

/** Load the full user for the current session, or null. Role and status come
 *  from the database on every request, never from the cookie. */
export async function currentUser(): Promise<User | null> {
  const claim = await readCookie();
  if (!claim) return null;
  const session = await db.session.findUnique({ where: { id: claim.sid }, include: { user: true } });
  if (!session || session.userId !== claim.uid) return null;
  if (session.revokedAt || session.expiresAt <= new Date()) return null;
  if (session.user.status === "SUSPENDED") return null;
  // A demo account never acts on a live site, even with a valid session
  // (same rule as demoAccountsBlocked() in ./go-live, inlined to avoid a cycle).
  if (session.user.email.endsWith(".demo") && PROD && getServerEnv().SHOW_DEMO_LOGINS !== "true") return null;
  return session.user;
}

/**
 * THE enforcement gate. Every server action / portal page calls this.
 * Throws a redirect to /login when unauthenticated, and a hard error when
 * the role lacks the permission — API-layer RBAC, not UI hiding.
 */
export async function requireUser(permission?: Permission): Promise<User> {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (permission && !can(user.role, permission)) {
    throw new Error(`Forbidden: role ${user.role} lacks permission "${permission}"`);
  }
  return user;
}

export const hashPassword = (pw: string) => bcrypt.hash(pw, 10);
export const verifyPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);

/** Comparing against a throwaway hash when the
 *  account does not exist makes "no such user" take as long as "wrong
 *  password", so response time does not reveal which addresses are members. */
let decoyHash: Promise<string> | undefined;
export async function burnPasswordCheck(pw: string): Promise<void> {
  decoyHash ??= bcrypt.hash("decoy-password-never-matches", 10);
  await bcrypt.compare(pw, await decoyHash);
}
