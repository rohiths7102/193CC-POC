import "server-only";
import { notFound, redirect } from "next/navigation";
import type { User } from "@prisma/client";
import { currentUser } from "./auth";
import { can } from "./rbac";

/**
 * Who may see or act on an enrolment in flight (verify email → sign → pay →
 * status). A membership id in a URL is an address, never a credential:
 *
 *  - the applicant themselves — signed in as the membership's user
 *  - the staff member who enrolled them by phone (`salesRepId`), who walks
 *    the same steps on the applicant's behalf
 *  - ADMIN
 *
 * Everyone else — including any other signed-in member — gets nothing.
 */
type Enrolment = { userId: string; salesRepId: string | null };

export type EnrolmentAccess = { viewer: User; asStaff: boolean };

function resolve(viewer: User, m: Enrolment): EnrolmentAccess | null {
  if (viewer.id === m.userId) return { viewer, asStaff: false };
  if (viewer.role === "ADMIN") return { viewer, asStaff: true };
  if (can(viewer.role, "enrol_members") && m.salesRepId === viewer.id) return { viewer, asStaff: true };
  return null;
}

/** For server actions: null means "refuse" — the caller returns an error. */
export async function enrolmentAccess(m: Enrolment): Promise<EnrolmentAccess | null> {
  const viewer = await currentUser();
  return viewer ? resolve(viewer, m) : null;
}

/** For pages: signed-out visitors go to sign in and come back; a signed-in
 *  visitor with no claim on this enrolment sees a 404, not someone's data. */
export async function requireEnrolmentAccess(m: Enrolment, returnTo: string): Promise<EnrolmentAccess> {
  const viewer = await currentUser();
  if (!viewer) redirect(`/login?next=${encodeURIComponent(returnTo)}`);
  const access = resolve(viewer, m);
  if (!access) notFound();
  return access;
}

/** The only places sign-in may send someone back to: an enrolment step. */
const RETURN_RE = /^\/(sign|pay|status|verify-email)\/[0-9a-f-]{36}$/;

export function safeEnrolmentReturn(next: unknown): string | null {
  return typeof next === "string" && RETURN_RE.test(next) ? next : null;
}
