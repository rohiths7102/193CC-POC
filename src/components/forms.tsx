"use client";

import { useActionState, useState, useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, AlertTriangle, XCircle, Loader2 } from "lucide-react";
import { Button, Field, inputCls, DemoTag } from "@/components/ui";
import {
  loginAction, startEnrolmentAction, signContractAction, payCardAction, payDirectDebitAction,
  previewCompanyCheckAction, confirmEmailCodeAction, resendEmailCodeAction,
  forgotPasswordAction, resetPasswordAction,
} from "@/server/actions/public";
import {
  submitIntentAction, bookSessionAction, saveArticleAction, submitVideoBriefAction, savePitchAction,
  bookMainEventAction, updateProfileAction,
} from "@/server/actions/member";
import {
  manualUnlockAction, manualCreditAction, cancelSlotAction, saveLeadAction, manualEnrolAction,
  logSessionAction, expressInterestAction, assignMentorAction, inviteToSummitAction, updatePriceAction,
  createSummitAction, eraseMemberAction, verifyOrgAction,
  inviteStaffAction, setStaffActiveAction, purgeDemoDataAction,
} from "@/server/actions/staff";

type ActionState = { error?: string } | undefined;
type FormAction = (prev: ActionState, data: FormData) => Promise<ActionState>;

function Submit({ children, variant = "gold", size = "md" }: { children: ReactNode; variant?: "gold" | "ghost" | "dark" | "danger"; size?: "sm" | "md" | "lg" }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant={variant} size={size} disabled={pending}>
      {pending ? (
        <span className="inline-flex items-center gap-2">
          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
          Working…
        </span>
      ) : children}
    </Button>
  );
}

function FormError({ error }: { error?: string }) {
  if (!error) return null;
  return (
    <p role="alert" aria-live="assertive" className="rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2.5 text-sm text-red-300">{error}</p>
  );
}

/* ── Auth ─────────────────────────────────────────────── */

export function LoginForm() {
  const [state, action] = useActionState(loginAction as FormAction, undefined);
  // Set when an enrolment step sent a signed-out visitor here; the server
  // validates it before using it (safeEnrolmentReturn).
  const params = useSearchParams();
  const next = params.get("next");
  return (
    <form action={action} className="space-y-4">
      {next && <input type="hidden" name="next" value={next} />}
      {params.get("reset") && (
        <p role="status" className="rounded-xl border border-line bg-ink-800/60 px-4 py-3 text-sm text-ivory-100">
          Your password has been changed. Sign in with the new one.
        </p>
      )}
      <Field label="Email"><input name="email" type="email" required autoComplete="email" className={inputCls} placeholder="you@company.com" /></Field>
      <Field label="Password"><input name="password" type="password" required autoComplete="current-password" className={inputCls} placeholder="••••••••" /></Field>
      <FormError error={state?.error} />
      <Submit size="lg">Sign in</Submit>
    </form>
  );
}

/** Ask for a reset link. The answer is the same whether or not the address
 *  has an account — the form never reveals who is a member. */
export function ForgotPasswordForm() {
  const [state, action] = useActionState(forgotPasswordAction, undefined);
  if (state?.sent) {
    return (
      <p role="status" className="text-sm leading-6 text-ivory-100">
        If that address has an account, a reset link is on its way. It works once and expires in 30 minutes.
      </p>
    );
  }
  return (
    <form action={action} className="space-y-4">
      <Field label="Email"><input name="email" type="email" required autoComplete="email" className={inputCls} placeholder="you@company.com" /></Field>
      <FormError error={state?.error} />
      <Submit size="lg">Send reset link</Submit>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, action] = useActionState(resetPasswordAction as FormAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <Field label="New password"><input name="password" type="password" required minLength={8} autoComplete="new-password" className={inputCls} placeholder="At least 8 characters" /></Field>
      <Field label="Repeat new password"><input name="confirm" type="password" required minLength={8} autoComplete="new-password" className={inputCls} placeholder="••••••••" /></Field>
      <FormError error={state?.error} />
      <Submit size="lg">Change password</Submit>
    </form>
  );
}

/* ── Enrolment wizard ─────────────────────────────────── */

/** Live Companies House preview as the applicant types — the "immediate"
 *  half of "immediate verification": feedback before they even submit.
 *  Reports honestly: an unrecognised number says so rather than inventing
 *  a match. Also surfaces the director check. */
