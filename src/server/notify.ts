import "server-only";
import { db } from "./db";

/**
 * In-portal notifications — the bell. One row per person per event, written
 * next to the email for the same event so the portal and the inbox agree.
 * A notification is a pointer, never the record: it links to the page where
 * the thing itself lives.
 */
export type NotificationKind = "payment" | "membership" | "verification" | "summit" | "content" | "gallery" | "account";

type Notice = { kind: NotificationKind; title: string; body?: string; href?: string };

/** Never let a notification failure undo or fail the action it describes. */
export async function notify(userId: string, n: Notice): Promise<void> {
  try {
    await db.notification.create({
      data: { userId, kind: n.kind, title: n.title.slice(0, 160), body: n.body?.slice(0, 400), href: n.href },
    });
  } catch (e) {
    console.error("[notify]", e);
  }
}

/** Tell every active member — for news that concerns all of them. */
export async function notifyMembers(n: Notice): Promise<void> {
  try {
    const members = await db.user.findMany({ where: { role: "MEMBER", status: "ACTIVE" }, select: { id: true } });
    if (members.length === 0) return;
    await db.notification.createMany({
      data: members.map((m) => ({ userId: m.id, kind: n.kind, title: n.title.slice(0, 160), body: n.body?.slice(0, 400), href: n.href })),
    });
  } catch (e) {
    console.error("[notify]", e);
  }
}

export const unreadCount = (userId: string) => db.notification.count({ where: { userId, readAt: null } });
