import Link from "next/link";
import { db } from "@/server/db";
import { requireUser } from "@/server/auth";
import { markNotificationsReadAction } from "@/server/actions/notifications";
import { GlassCard, Badge, Button, Empty } from "@/components/ui";
import { PageFx } from "@/components/motion";
import { ukDate } from "@/lib/utils";

/** The bell: what has happened that concerns the signed-in person. */
export async function NotificationsView() {
  const user = await requireUser();
  const items = await db.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 60 });
  const unread = items.filter((n) => !n.readAt).length;

  return (
    <PageFx>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-headline text-4xl text-ivory-50 md:text-5xl">Notifications</h1>
          <p className="mt-1.5 text-sm text-mist">{unread ? `${unread} new.` : "You are up to date."}</p>
        </div>
        {unread > 0 && (
          <form action={markNotificationsReadAction}><Button size="sm" variant="ghost">Mark all as read</Button></form>
        )}
      </div>
      <div className="mt-6 space-y-3">
        {items.length === 0 && <Empty title="Nothing yet" sub="Payments, approvals and news will appear here." />}
        {items.map((n) => (
          <GlassCard key={n.id} className="flex flex-wrap items-start justify-between gap-3 p-5">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ivory-50">
                {!n.readAt && <Badge tone="gold">New</Badge>}
                {n.title}
              </p>
              {n.body && <p className="mt-1 text-sm leading-6 text-ivory-100">{n.body}</p>}
              <p className="mt-1 text-xs text-mist">{ukDate(n.createdAt, true)}</p>
            </div>
            {n.href && (
              <Link href={n.href} className="inline-flex min-h-11 items-center text-sm text-gold-300 underline underline-offset-2">Open</Link>
            )}
          </GlassCard>
        ))}
      </div>
    </PageFx>
  );
}