function LiveCompanyCheck({ number, name, applicant }: { number: string; name: string; applicant: string }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof previewCompanyCheckAction>>>(null);
  const [checking, setChecking] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    clearTimeout(timer.current);
    if (number.trim().length < 6 || !name.trim()) { setResult(null); return; }
    setChecking(true);
    timer.current = setTimeout(async () => {
      const r = await previewCompanyCheckAction(number, name, applicant);
      setResult(r); setChecking(false);
    }, 600);
    return () => clearTimeout(timer.current);
  }, [number, name, applicant]);

  // The verdict arrives 600ms after typing stops and used to be an early-return,
  // so the node did not exist until it had content — meaning nothing was ever
  // announced. A screen-reader applicant got total silence for "not a valid
  // number", "DISSOLVED", "no company found" and "your name isn't on the
  // officers register", then submitted believing verification had passed. The
  // live region must be in the DOM *before* the text lands, so render the
  // wrapper unconditionally and put the branches inside it.
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={
        checking || result
          ? "space-y-1 rounded-lg border hairline bg-ink-800/50 px-3 py-2 text-xs"
          : "sr-only"
      }
    >
      {checking && (
        <p className="flex items-center gap-1.5 text-xs text-mist">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking Companies House…
        </p>
      )}
      {!checking && result?.status === "invalid_format" && (
        <p className="flex items-center gap-1.5 text-amber-300">
          <AlertTriangle className="h-3.5 w-3.5" /> That isn’t a valid UK company number — 8 digits, or 2 letters + 6 digits.
        </p>
      )}
      {!checking && result?.status === "active" && (
        <>
          <p className="flex items-center gap-1.5 text-emerald-400">
            <CheckCircle2 className="h-3.5 w-3.5" /> Found: {result.officialName} — active
          </p>
          {result.nameMatches === false && (
            <p className="flex items-center gap-1.5 text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5" /> Registered name differs from what you typed.
            </p>
          )}
          {result.directorMatch === true && (
            <p className="flex items-center gap-1.5 text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" /> You are listed as an officer of this company.
            </p>
          )}
          {result.directorMatch === false && (
            <p className="flex items-center gap-1.5 text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5" /> Your name isn’t on this company’s officers register — our team will review.
            </p>
          )}
        </>
      )}
      {!checking && result?.status === "dissolved" && (
        <p className="flex items-center gap-1.5 text-amber-300"><AlertTriangle className="h-3.5 w-3.5" /> {result.officialName} shows as DISSOLVED on the register.</p>
      )}
      {!checking && result?.status === "not_found" && (
        <p className="flex items-center gap-1.5 text-mist"><XCircle className="h-3.5 w-3.5" /> No company found with that number — you can still submit; our team will verify from your documents.</p>
      )}
      {!checking && result?.simulated && <span className="block text-[10px] text-mist">Demo data — live once a Companies House API key is configured.</span>}
    </div>
  );
}

/** 6-digit email confirmation code. */
export function EmailCodeForm({ membershipId }: { membershipId: string }) {
  const [state, action] = useActionState(confirmEmailCodeAction as FormAction, undefined);
  const [resent, resendAction] = useActionState(resendEmailCodeAction as FormAction, undefined);
  return (
    <div className="space-y-4">
      <form action={action} className="space-y-4">
        <input type="hidden" name="membershipId" value={membershipId} />
        <Field label="6-digit code">
          <input
            name="code" required inputMode="numeric" autoComplete="one-time-code" maxLength={6}
            // !text-2xl: inputCls carries `text-base lg:text-sm`, and Tailwind
            // emits .text-base after .text-2xl, so the plain utility lost and the
            // code field rendered at 16px — then shrank to 14px past 1024px.
            className={`${inputCls} text-center font-mono text-2xl! tracking-[0.5em] lg:text-2xl!`}
            placeholder="000000"
          />
        </Field>
        <FormError error={state?.error} />
        <Submit size="lg">Confirm and continue →</Submit>
      </form>
      <form action={resendAction}>
        <input type="hidden" name="membershipId" value={membershipId} />
        <button type="submit" className="inline-flex min-h-11 items-center text-xs text-accent underline underline-offset-2 hover:text-accent">
          Didn’t get it? Send a new code
        </button>
        {/* Region must exist before the text arrives, or the change is never
            announced — resend submits without navigating, so this span was the
            only feedback and a screen-reader user heard nothing at all. */}
        <span role="status" aria-live="polite" className="ml-2 text-xs text-emerald-400">
          {(resent as { sent?: boolean } | undefined)?.sent ? "New code sent." : ""}
        </span>
      </form>
    </div>
  );
}

