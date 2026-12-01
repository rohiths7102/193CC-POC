import "server-only";
import { Prisma } from "@prisma/client";
import { db } from "./db";

/**
 * Numbers for Admin → Activity. Everything is counted from the records the
 * platform already keeps — accounts, contracts, the ledger, the audit log —
 * plus PageView for the public site. Nothing here is estimated.
 */
export const RANGES = [7, 30, 90] as const;
export type Range = (typeof RANGES)[number];

const DAY = 24 * 3600 * 1000;
const MONEY_IN = { type: { in: ["CHARGE", "INSTALMENT"] as ("CHARGE" | "INSTALMENT")[] }, amountMinor: { gt: 0 } };

async function period(from: Date, to: Date) {
  const between = { gte: from, lt: to };
  const [views, visitors, registrations, verified, signed, payments, activations, signIns] = await Promise.all([
    db.pageView.count({ where: { createdAt: between } }),
    db.pageView.findMany({ where: { createdAt: between }, distinct: ["visitor"], select: { visitor: true } }).then((r) => r.length),
    db.user.count({ where: { role: "MEMBER", createdAt: between } }),
    db.user.count({ where: { role: "MEMBER", emailVerifiedAt: between } }),
    db.contract.count({ where: { signedAt: between } }),
    db.ledgerEntry.aggregate({ where: { ...MONEY_IN, createdAt: between }, _sum: { amountMinor: true }, _count: true }),
    db.auditLog.count({ where: { action: "membership.activate", createdAt: between } }),
    db.session.count({ where: { createdAt: between } }),
  ]);
  return {
    views, visitors, registrations, verified, signed, activations, signIns,
    payments: payments._count, revenueMinor: payments._sum.amountMinor ?? 0,
  };
}

type DayRow = { day: Date; n: bigint | number };
const perDay = (rows: DayRow[]) => new Map(rows.map((r) => [new Date(r.day).toISOString().slice(0, 10), Number(r.n)]));

