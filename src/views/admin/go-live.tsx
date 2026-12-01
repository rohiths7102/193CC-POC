import { db } from "@/server/db";
import { goLiveChecklist } from "@/server/go-live";
import { GlassCard, Badge } from "@/components/ui";
import { titleCase, ukDate } from "@/lib/utils";
import { InviteStaffForm, StaffActiveForm, PurgeDemoForm } from "@/components/forms";

/** Admin → Settings: who can sign in as staff, and what still stands between
 *  this installation and being live. Every line is read from the running
 *  system — nothing here is a note someone has to keep up to date. */
export async function GoLivePanel() {
  const [check, purge, staff] = await Promise.all([
    goLiveChecklist(),
    db.auditLog.findFirst({ where: { action: "golive.demo_purged" }, orderBy: { createdAt: "desc" } }),
    db.user.findMany({
      where: { role: { not: "MEMBER" } }, orderBy: [{ role: "asc" }, { name: "asc" }],
      select: { id: true, name: true, email: true, role: true, status: true },
    }),
  ]);

  const items: { ok: boolean; label: string; fix: string }[] = [
    { ok: check.demo.accounts === 0, label: "No demo accounts", fix: `${check.demo.accounts} demo account(s) exist. They cannot sign in on this site, but their data still shows in lists and totals — remove them below.` },
    { ok: !check.demoLoginsShown, label: "Demo sign-ins are switched off", fix: "SHOW_DEMO_LOGINS is true: demo accounts can sign in and their password is printed on the sign-in page. Remove that setting on the host." },
    { ok: check.paymentsLive, label: "Card payments are live", fix: "STRIPE_SECRET_KEY is not set, so the payment page is a simulation and memberships activate without money." },
    { ok: check.webhookConfigured, label: "Payment confirmations are signed", fix: "STRIPE_WEBHOOK_SECRET is not set — add the webhook endpoint in Stripe and set its signing secret." },
    { ok: check.mailConfigured, label: "Email is being delivered", fix: "POSTMARK_SERVER_TOKEN is not set — verification codes, receipts and password links reach nobody." },
    { ok: check.appUrlSet, label: "The site address is set", fix: "APP_URL is not set — links in emails and the return from payment may point at the wrong address." },
    { ok: check.cronSecretSet, label: "Scheduled jobs can run", fix: "CRON_SECRET is not set — renewals, reminders and deadline handling are not running." },
    { ok: check.storagePersistent, label: "Uploaded files are kept", fix: "BLOB_READ_WRITE_TOKEN is not set. On this host uploaded documents and gallery photos are not kept — connect a Vercel Blob store to the project." },
    { ok: check.companiesHouseLive, label: "Company checks are live", fix: "COMPANIES_HOUSE_API_KEY is not set — company lookups are simulated and nothing is auto-approved." },
    { ok: !check.contractIsPlaceholder, label: "The agreement text is final", fix: "The membership agreement still contains placeholder wording. It needs the final legal text before real members sign it." },
  ];
  const open = items.filter((i) => !i.ok);

  return (
    <section aria-labelledby="golive-heading">
      <h2 id="golive-heading" className="mt-10 font-display text-xl text-ivory-50">Go-live checklist</h2>
      <p className="mt-1 text-xs text-mist">
        {open.length === 0 ? "Everything this system can check is in place." : `${open.length} of ${items.length} still to do.`}
      </p>
      <GlassCard className="mt-4 p-6">
        <ul className="space-y-3">
          {items.map((i) => (
            <li key={i.label} className="flex flex-wrap items-start gap-3 text-sm">
              <Badge tone={i.ok ? "green" : "red"} className="shrink-0">{i.ok ? "Done" : "To do"}</Badge>
              <span className="min-w-0 flex-1 text-ivory-100">
                {i.label}
                {!i.ok && <span className="mt-0.5 block text-xs leading-5 text-mist">{i.fix}</span>}
              </span>
            </li>
          ))}
        </ul>
      </GlassCard>

      {/* The removal card disappears once there is nothing left to remove, so
          the record of it having happened is shown from the audit log. */}
      {purge && check.demo.accounts === 0 && (
        <p role="status" className="mt-4 text-sm text-ivory-100">
          Demo data was removed on {ukDate(purge.createdAt, true)} by {purge.actorName ?? "an administrator"}.
        </p>
      )}

      {check.demo.accounts > 0 && (
        <>
          <h3 className="mt-8 font-display text-lg text-ivory-50">Remove demo data</h3>
          <GlassCard className="mt-4 space-y-4 p-6">
            <p className="text-sm leading-6 text-ivory-100">
              This permanently deletes {check.demo.accounts} demo account(s) ({check.demo.staff} staff), their{" "}
              {check.demo.memberships} membership(s), {check.demo.ledger} payment record(s), and everything else they own.
              Real members, their payments and your products, events and settings are not touched.
              {check.demo.realMentored > 0 && ` ${check.demo.realMentored} real member(s) are assigned to a demo mentor and will need a new one.`}
            </p>
            <PurgeDemoForm accounts={check.demo.accounts} />
          </GlassCard>
        </>
      )}

      <h2 className="mt-10 font-display text-xl text-ivory-50">Staff accounts</h2>
      <p className="mt-1 text-xs text-mist">Each person chooses their own password from a one-time link. Deactivating signs them out at once.</p>
      <GlassCard className="mt-4 p-6">
        <InviteStaffForm />
      </GlassCard>
      <div className="mt-4 space-y-3">
        {staff.map((u) => (
          <GlassCard key={u.id} className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-ivory-50">{u.name}</p>
              <p className="truncate text-xs text-mist">{u.email}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Badge tone="blue">{titleCase(u.role)}</Badge>
              {u.email.endsWith(".demo") && <Badge tone="red">Demo</Badge>}
              {u.status !== "ACTIVE" && <Badge tone="grey">{titleCase(u.status)}</Badge>}
              <StaffActiveForm userId={u.id} active={u.status === "ACTIVE"} />
            </div>
          </GlassCard>
        ))}
      </div>
    </section>
  );
}