export function EnrolForm({ productCode, summitCategories, org = false }: {
  productCode: string;
  summitCategories?: { id: string; label: string; event: string; slotsLeft: number }[];
  org?: boolean;
}) {
  const [state, action] = useActionState(startEnrolmentAction as FormAction, undefined);
  const [orgName, setOrgName] = useState("");
  const [orgNumber, setOrgNumber] = useState("");
  const [applicantName, setApplicantName] = useState("");
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="productCode" value={productCode} />
      {org && (
        <div className="rounded-xl border border-line bg-gold-500/8 px-4 py-3 text-sm leading-6 text-ivory-200">
          Upload your documents and sign your agreement online — around{" "}
          <span className="text-ivory-50">20 minutes</span> end to end, with
          <span className="text-ivory-50"> same-day verification</span> by our team.
        </div>
      )}
      {summitCategories && summitCategories.length > 0 && (
        <Field label="Choose your Summit opportunity" hint="One slot per member — 15 per category. Full categories join the waitlist.">
          {/* defaultValue="" + a disabled placeholder so `required` actually
              gates: with no empty option the first category was silently
              pre-accepted. Options are grouped by event and carry only the
              category plus availability, so nothing important is clipped at
              375px where the control is ~263px wide. */}
          <select name="summitCategoryId" required defaultValue="" className={inputCls}>
            <option value="" disabled>Choose…</option>
            {Array.from(new Set(summitCategories.map((c) => c.event))).map((event) => (
              <optgroup key={event} label={event}>
                {summitCategories!
                  .filter((c) => c.event === event)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label} — {c.slotsLeft > 0 ? `${c.slotsLeft} left` : "waitlist"}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </Field>
      )}
      <Field label="Full name">
        <input name="name" required autoComplete="name" value={applicantName} onChange={(e) => setApplicantName(e.target.value)}
          className={inputCls} placeholder="Jane Whitfield" />
      </Field>
      <Field label="Email" hint={org ? "We'll send a confirmation code here. A company address helps verification." : undefined}>
        <input name="email" type="email" required autoComplete="email" inputMode="email" className={inputCls} placeholder="jane@company.com" />
      </Field>
      {org ? (
        <>
          <Field label="Organisation registered name">
            <input name="orgName" required autoComplete="organization" value={orgName} onChange={(e) => setOrgName(e.target.value)}
              className={inputCls} placeholder="Whitfield Industries Ltd" />
          </Field>
          <Field label="Company registration number" hint="We verify this against Companies House — it's required to confirm your organisation.">
            <input name="orgNumber" required value={orgNumber} maxLength={8}
              onChange={(e) => setOrgNumber(e.target.value.toUpperCase())}
              className={inputCls} placeholder="e.g. 14499310" />
          </Field>
          <LiveCompanyCheck number={orgNumber} name={orgName} applicant={applicantName} />
          <Field label="Organisation documents" hint="Certificate of incorporation, letterhead, or similar — PDF or image, up to 10 MB each.">
            <input name="orgDocs" type="file" multiple required accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
              className="block w-full text-sm text-mist file:mr-4 file:rounded-full file:border-0 file:bg-gold-500/20 file:px-5 file:py-3 file:text-sm file:text-accent hover:file:bg-gold-500/30" />
          </Field>
        </>
      ) : (
        <Field label="Company (optional)"><input name="company" autoComplete="organization" className={inputCls} placeholder="Whitfield Industries Ltd" /></Field>
      )}
      <Field label="Create a password" hint="At least 8 characters — this becomes your member login.">
        <input name="password" type="password" required minLength={8} autoComplete="new-password" className={inputCls} placeholder="••••••••" />
      </Field>
      <FormError error={state?.error} />
      {/* Next screen is the email code, not the contract — say so. */}
      <Submit size="lg">Continue →</Submit>
    </form>
  );
}

/** Admin: approve/reject an organisation's documents (verification queue). */
export function VerifyOrgForm({ membershipId }: { membershipId: string }) {
  const [state, action] = useActionState(verifyOrgAction as FormAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="membershipId" value={membershipId} />
      <Field label="Rejection reason (required only to reject)">
        <input name="reason" className={`${inputCls} sm:min-w-64`} placeholder="e.g. document illegible / name mismatch" />
      </Field>
      <button type="submit" name="decision" value="approve"
        className="inline-flex min-h-11 items-center justify-center px-5 rounded-sm bg-chamber font-medium uppercase tracking-[0.14em] text-xs text-ivory-50 ring-1 ring-inset ring-ivory-50/10 transition-colors duration-[var(--duration-quick)] ease-editorial hover:bg-accent-bright focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        Approve & activate
      </button>
      <button type="submit" name="decision" value="reject"
        className="inline-flex min-h-11 items-center justify-center rounded-full border border-red-400/40 px-5 text-sm text-red-300 hover:bg-red-500/10">
        Reject
      </button>
      <FormError error={state?.error} />
    </form>
  );
}

/** Member: public profile editor (logo, photo, bio, slug, visibility). */
export function ProfileForm({ profile }: {
  profile: { slug: string | null; bio: string | null; isPublic: boolean; hasLogo: boolean; hasPhoto: boolean };
}) {
  const [state, action] = useActionState(updateProfileAction as FormAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <Field label="Your public link" hint="Letters, numbers and dashes — this becomes /profile/your-link.">
        <input name="slug" defaultValue={profile.slug ?? ""} className={inputCls} placeholder="acme-regenerative" />
      </Field>
      <Field label="Short bio (up to 600 characters)">
        <textarea name="bio" rows={3} defaultValue={profile.bio ?? ""} className={inputCls}
          placeholder="Who you are, what your enterprise does, and why it matters." />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={profile.hasLogo ? "Replace company logo" : "Company logo"} hint="Square PNG/JPG works best.">
          <input name="logo" type="file" accept="image/*"
            className="block w-full text-sm text-mist file:mr-3 file:rounded-full file:border-0 file:bg-gold-500/20 file:px-4 file:py-3 file:text-xs file:text-accent" />
        </Field>
        <Field label={profile.hasPhoto ? "Replace profile picture" : "Profile picture"}>
          <input name="photo" type="file" accept="image/*"
            className="block w-full text-sm text-mist file:mr-3 file:rounded-full file:border-0 file:bg-gold-500/20 file:px-4 file:py-3 file:text-xs file:text-accent" />
        </Field>
      </div>
      <label className="flex items-start gap-3 rounded-xl border border-line bg-ink-800/50 px-4 py-3 text-sm text-ivory-200">
        <input type="checkbox" name="public" defaultChecked={profile.isPublic} className="mt-0.5 h-4 w-4 accent-[#EF463B]" />
        <span><strong className="text-ivory-50">Make my profile public.</strong> Anyone with your link can view it — no login needed. Untick any time to take it offline instantly.</span>
      </label>
      <FormError error={state?.error} />
      <Submit>Save profile</Submit>
    </form>
  );
}

export function SignForm({ membershipId }: { membershipId: string }) {
  const [state, action] = useActionState(signContractAction as FormAction, undefined);
  const [name, setName] = useState("");
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="membershipId" value={membershipId} />
      <Field label="Sign by typing your full legal name">
        <input name="signerName" value={name} onChange={(e) => setName(e.target.value)} required className={inputCls} placeholder="Jane Whitfield" />
      </Field>
      {name.trim().length > 1 && (
        <div className="rounded-xl border border-line bg-ink-800/60 px-6 py-4">
          <p className="text-[10px] uppercase tracking-[0.3em] text-mist">Signature preview</p>
          <p className="mt-1 font-display text-3xl italic text-gold-grad">{name}</p>
        </div>
      )}
      <label className="flex items-start gap-3 text-sm text-ivory-200">
        <input type="checkbox" name="agreed" className="mt-1 h-4 w-4 accent-[#EF463B]" />
        I confirm I have read the agreement and intend my typed name to be my legally binding electronic signature.
      </label>
      <FormError error={state?.error} />
      <div className="flex flex-wrap items-center gap-3">
        <Submit size="lg">Sign agreement</Submit>
      </div>
    </form>
  );
}

/** Real card payment: one button that hands over to Stripe's hosted checkout.
 *  No card fields here — the card number is typed on Stripe's page, never ours. */
function StripePayForm({ membershipId, priceMinor }: { membershipId: string; priceMinor: number }) {
  const [state, action] = useActionState(payCardAction as FormAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="membershipId" value={membershipId} />
      <p className="text-sm leading-6 text-ivory-100">
        You will be taken to Stripe’s secure payment page to pay by card, Apple Pay or Google Pay,
        then brought straight back here. A receipt is emailed to you.
      </p>
      <FormError error={state?.error} />
      <Submit size="lg">Pay £{(priceMinor / 100).toLocaleString("en-GB", { minimumFractionDigits: 2 })} securely</Submit>
    </form>
  );
}

export function PayForms({ membershipId, priceMinor, allowsDirectDebit, live = false }: { membershipId: string; priceMinor: number; allowsDirectDebit: boolean; live?: boolean }) {
  if (live) return <StripePayForm membershipId={membershipId} priceMinor={priceMinor} />;
  return <SimulatedPayForms membershipId={membershipId} priceMinor={priceMinor} allowsDirectDebit={allowsDirectDebit} />;
}

function SimulatedPayForms({ membershipId, priceMinor, allowsDirectDebit }: { membershipId: string; priceMinor: number; allowsDirectDebit: boolean }) {
  const [cardState, cardAction] = useActionState(payCardAction as FormAction, undefined);
  const [ddState, ddAction] = useActionState(payDirectDebitAction as FormAction, undefined);
  const [tab, setTab] = useState<"card" | "dd">("card");
  const [months, setMonths] = useState<3 | 6>(6);
  const price = priceMinor / 100;

  return (
    <div>
      {/* role="group" + aria-pressed, not tablist/tab: there is no tabpanel and
          no arrow-key handling here, so the tab roles promised a widget that does
          not exist and AT announced "tab 1 of 2" against nothing. */}
      <div role="group" aria-label="Payment method" className="mb-6 flex flex-wrap gap-2">
        <button type="button" onClick={() => setTab("card")}
          aria-pressed={tab === "card"} className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-5 text-sm transition-colors ${tab === "card" ? "bg-gold-500/20 text-accent border border-line" : "border border-transparent text-mist hover:text-ivory-100"}`}>
          Pay by card
        </button>
        {allowsDirectDebit && (
          <button type="button" onClick={() => setTab("dd")}
            aria-pressed={tab === "dd"} className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-5 text-sm transition-colors ${tab === "dd" ? "bg-gold-500/20 text-accent border border-line" : "border border-transparent text-mist hover:text-ivory-100"}`}>
            Direct Debit instalments
          </button>
        )}
      </div>

      {tab === "card" ? (
        <form action={cardAction} className="space-y-4">
          <input type="hidden" name="membershipId" value={membershipId} />
          <Field label="Card number"><input inputMode="numeric" autoComplete="cc-number" className={inputCls} placeholder="4242 4242 4242 4242" defaultValue="4242 4242 4242 4242" /></Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Expiry"><input inputMode="numeric" autoComplete="cc-exp" className={inputCls} placeholder="12/28" defaultValue="12/28" /></Field>
            <Field label="CVC"><input inputMode="numeric" autoComplete="cc-csc" className={inputCls} placeholder="123" defaultValue="123" /></Field>
          </div>
          <FormError error={cardState?.error} />
          <div className="flex flex-wrap items-center gap-3">
            <Submit size="lg">Pay £{price.toLocaleString("en-GB")} now</Submit>
            <DemoTag>Simulated — no real charge</DemoTag>
          </div>
        </form>
      ) : (
        <form action={ddAction} className="space-y-4">
          <input type="hidden" name="membershipId" value={membershipId} />
          <input type="hidden" name="months" value={months} />
          {/* aria-pressed so the chosen term is exposed: it existed only as a
              border-opacity difference plus a hidden input, so a screen-reader
              user could not tell whether they were committing to 3 or 6
              collections before submitting. */}
          <div role="group" aria-label="Number of monthly collections" className="grid grid-cols-2 gap-3">
            {[3, 6].map((m) => (
              <button key={m} type="button" onClick={() => setMonths(m as 3 | 6)}
                aria-pressed={months === m}
                className={`rounded-xl border px-4 py-4 text-left transition-colors ${months === m ? "border-line bg-gold-500/10" : "border-line hover:border-line"}`}>
                <p className="font-display text-xl text-ivory-50">{m} months</p>
                <p className="mt-1 text-sm text-mist">£{Math.ceil(priceMinor / m / 100).toLocaleString("en-GB")}/month</p>
              </button>
            ))}
          </div>
          <Field label="Account holder"><input className={inputCls} placeholder="Jane Whitfield" defaultValue="Demo Account Holder" /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Sort code"><input inputMode="numeric" className={inputCls} placeholder="20-00-00" defaultValue="20-00-00" /></Field>
            <Field label="Account number"><input inputMode="numeric" className={inputCls} placeholder="55779911" defaultValue="55779911" /></Field>
          </div>
          <FormError error={ddState?.error} />
          <div className="flex flex-wrap items-center gap-3">
            <Submit size="lg">Set up mandate & pay first instalment</Submit>
            <DemoTag>Simulated Bacs</DemoTag>
          </div>
        </form>
      )}
    </div>
  );
}

