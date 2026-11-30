import { notFound, redirect } from "next/navigation";
import { CreditCard, Lock } from "lucide-react";
import { db } from "@/server/db";
import { requireEnrolmentAccess } from "@/server/enrolment-access";
import { chargeFor } from "@/server/enrolment";
import { paymentsLive, reconcileMembership } from "@/server/payments/stripe";
import { gbp } from "@/lib/utils";
import { GlassCard, Badge } from "@/components/ui";
import { Reveal } from "@/components/motion";
import { PayForms } from "@/components/forms";
import { Steps } from "@/components/steps";
import { PublicHeader, PublicFooter } from "@/components/public-chrome";

export const dynamic = "force-dynamic";

// PII page (applicant name, product, payment state) — must never be indexed.
export const metadata = { robots: { index: false, follow: false } };

export default async function PayPage({ params }: { params: Promise<{ membershipId: string }> }) {
  const { membershipId } = await params;
  const m = await db.membership.findUnique({
    where: { id: membershipId },
    include: { product: true, user: true, contract: true, discount: true },
  });
  if (!m) notFound();
  await requireEnrolmentAccess(m, `/pay/${m.id}`);
  if (m.status === "AWAITING_SIGNATURE") redirect(`/sign/${m.id}`);
  // Someone who paid and then pressed Back must not be offered the button
  // again: ask Stripe first, and send them on if the payment has landed.
  if (m.status === "AWAITING_PAYMENT") {
    await reconcileMembership(m.id);
    const fresh = await db.membership.findUnique({ where: { id: m.id }, select: { status: true } });
    if (fresh?.status !== "AWAITING_PAYMENT") redirect(`/status/${m.id}`);
  }
  if (m.status !== "AWAITING_PAYMENT") redirect(`/status/${m.id}`);
  const live = paymentsLive();
  const feeMinor = chargeFor(m);

  return (
    <div className="flex min-h-svh flex-col">
    <PublicHeader />
    <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-6 py-16">
      <Steps current={4} />
      <Reveal>
        <div className="mt-8 flex flex-wrap items-center gap-3">
          <CreditCard className="h-6 w-6 shrink-0 text-gold-400" />
          <h1 className="font-display text-3xl text-ivory-50">Payment</h1>
          <Badge tone="green" className="shrink-0 whitespace-nowrap">Contract signed ✓</Badge>
        </div>
        <p className="mt-2 text-sm text-mist">
          {m.product.name} — <span className="text-ivory-100">{gbp(feeMinor)}</span>
          {m.product.billing === "ANNUAL" ? " per year" : " one-time"} · {m.user.name}
        </p>
      </Reveal>
      <Reveal delay={0.12}>
        <div className="card-flagship mt-8 rounded-2xl">
          <GlassCard strong className="p-8">
            <PayForms membershipId={m.id} priceMinor={feeMinor} allowsDirectDebit={m.product.allowsDirectDebit} live={live} />
          </GlassCard>
        </div>
      </Reveal>
      <p className="mt-5 flex items-center gap-2 text-xs text-mist">
        <Lock className="h-3.5 w-3.5" />{" "}
        {live
          ? "Payment is taken on Stripe’s secure page — this site never sees or stores your card number. Every payment credits your £2,600 Major-Event wallet."
          : "Demonstration payment screen — no card is charged. Every payment credits your £2,600 Major-Event wallet."}
      </p>
    </main>
    <PublicFooter />
    </div>
  );
}
