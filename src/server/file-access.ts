import "server-only";
import type { User } from "@prisma/client";
import { db } from "./db";
import { can } from "./rbac";
import { kindOfKey } from "./storage";

/**
 * Who may read a stored upload. Being signed in is not enough: each kind of
 * file belongs to a record, and access follows that record.
 *
 *  - the person the record belongs to — always
 *  - ADMIN — always (verification, approvals, the member 360° view)
 *  - staff whose queue the document sits in — by the same permission the
 *    queue's page requires
 *  - investors — a pitch's materials only once its owner has consented
 *
 * A key that no record points to is readable by nobody.
 */
export async function canReadFile(viewer: User, key: string): Promise<boolean> {
  const kind = kindOfKey(key);
  if (!kind) return false;
  if (viewer.role === "ADMIN") return true;

  switch (kind) {
    case "orgdoc": {
      const m = await db.membership.findFirst({
        where: { orgDocs: { array_contains: [key] } }, select: { userId: true },
      });
      return !!m && (m.userId === viewer.id || can(viewer.role, "approve_intent_waitlist"));
    }
    case "intent": {
      const a = await db.slotApplication.findFirst({
        where: { intentLetterPath: key }, select: { userId: true },
      });
      return !!a && (a.userId === viewer.id || can(viewer.role, "approve_intent_waitlist"));
    }
    case "pitch": {
      const p = await db.pitch.findFirst({
        where: { materials: { array_contains: [key] } },
        select: { memberId: true, visibilityConsent: true },
      });
      return !!p && (p.memberId === viewer.id || (p.visibilityConsent && can(viewer.role, "view_dealflow")));
    }
    case "article": {
      const a = await db.article.findFirst({
        where: { images: { array_contains: [key] } }, select: { memberId: true },
      });
      return !!a && a.memberId === viewer.id;
    }
    case "video": {
      const v = await db.videoTask.findFirst({ where: { assetPath: key }, select: { memberId: true } });
      return !!v && v.memberId === viewer.id;
    }
    case "gallery":
      // Gallery photographs are public and served by /api/gallery — never
      // through this private route.
      return false;
    case "logo":
    case "photo": {
      const u = await db.user.findFirst({
        where: { OR: [{ logoPath: key }, { photoPath: key }] }, select: { id: true },
      });
      return !!u && u.id === viewer.id;
    }
  }
}