/* ── Member portal ────────────────────────────────────── */

export function BookEventForm({ eventId }: { eventId: string }) {
  const [state, action] = useActionState(bookMainEventAction as FormAction, undefined);
  return (
    <form action={action} className="mt-4 space-y-2">
      <input type="hidden" name="eventId" value={eventId} />
      <Submit size="sm">Book your delegate place</Submit>
      <FormError error={state?.error} />
    </form>
  );
}

export function IntentUploadForm({ applicationId }: { applicationId: string }) {
  const [state, action] = useActionState(submitIntentAction as FormAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="applicationId" value={applicationId} />
      <input name="intentLetter" type="file" accept=".pdf,.doc,.docx"
        className="block w-full text-sm text-mist file:mr-4 file:rounded-full file:border-0 file:bg-gold-500/20 file:px-5 file:py-3 file:text-sm file:text-accent hover:file:bg-gold-500/30" />
      <FormError error={state?.error} />
      <Submit size="sm">Upload intent letter</Submit>
    </form>
  );
}

export function BookSessionForm({ assignmentId }: { assignmentId: string }) {
  const [state, action] = useActionState(bookSessionAction as FormAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="assignmentId" value={assignmentId} />
      <Field label="Date & time"><input name="scheduledAt" type="datetime-local" required className={inputCls} /></Field>
      <Field label="Duration">
        <select name="durationMin" className={inputCls} defaultValue="60">
          <option value="30">30 min</option><option value="60">1 hour</option>
          <option value="90">1.5 hours</option><option value="120">2 hours</option>
        </select>
      </Field>
      <Submit size="md">Book session</Submit>
      <FormError error={state?.error} />
    </form>
  );
}