export async function activity(days: Range) {
  const now = new Date();
  // Whole days, so today's partial day is the last bar rather than a sliver.
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const from = new Date(end.getTime() - days * DAY);
  const before = new Date(from.getTime() - days * DAY);

  const [current, previous, vDay, rDay, pDay, pages, referrers, devices, countries, cohort, feed, activeMembers] = await Promise.all([
    period(from, end),
    period(before, from),
    db.$queryRaw<DayRow[]>(Prisma.sql`SELECT date_trunc('day', "createdAt") AS day, count(DISTINCT "visitor") AS n FROM "PageView" WHERE "createdAt" >= ${from} AND "createdAt" < ${end} GROUP BY 1`),
    db.$queryRaw<DayRow[]>(Prisma.sql`SELECT date_trunc('day', "createdAt") AS day, count(*) AS n FROM "User" WHERE role = 'MEMBER' AND "createdAt" >= ${from} AND "createdAt" < ${end} GROUP BY 1`),
    db.$queryRaw<DayRow[]>(Prisma.sql`SELECT date_trunc('day', "createdAt") AS day, sum("amountMinor") AS n FROM "LedgerEntry" WHERE type IN ('CHARGE','INSTALMENT') AND "amountMinor" > 0 AND "createdAt" >= ${from} AND "createdAt" < ${end} GROUP BY 1`),
    db.pageView.groupBy({ by: ["path"], where: { createdAt: { gte: from, lt: end } }, _count: { _all: true }, orderBy: { _count: { path: "desc" } }, take: 8 }),
    db.pageView.groupBy({ by: ["referrer"], where: { createdAt: { gte: from, lt: end }, referrer: { not: null } }, _count: { _all: true }, orderBy: { _count: { referrer: "desc" } }, take: 6 }),
    db.pageView.groupBy({ by: ["device"], where: { createdAt: { gte: from, lt: end } }, _count: { _all: true }, orderBy: { _count: { device: "desc" } } }),
    db.pageView.groupBy({ by: ["country"], where: { createdAt: { gte: from, lt: end }, country: { not: null } }, _count: { _all: true }, orderBy: { _count: { country: "desc" } }, take: 6 }),
    // The funnel follows the applications STARTED in the period to wherever they have reached.
    db.membership.findMany({
      where: { createdAt: { gte: from, lt: end } },
      select: { status: true, user: { select: { emailVerifiedAt: true } }, contract: { select: { signedAt: true } } },
    }),
    db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 40 }),
    db.membership.count({ where: { status: "ACTIVE" } }),
  ]);

  const vMap = perDay(vDay), rMap = perDay(rDay), pMap = perDay(pDay);
  const series = Array.from({ length: days }, (_, i) => {
    const key = new Date(from.getTime() + i * DAY).toISOString().slice(0, 10);
    return { day: key, visitors: vMap.get(key) ?? 0, registrations: rMap.get(key) ?? 0, revenueMinor: pMap.get(key) ?? 0 };
  });

  const paid = (s: string) => ["ACTIVE", "PENDING_VERIFICATION", "LAPSED", "EXPIRED"].includes(s);
  const funnel = [
    { label: "Applications started", value: cohort.length },
    { label: "Email verified", value: cohort.filter((m) => m.user.emailVerifiedAt).length },
    { label: "Agreement signed", value: cohort.filter((m) => m.contract?.signedAt).length },
    { label: "Paid", value: cohort.filter((m) => paid(m.status)).length },
    { label: "Active", value: cohort.filter((m) => m.status === "ACTIVE").length },
  ];

  return {
    days, from, end, current, previous, series, funnel, activeMembers,
    pages: pages.map((p) => ({ label: p.path, value: p._count._all })),
    referrers: referrers.map((r) => ({ label: r.referrer ?? "", value: r._count._all })),
    devices: devices.map((d) => ({ label: d.device, value: d._count._all })),
    countries: countries.map((c) => ({ label: c.country ?? "", value: c._count._all })),
    feed: feed.map((e) => ({ id: e.id, at: e.createdAt, who: e.actorName ?? "System", what: describe(e.action), action: e.action })),
  };
}

/** Audit actions in plain words, for the activity feed. Unknown ones fall
 *  back to their own name, so a new action is never hidden. */
const WORDS: Record<string, string> = {
  "enrolment.start": "started a membership application",
  "email.verified": "verified their email address",
  "contract.signed": "signed the membership agreement",
  "payment.checkout_opened": "opened the payment page",
  "payment.succeeded": "paid by card",
  "payment.duplicate": "paid twice — needs a refund",
  "payment.amount_mismatch": "payment amount did not match — not credited",
  "payment.link_sent": "emailed a payment link",
  "membership.activate": "membership became active",
  "membership.pending_verification": "is waiting for organisation checks",
  "membership.lapse_sweep": "memberships lapsed",
  "verification.approve": "approved an organisation",
  "verification.reject": "asked for corrected documents",
  "verification.auto_approve": "organisation approved automatically",
  "verification.auto_exception": "organisation left for staff review",
  "benefit.unlock": "unlocked the Major Event benefit",
  "ledger.manual": "made a manual ledger entry",
  "dd.collection_failed": "Direct Debit collection failed",
  "slot.intent_submitted": "submitted a Summit intent letter",
  "slot.confirm": "confirmed a Summit slot",
  "slot.waitlist": "placed on the Summit waitlist",
  "slot.promote": "promoted from the waitlist",
  "slot.cancel": "cancelled a Summit slot",
  "auth.password_reset": "reset their password",
  "staff.invite": "invited a member of staff",
  "staff.deactivate": "deactivated a staff account",
  "gallery.album_create": "created a gallery album",
  "gallery.album_publish": "published a gallery album",
  "gallery.photos_add": "added gallery photos",
  "gdpr.erase": "erased a member's personal data",
  "golive.demo_purged": "removed the demo data",
};
const describe = (action: string) => WORDS[action] ?? action.replace(/[._]/g, " ");
