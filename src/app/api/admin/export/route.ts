import { db } from "@/server/db";
import { currentUser } from "@/server/auth";
import { can } from "@/server/rbac";
import { audit } from "@/server/audit";

/**
 * CSV exports for staff with the export permission: payments, members, and
 * the activity (audit) log. Every export is itself written to the audit log.
 */
export const dynamic = "force-dynamic";

/** One CSV cell. A value a spreadsheet would run as a formula is neutralised. */
function cell(v: unknown): string {
  let s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const csv = (head: string[], rows: unknown[][]) => [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");

export async function GET(req: Request) {
  const viewer = await currentUser();
  if (!viewer || !can(viewer.role, "export_reports_audit")) return new Response("Not found", { status: 404 });

  const url = new URL(req.url);
  const type = url.searchParams.get("type") ?? "";
  const days = Math.min(Math.max(Number(url.searchParams.get("days")) || 90, 1), 730);
  const since = new Date(Date.now() - days * 24 * 3600 * 1000);
  let body: string;

  if (type === "payments") {
    const rows = await db.ledgerEntry.findMany({
      where: { createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 20000,
      include: { user: { select: { name: true, email: true } }, membership: { select: { product: { select: { name: true } } } } },
    });
    body = csv(["Date", "Member", "Email", "Membership", "Type", "Amount (GBP)", "Method", "Reference", "Detail"],
      rows.map((r) => [r.createdAt, r.user.name, r.user.email, r.membership?.product.name ?? "", r.type, (r.amountMinor / 100).toFixed(2), r.provider, r.providerRef, r.reason ?? ""]));
  } else if (type === "members") {
    const rows = await db.user.findMany({
      where: { role: "MEMBER" }, orderBy: { createdAt: "desc" }, take: 20000,
      include: { memberships: { orderBy: { createdAt: "desc" }, take: 1, include: { product: true } } },
    });
    body = csv(["Joined", "Name", "Email", "Company", "Account status", "Email verified", "Membership", "Membership status", "Period end"],
      rows.map((u) => [u.createdAt, u.name, u.email, u.company ?? "", u.status, u.emailVerifiedAt ? "yes" : "no", u.memberships[0]?.product.name ?? "", u.memberships[0]?.status ?? "", u.memberships[0]?.periodEnd ?? ""]));
  } else if (type === "activity") {
    const rows = await db.auditLog.findMany({ where: { createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 20000 });
    body = csv(["Date", "Who", "Action", "Record type", "Record id", "Reason"],
      rows.map((r) => [r.createdAt, r.actorName ?? "System", r.action, r.entityType, r.entityId, r.reason ?? ""]));
  } else {
    return new Response("Unknown export.", { status: 400 });
  }

  await audit({
    actorId: viewer.id, actorName: viewer.name, action: "report.export",
    entityType: "Export", entityId: type, after: { days },
  });
  return new Response(`﻿${body}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="193cc-${type}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