export function ArticleEditor({ article, maxWords }: {
  article?: { id: string; title: string; body: string; status: string } | null; maxWords: number;
}) {
  const [state, action] = useActionState(saveArticleAction as FormAction, undefined);
  const [body, setBody] = useState(article?.body ?? "");
  const words = body.trim() ? body.trim().split(/\s+/).length : 0;
  const over = words > maxWords;
  const locked = article ? ["APPROVED", "PUBLISHED"].includes(article.status) : false;

  return (
    <form action={action} className="space-y-4">
      {article && <input type="hidden" name="id" value={article.id} />}
      <Field label="Title">
        <input name="title" defaultValue={article?.title} required disabled={locked} className={inputCls} placeholder="How your enterprise is changing the game" />
      </Field>
      <Field label={`Article body — ${words.toLocaleString()} / ${maxWords.toLocaleString()} words`}>
        <textarea name="body" rows={12} disabled={locked} value={body} onChange={(e) => setBody(e.target.value)}
          className={`${inputCls} ${over ? "border-red-400/60" : ""}`} placeholder="Tell your story…" />
      </Field>
      <div className="h-1.5 overflow-hidden rounded-full bg-ink-700">
        <div className={`h-full rounded-full transition-all duration-300 ${over ? "bg-red-400" : "bg-linear-to-r from-gold-400 to-gold-600"}`}
          style={{ width: `${Math.min(100, (words / maxWords) * 100)}%` }} />
      </div>
      <Field label="Images (up to 2, HD)" hint="JPEG or PNG.">
        <input name="images" type="file" accept="image/*" multiple disabled={locked}
          className="block w-full text-sm text-mist file:mr-4 file:rounded-full file:border-0 file:bg-gold-500/20 file:px-5 file:py-3 file:text-sm file:text-accent" />
      </Field>
      <FormError error={state?.error} />
      {!locked && (
        <div className="flex flex-wrap gap-3">
          <button type="submit" name="submit" value="false" className="inline-flex min-h-11 items-center rounded-full border border-line px-6 text-sm text-ivory-100 hover:bg-gold-500/10">Save draft</button>
          <button type="submit" name="submit" value="true" disabled={over} className="inline-flex min-h-11 items-center px-6 rounded-sm bg-chamber font-medium uppercase tracking-[0.14em] text-xs text-ivory-50 ring-1 ring-inset ring-ivory-50/10 transition-colors duration-[var(--duration-quick)] ease-editorial hover:bg-accent-bright focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50">Submit for review</button>
        </div>
      )}
    </form>
  );
}

export function VideoBriefForm() {
  const [state, action] = useActionState(submitVideoBriefAction as FormAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <Field label="Production brief" hint="Location, people to feature, key messages, deadline hopes.">
        <textarea name="brief" rows={4} className={inputCls} placeholder="Feature our HQ and CEO interview…" />
      </Field>
      <FormError error={state?.error} />
      <Submit size="sm">Submit brief to production</Submit>
    </form>
  );
}

export function PitchForm({ pitch }: { pitch?: { id: string; title: string; summary: string; visibilityConsent: boolean } | null }) {
  const [state, action] = useActionState(savePitchAction as FormAction, undefined);
  return (
    <form action={action} className="space-y-4">
      {pitch && <input type="hidden" name="id" value={pitch.id} />}
      <Field label="Opportunity title"><input name="title" defaultValue={pitch?.title} required className={inputCls} placeholder="Series A — £4M" /></Field>
      <Field label="Summary for investors"><textarea name="summary" rows={4} defaultValue={pitch?.summary} required className={inputCls} placeholder="Traction, market, raise…" /></Field>
      <Field label="Pitch materials (deck, one-pager)" hint="PDF preferred; visible to investors only with your consent.">
        <input name="materials" type="file" accept=".pdf,.ppt,.pptx,.doc,.docx" multiple
          className="block w-full text-sm text-mist file:mr-4 file:rounded-full file:border-0 file:bg-gold-500/20 file:px-5 file:py-3 file:text-sm file:text-accent" />
      </Field>
      <label className="flex items-start gap-3 rounded-xl border border-line bg-ink-800/50 px-4 py-3 text-sm text-ivory-200">
        <input type="checkbox" name="consent" defaultChecked={pitch?.visibilityConsent} className="mt-0.5 h-4 w-4 accent-[#EF463B]" />
        <span><strong className="text-ivory-50">Investor visibility consent.</strong> Make this opportunity visible to accredited Investor accounts ahead of the Summit. You can withdraw consent at any time.</span>
      </label>
      <FormError error={state?.error} />
      <Submit>Save opportunity</Submit>
    </form>
  );
}

/* ── Staff ────────────────────────────────────────────── */

export function ReasonForm({ action: act, hiddenFields, label, cta, variant = "ghost", placeholder }: {
  action: "unlock" | "credit" | "cancelSlot"; hiddenFields: Record<string, string>;
  label: string; cta: string; variant?: "gold" | "ghost" | "danger"; placeholder?: string;
}) {
  const map: Record<string, FormAction> = {
    unlock: manualUnlockAction as FormAction,
    credit: manualCreditAction as FormAction,
    cancelSlot: cancelSlotAction as FormAction,
  };
  const [state, formAction] = useActionState(map[act], undefined);
  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      {Object.entries(hiddenFields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {act === "credit" && (
        <Field label="Amount £ (negative = refund)"><input name="amount" type="number" step="0.01" required className={`${inputCls} w-36`} /></Field>
      )}
      <Field label={label}>
        <input name="reason" required className={`${inputCls} min-w-56`} placeholder={placeholder ?? "Reason (written to audit log)"} />
      </Field>
      <Submit size="sm" variant={variant}>{cta}</Submit>
      <FormError error={state?.error} />
    </form>
  );
}

export function LeadForm({ lead }: { lead?: { id: string; name: string; email: string; company: string | null; stage: string; notes: string | null } | null }) {
  const [state, action] = useActionState(saveLeadAction as FormAction, undefined);
  return (
    <form action={action} className="grid gap-3 md:grid-cols-2">
      {lead && <input type="hidden" name="id" value={lead.id} />}
      <Field label="Name"><input name="name" defaultValue={lead?.name} required className={inputCls} /></Field>
      <Field label="Email"><input name="email" type="email" defaultValue={lead?.email} required className={inputCls} /></Field>
      <Field label="Company"><input name="company" defaultValue={lead?.company ?? ""} className={inputCls} /></Field>
      <Field label="Stage">
        <select name="stage" defaultValue={lead?.stage ?? "NEW"} className={inputCls}>
          {["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL", "WON", "LOST"].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </Field>
      <div className="md:col-span-2">
        <Field label="Notes"><textarea name="notes" rows={2} defaultValue={lead?.notes ?? ""} className={inputCls} /></Field>
      </div>
      <div className="md:col-span-2 flex items-center gap-3">
        <Submit size="sm">{lead ? "Update lead" : "Add lead"}</Submit>
        <FormError error={state?.error} />
      </div>
    </form>
  );
}

export function ManualEnrolForm({ products }: { products: { code: string; name: string; priceMinor: number }[] }) {
  const [state, action] = useActionState(manualEnrolAction as FormAction, undefined);
  return (
    <form action={action} className="grid gap-3 md:grid-cols-2">
      <Field label="Member name"><input name="name" required className={inputCls} /></Field>
      <Field label="Email"><input name="email" type="email" required className={inputCls} /></Field>
      <Field label="Company"><input name="company" className={inputCls} /></Field>
      <Field label="Membership">
        <select name="productCode" className={inputCls}>
          {products.map((p) => <option key={p.code} value={p.code}>{p.name} — £{(p.priceMinor / 100).toLocaleString("en-GB")}</option>)}
        </select>
      </Field>
      <div className="md:col-span-2 flex items-center gap-3">
        <Submit>Start enrolment (same contract & payment gates)</Submit>
        <FormError error={state?.error} />
      </div>
    </form>
  );
}

export function LogSessionForm({ sessionId }: { sessionId: string }) {
  const [state, action] = useActionState(logSessionAction as FormAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="sessionId" value={sessionId} />
      <Field label="Session notes"><input name="notes" className={`${inputCls} sm:min-w-64`} placeholder="Outcomes, next steps…" /></Field>
      <Submit size="sm" variant="ghost">Mark delivered</Submit>
      <FormError error={state?.error} />
    </form>
  );
}

export function AssignMentorForm({ memberId, mentors }: {
  memberId: string; mentors: { id: string; name: string; role: string }[];
}) {
  const [state, action] = useActionState(assignMentorAction as FormAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="memberId" value={memberId} />
      <Field label="Mentor / Consultant">
        <select name="mentorId" className={inputCls}>
          {mentors.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.role.toLowerCase()})</option>)}
        </select>
      </Field>
      <Field label="Track">
        <select name="kind" className={inputCls}>
          <option value="senior">Senior</option>
          <option value="enterprise">Enterprise</option>
          <option value="investment">Investment</option>
        </select>
      </Field>
      <Submit size="sm" variant="ghost">Assign</Submit>
      <FormError error={state?.error} />
    </form>
  );
}

export function InviteSummitForm({ categoryId, members }: {
  categoryId: string; members: { id: string; name: string }[];
}) {
  const [state, action] = useActionState(inviteToSummitAction as FormAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="categoryId" value={categoryId} />
      <Field label="Invite member">
        <select name="memberId" className={`${inputCls} max-w-52`}>
          {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </Field>
      <Submit size="sm" variant="ghost">Invite</Submit>
      <FormError error={state?.error} />
    </form>
  );
}

export function CreateSummitForm() {
  const [state, action] = useActionState(createSummitAction as FormAction, undefined);
  return (
    <form action={action} className="grid gap-3 md:grid-cols-2">
      <Field label="Summit name"><input name="name" required className={inputCls} placeholder="UK Investors Summit — Winter 2026" /></Field>
      <Field label="Venue"><input name="venue" required className={inputCls} placeholder="Westminster, London" /></Field>
      <Field label="Event date & time"><input name="startsAt" type="datetime-local" required className={inputCls} /></Field>
      <Field label="Intent-letter deadline"><input name="deadlineAt" type="datetime-local" required className={inputCls} /></Field>
      <Field label="Slots per category" hint="Presentation, Brand Launch and Award are created automatically.">
        <input name="capacity" type="number" defaultValue={15} min={1} className={inputCls} />
      </Field>
      <div className="flex items-end gap-3">
        <Submit>Create Summit</Submit>
        <FormError error={state?.error} />
      </div>
    </form>
  );
}

export function EraseMemberForm({ userId }: { userId: string }) {
  const [state, action] = useActionState(eraseMemberAction as FormAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="userId" value={userId} />
      <Field label="GDPR erasure — reason (audited)" hint="Anonymises identity; financial ledger retained under legal obligation.">
        <input name="reason" required className={`${inputCls} sm:min-w-64`} placeholder="Member requested erasure on…" />
      </Field>
      <Submit size="sm" variant="danger">Erase identity</Submit>
      <FormError error={state?.error} />
    </form>
  );
}

/** Invite a staff member. Shows the one-time set-password link afterwards so
 *  it can be passed on by hand if email is not being delivered yet. */
export function InviteStaffForm() {
  const [state, action] = useActionState(inviteStaffAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Name"><input name="name" required maxLength={120} className={inputCls} placeholder="Jane Whitfield" /></Field>
        <Field label="Email"><input name="email" type="email" required maxLength={254} className={inputCls} placeholder="jane@193cc.co.uk" /></Field>
        <Field label="Role">
          <select name="role" required defaultValue="SALES_REP" className={inputCls}>
            <option value="ADMIN">Administrator</option>
            <option value="SALES_REP">Sales</option>
            <option value="MENTOR">Mentor</option>
            <option value="CONSULTANT">Consultant</option>
            <option value="INVESTOR">Investor</option>
          </select>
        </Field>
      </div>
      <FormError error={state?.error} />
      {state?.link && (
        <p role="status" className="rounded-xl border border-line bg-ink-800/60 px-4 py-3 text-sm leading-6 text-ivory-100">
          Account created for {state.email}. They have been emailed a link to choose a password. If email is not
          being delivered yet, send them this link yourself — it works once, for 72 hours:{" "}
          <code className="break-all font-mono text-xs text-accent">{state.link}</code>
        </p>
      )}
      <Submit size="sm">Invite</Submit>
    </form>
  );
}

export function StaffActiveForm({ userId, active }: { userId: string; active: boolean }) {
  const [state, action] = useActionState(setStaffActiveAction as FormAction, undefined);
  return (
    <form action={action} className="flex items-center gap-3">
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="active" value={active ? "false" : "true"} />
      <FormError error={state?.error} />
      <Submit size="sm" variant="ghost">{active ? "Deactivate" : "Reactivate"}</Submit>
    </form>
  );
}

/** Irreversible: removes every demo account and its data. Typed confirmation. */
export function PurgeDemoForm({ accounts }: { accounts: number }) {
  const [state, action] = useActionState(purgeDemoDataAction, undefined);
  if (state?.done) {
    return <p role="status" className="text-sm text-ivory-100">Done — {state.accounts} demo account{state.accounts === 1 ? "" : "s"} and their data have been removed.</p>;
  }
  return (
    <form action={action} className="space-y-4">
      <Field label={`Type REMOVE DEMO DATA to remove ${accounts} demo account${accounts === 1 ? "" : "s"}`}>
        <input name="confirm" required autoComplete="off" className={inputCls} placeholder="REMOVE DEMO DATA" />
      </Field>
      <FormError error={state?.error} />
      <Submit size="sm" variant="danger">Remove demo data</Submit>
    </form>
  );
}

export function PriceForm({ productId, currentMinor }: { productId: string; currentMinor: number }) {
  const [state, action] = useActionState(updatePriceAction as FormAction, undefined);
  return (
    <form action={action} className="flex items-end gap-2">
      <input type="hidden" name="productId" value={productId} />
      <Field label="Fee £">
        <input name="price" type="number" step="1" min="1" defaultValue={currentMinor / 100} className={`${inputCls} w-28`} />
      </Field>
      <Submit size="sm" variant="ghost">Save</Submit>
      <FormError error={state?.error} />
    </form>
  );
}

export function InterestForm({ pitchId, existingNote }: { pitchId: string; existingNote?: string | null }) {
  const [state, action] = useActionState(expressInterestAction as FormAction, undefined);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="pitchId" value={pitchId} />
      <Field label="Note to the team">
        <input name="note" defaultValue={existingNote ?? ""} className={`${inputCls} sm:min-w-64`} placeholder="Requesting data room…" />
      </Field>
      <Submit size="sm">{existingNote ? "Update interest" : "Express interest"}</Submit>
      <FormError error={state?.error} />
    </form>
  );
}
