---
tags: [meta, changelog]
updated: 2026-12-01
---

# Changelog

Chronological log of notable changes to **this project**. Newest first.
Human-curated — not a mirror of `git log`.

Log a change here when it would surprise someone returning in six months: a new
dependency, a new route or section, a convention bent, a bug whose cause is worth
remembering. Routine commits do not need an entry.

For *why* the conventions are what they are, see [[decisions-log]].

---

## 2026-12-01 — Visual redesign: one type system, gold text, one button (ADR-0039)

The editorial look approved on the home page now runs through the sign-up
funnel and the whole portal. Made at the source — tokens and
`src/components/ui.tsx` — plus one codemod.

- **Type:** `font-display` and `font-sans` now resolve to Instrument Serif and
  Geist. Roboto and Roboto Condensed are no longer loaded (five families → three).
- **Colour:** every `text-gold-*` (red type on maroon) became `text-accent`
  (gold) — 47 files. Focus rings are gold.
- **Buttons:** small capitals with open tracking, squared, flat; four
  hand-rolled gradient pills (dark text on red) replaced with the same style.
- **Fields:** visible hairline border, night ground, mono labels.
- **Figures** use the new `figure` utility (sans, equal-width digits): in the
  serif, "101 members" read as "lOl" and "1 / 2 hrs" as "l / 2 hrs".
- Admin → Settings inputs are labelled (8 unlabelled inputs → 0; the only
  failures an axe scan of 21 funnel and portal pages found, before or after).

**Measured.** axe on 21 pages × desktop + phone: 16 failing elements → 0.
Lighthouse mobile, same machine, before → after: `/join` 70 → 71 (5 runs),
`/` 61 → 70 (3 runs) — no regression. All 135 browser checks and
`yarn test:integrity` still pass.

**Pitfall recorded:** the container was replaced mid-session and the new one
scored ~15 points lower on the *unchanged* build. A before/after is only valid
on one machine — rebuild the "before" and measure both ([[pitfalls]]).

Not done: a designer's review, a real phone, Safari. The `gold-*` token names
still mean red.

## 2026-12-01 — Accessibility, navigation, responsiveness and load (measured)

Measured with `yarn qa:lh` / `yarn qa:axe` on a local production build
(localhost — confirm on the live host), and a scripted sweep.

| | Before | After |
|---|---|---|
| `/` desktop | P 95 · A 96 · TBT 37 ms | P 96 · **A 100** · TBT 11 ms (5 runs) |
| `/` mobile | P 74 · A 96 · TBT 250 ms · LCP 4.9 s | P 78 · **A 100** · TBT 146 ms · LCP 4.6 s (5 runs) |
| `/join` mobile | P 80 · LCP 4.8 s | P 86 · LCP 3.6 s |
| `/gallery` mobile | P 80 · LCP 4.8 s | P 85 · LCP 4.0 s |
| `/summit` desktop | — | P 99 · A 100 |

**Mobile Performance is still under the 90 bar on every page measured.** The
remaining cost is script work before first paint on a simulated slow phone;
the home page's intro and animation code is the next place to look.

- **Accessibility 96 → 100 on `/`:** `aria-label` was on `<p>`/`<span>`/`<div>`
  (not allowed) in `ScrollWords`, `Scramble` and the country band — now a
  visually-hidden copy of the text, or `role="group"`.
- **Skip link** on every public page; every `<main>` is `id="main"`. On the home
  page the header and footer are now outside `<main>`.
- **Mobile menu:** follows the visible viewport (`h-dvh` + safe areas), takes
  focus, keeps it, gives it back on close.
- **First heading renders at once** on `/join`, `/join/[code]`, `/summit`,
  `/events/house-of-lords`, `/login`, the password pages and the gallery
  (`<Reveal immediate>`) — see [[fix-catalog]].
- **`/`, `/join`, `/summit`, `/events/house-of-lords` are cached** (rebuilt at
  most every 5 minutes, and at once when staff change a price, a Summit or a
  slot) instead of rendered per request. They no longer wait on the database
  for each visitor.
- **Fonts:** only the headline and body families are preloaded; three others
  load on demand. **Hero image:** `preload` + `fetchPriority="high"` (`priority`
  is deprecated in Next 16).
- **Living background:** starts when the browser is idle, is a still frame in
  the portal, and no longer reallocates on a phone's toolbar resize.
- **Admin → Settings no longer scrolls sideways on a phone** (was 41 px wide).
  Table scroll cue is a theme colour (was a white strip). Background film has
  a pause button. Portal pages have their own tab titles and are `noindex`;
  the portal has its own error screen that keeps the menu.
- **Sweep:** 26 pages × phone / tablet / desktop — no sideways scroll, no
  errors. `yarn qa:axe` (contrast, target size) passes at rest on `/`,
  `/gallery`, `/join`, `/login`, `/summit`, desktop and mobile.

Not done: opened on a real phone; Safari/WebKit (the engine could not be
downloaded here); the contrast scan on signed-in portal pages; pagination on
admin lists; the design conversion of the ported pages (ADR-0029/0030).

## 2026-12-01 — Gallery, permanent file storage, Activity dashboard, notifications

ADR-0037 / ADR-0038. Notes: [[gallery]], [[file-storage]],
[[activity-notifications]]. New dependency: `@vercel/blob`. Migration
`gallery_activity_notifications` (additive: `Album`, `MediaItem`, `StoredFile`,
`PageView`, `Notification`).

- **Gallery** — `/gallery`, `/gallery/[slug]` with a keyboard- and
  swipe-operable lightbox; Admin → Gallery to create albums, upload photos
  (resized in the browser to 2400 px JPEG), add YouTube/Vimeo links, caption,
  reorder, choose a cover, publish. Linked from the header, mobile menu,
  footer and sitemap.
- **File storage** — uploads go to Vercel Blob when `BLOB_READ_WRITE_TOKEN` is
  set; otherwise disk as before. Every upload has a `StoredFile` row.
  **The Blob path has not been run against a real store.**
- **Activity** — Admin → Activity: registrations, engagement, payments and
  website visits over 7/30/90 days against the period before, a funnel, top
  pages/referrers/devices/countries, a plain-words feed, CSV exports.
- **Website analytics** — first-party, cookieless page-view counting
  (`/api/track`); honours Do Not Track and Global Privacy Control.
- **Notifications** — a bell for every role with an unread count, fed by the
  same events that send email.
- 47 scripted-browser checks, including the lightbox from the keyboard, an
  unpublished photo not being reachable, and tracking not setting a cookie.

**Trap worth remembering:** `page.fill('[name="description"]')` matched the
page's `<meta name="description">` first. Qualify form selectors by element.

## 2026-11-30 — Go-live: demo accounts blocked and removable, staff accounts

ADR-0036, runbook: [[go-live]].

- **Demo accounts cannot sign in on a production build** (sign-in, existing
  sessions, password reset) unless `SHOW_DEMO_LOGINS=true`.
- `POST /api/bootstrap-admin` (needs `BOOTSTRAP_TOKEN`) creates the first real
  administrator and returns a one-time set-password link; closed once one exists.
- Admin → Settings gains a **Go-live checklist** read from the running system,
  **Remove demo data** (typed confirmation, one transaction), and **Staff
  accounts** — invite by role, deactivate. Until now staff could only be
  created by the demo seed.
- Labels that claimed "demo" unconditionally now appear only while true: the
  portal banner (payments simulated), the Email log tag and the verify-email
  note (mail not configured). The "Simulated e-signature" tag is gone — the
  typed signature is recorded with a document hash, address and time.

## 2026-11-30 — Real card payments (Stripe Checkout)

ADR-0035, full note: [[payments-stripe]]. New dependency: `stripe`.

- Setting `STRIPE_SECRET_KEY` turns the pay page into a hand-off to Stripe's
  hosted checkout; without it the simulated screen is unchanged. New route
  `POST /api/webhooks/stripe`; new tables `Payment`, `WebhookEvent`; new
  provider `STRIPE_CARD` (migration `stripe_payments`, additive).
- A payment is settled by the webhook **or** by the return page asking Stripe —
  both go through `settleGatewayPayment()`, under the membership lock.
- Members get a receipt link in *Membership & wallet* and a *Complete payment*
  button; staff get *Email payment link* on the member page.
- An applicant who signs in before proving their email is sent back to the
  verification step with a fresh code.
- **Tested against `e2e/fake-stripe.mjs`, not the real Stripe API** — 23
  browser checks (return path, webhook-only path, bad signature, amount
  mismatch, double payment, 8 webhooks at once). One real test-mode payment is
  still required before go-live.
- Direct Debit instalments are hidden while Stripe is on (still simulated).

## 2026-11-30 — Integrity foundation (stage 2 of the hardening plan)

ADR-0034, full note: [[integrity]]. Proven by `yarn test:integrity` (25 checks
of simultaneous requests) and 51 scripted-browser checks against a production
build.

- **Each payment, collection, approval and signature happens once.** They now
  take a row lock, check state under it, and write ledger + status + audit in
  one transaction (`atomic()` in `src/server/tx.ts`); email and other side
  effects run after commit. Before: a double-click could charge and activate
  twice, and the scheduler and a staff member could both take an instalment.
- **Migration `integrity_foundation`** (additive): append-only triggers on
  `LedgerEntry` / `AuditLog` (previously created only by the demo seed), unique
  `(membershipId, instalmentNo)`, price snapshot on `Membership`, signing
  evidence on `Contract`, `PaymentPlan.totalMinor`, tables `Session`,
  `PasswordReset`, `RateLimit`, `JobLease`, and indexes on the hot queries.
- **The fee signed is the fee charged**, and it is printed in the contract.
  Direct Debit uses the same total as card (it ignored discounts) and its
  instalments now sum to it exactly (they over-collected by up to 5p).
- **Sessions are stored** — sign-out, password reset and erasure end them at
  once. **Everyone is signed out once by this deploy** (old cookies carry no
  session id).
- **Password reset** — `/forgot-password`, `/reset-password/[token]`.
- **Rate limits in Postgres**, replacing two in-memory maps that did nothing on
  serverless: sign-in, email codes, reset requests, Companies House preview,
  the assistant (which also no longer trusts a client-sent forwarding header
  or lets one visitor write into another's conversation).
- **Scheduler** holds a lease row instead of a 10-minute transaction; a plan
  whose membership has ended is cancelled rather than charged.
- **Erasure** now also ends applications in flight, cancels Direct Debit
  plans, removes the public profile and signs the person out.
- **Every env var goes through `src/env.ts`** and is in `.env.example`;
  `yarn verify` is down from 4 expected FAILs to 3.
- A manual refund can no longer exceed what the member has paid; one manual
  ledger entry is capped at £100,000.

**Trap worth remembering:** `src/instrumentation.ts` must read
`process.env.NEXT_RUNTIME` literally. Next replaces it at build time and drops
the Node-only branch from the Edge bundle; reading it through `env.ts` pulled
`crypto` into the Edge build ("Ecmascript file had an error").

## 2026-11-30 — Security patch (stage 1 of the hardening plan)

Found by a four-part audit of the live platform; each fix was exercised against
a production build with a scripted browser (32 checks) before commit. ADR-0033.

- **Account takeover closed.** The public join form reused any existing account
  found by email and then issued a session with that account's role — an
  admin's address was enough to become admin. A session is now issued only for
  an account the request itself created; an existing email must already be
  signed in. `startEnrolment` refuses any non-member account outright.
- **Enrolment steps need a claim, not a link.** `/verify-email`, `/sign`, `/pay`,
  `/status` and their actions (resend/confirm code, sign, pay by card, pay by
  Direct Debit) now require the applicant, the staff member who enrolled them,
  or an admin — `src/server/enrolment-access.ts`. Signed-out visitors go to
  `/login?next=…` and come back; `next` only accepts an enrolment step.
- **Contract HTML is escaped.** The applicant's name went raw into `docHtml`,
  which admins open. Contracts created *before* this date are not rewritten —
  check `Contract."docHtml"` for `<script`/`onerror` before trusting old rows.
- **Uploads are private per record and typed.** `/api/files` checked sign-in
  only; it now authorises by the record the file belongs to
  (`src/server/file-access.ts`). `saveUpload` takes a kind with an extension
  allow-list and checks the file's leading bytes (no SVG/HTML). Both file
  routes send an explicit `Content-Type`, `nosniff` and a sandbox CSP; keys are
  validated and the path check no longer matches sibling directories.
- **`next` 16.3.7 → 16.4.6, `zod` → 4.6.7** — `yarn audit` reported two critical
  advisories against 16.3.7.
- The demo seeds refuse to run when `NODE_ENV`/`VERCEL_ENV` is `production`;
  `proxy.ts` no longer accepts the `dev-secret` fallback in production;
  `/storage/` is git-ignored.

**Not in this patch (still open):** payments and e-signature remain simulated,
so a signed-in applicant can still activate without paying; the append-only
triggers still exist only in the seed; email codes have no attempt limit;
sessions cannot be revoked. These are stages 2–4.

## 2026-10-12 (assistant)

**"Ask 193 CC" assistant (ADR-0032).** Floating gilt chat on every public page —
streamed, cited answers grounded in the site + live tiers/prices/events; suggested
questions; follow-up rewriting; thumbs feedback; session memory. Admin → AI
assistant: encrypted keys, model/creativity/instructions, re-index, add documents,
live test console, conversation log. New tables via migration `assistant_rag`
(additive). Rate limit 20 questions / 10 min per visitor.

## 2026-10-12 (globe stories, velvet, collage)

**Globe story tour.** After ignition the Reach globe flies to London, Dubai and
India; a gilt photo card pops out of each pin on a leader line, captioned only from
193 CC's own posts. Drag pauses it; searching a story country opens its card.
**Velvet ground** (Elysian reference): six slow radial pools of chamber red / black
/ gold in `LivingBackground`. **`FloatingGallery`** replaces `ScrollReel` in №03 —
scattered photos with depth parallax and caps + italic captions; two-up grid on
phones. Measured 59fps, 0 long tasks. ui-design-system skill installed user-wide
(~/.claude/skills; upstream literal bug on line 64 patched locally).

## 2026-10-12 (living background, site-wide)

`LivingBackground` moved to the root layout — every public page, the portal, the
holding page and error/404 pages share one instance (it keeps running through
route transitions; hidden in print). Opaque page grounds removed from GuideShell,
/guides and /holding; the /login photo drops to -z-20 so the motion plays over it.

## 2026-10-12 (living background)

**Always-on motion, from screen-recorded references** (Aura: Nexara, Kairo, Sequra).
`LivingBackground`: fixed canvas behind the homepage — 193 gold motes converging on
London, a chamber-red thread with a travelling gold pulse, diagonal hatching; 30fps,
paused when hidden, static under reduced motion. Homepage sections now transparent /
translucent over it. `ChapterRail` (rotating seal + chapter numbers), `Scramble`
chapter labels, `PixelSwap` dissolve on the Summit stills, `WordStack`
(PITCH / LAUNCH / RECOGNISE), outlined 193 behind the red band, blur-to-sharp
`Reveal`. Measured 60fps, 0 long tasks while scrolling (headless, GPU off).

## 2026-10-12 (motion pass)

**Ceremony motion layer.** Opening sequence (`Preloader`): chamber-red doors,
gilt seam, counter to 193, doors part onto the cover — once per session, decided
once per page load (dev StrictMode double-effect fix). `RouteDoors` replaces
`RouteFade` on public pages (portal keeps `RouteFade`). Gold cursor with a
"View" lens on photographs. Homepage: cover push-in zoom + dim on exit; chamber-red
figures band (tonal ladder: black / maroon / chamber red); `ScrollWords` founding
quote; `IrisReveal` Summit chapter; two `VelocityMarquee` outline bands. All
scroll-linked pieces check prefers-reduced-motion themselves (`useStill`).

## 2026-10-12 (late)

**Reach globe rebuilt (`CountryGlobe`).** Real continents as a gold dot-matrix
and all 193 UN member states as pins (Natural Earth via world-atlas, baked into
`src/lib/globe-data.ts` by `yarn geo:build` — geo libraries are dev-only).
Countries ignite outward from London while a counter runs to 193; drag to turn,
hover for names, "Find your country" turns the globe to it. Old `globe.tsx`
removed. The 193 is the UN member states the consortium is open to — there is
no per-member country data to show yet.

## 2026-10-12 (night)

**Lords palette (ADR-0031).** Site-wide dark maroon / black / gold-leaf scheme
taken from the House of Lords footage; scrolled header is dark glass; old
`brand`/`gold`/`amber` scales remapped to chamber red and gold so legacy pages
follow. Homepage: gilded headline words and figures, `ChamberLight` scroll glow,
gilt mounts on revealed photos, gold/chamber globe, scroll-linked `CountryBand`.

## 2026-10-12 (evening)

**№03 Launched at Parliament + 193 CC's own media.** New homepage chapter
built from 193 CC's LinkedIn film (Sportto unveiling, House of Lords) and the
full-resolution Summit 2023 originals from 193countriesconsortium.com; later
chapters renumbered 04–06. All seven 193 CC LinkedIn video posts
archived locally; №03 adds Columbus and Sicher Mayor reveals, the 21 July 2023
date (from the GSS banners) and an October 2025 coda with a vertical film of the
GSS Safety Awards evening. New motion primitives: `ScrollReel` (pinned
filmstrip driven by vertical scroll, desktop only, off under reduced motion)
and `ReadingRule` (top progress hairline). Provenance in
`public/images/CREDITS.md`.

## 2026-10-12 (later)

**Editorial homepage + admin automation.** `/` rebuilt to ADR-0030 (cover,
figures strip, four chapters, membership index, colophon). Admin steps a rule
can decide are now automatic with off-switches (`automation.*` Settings):
Companies House clean-match activation, mentor assignment, renewal reminders,
content-review digests; hourly cron. Summit slot confirmation and editorial
approval stay manual by design. `vercel.json` restored (missing since the port).

## 2026-10-12

**This repo is now the 193 Countries Consortium platform.** The whole
membership platform (public site, join → verify email → sign → pay → status
enrolment, member and admin portal, Prisma/Postgres, auth, wallet, summit,
Companies House checks) was ported in from the previous Next 15 repo and now
runs on Next 16.3. Proven end to end against the production build: a new member
enrolled through the real UI, the database showed membership ACTIVE / contract
SIGNED, and they logged into the portal from a clean session.

- **framer-motion is allowed** — ADR-0028 amends ADR-0002. `verify.sh` updated.
- **Route in/out transitions** on the public site *and* the portal (`RouteFade`):
  measured fade out to 0 by ~215 ms, navigate at ~245 ms, back to 1 by ~510 ms.
- **Tailwind v3 → v4** via the official `@tailwindcss/upgrade` codemod; the
  config now lives in `@theme` in `src/app/globals.css`. `source("../")` kept
  so the vault's docs never become utilities.
- **middleware → `src/proxy.ts`** (Next 16). It now carries the portal role gate
  and the "under development" holding gate, not the starter's robot-view rewrite.
- **Removed starter demo routes:** `/` (empty home view), `/robot-view`,
  `/privacy-policy`, `/api/contact` — they collided with the platform's routes.
- **Pinned:** `@types/bcryptjs@^2.4.6` (the newest is an empty stub for bcryptjs
  v3) and `lucide-react@^0.469.0` (newer releases removed brand icons).
- **Gotcha recorded:** the Tailwind codemod emits `--font-display: var(--font-display)`
  when next/font uses the same variable name — a self-reference that silently
  drops the font. next/font variables are now `--font-roboto*` / `--font-jetbrains-mono`.
- **Open — `verify.sh` still FAILs four starter conventions** the ported code does
  not yet follow (CSS keyframes, hardcoded colours, routes not delegating to
  `views/`, `process.env` outside `env.ts`). See ADR-0029.

## 2026-10-10

**Consent UI is branded per project.** The cookie banner and preferences modal
now style only through `--consent-*` tokens (surface, text, action, action text,
two radii) that default to the neutral theme; every project re-points them at
its palette and matches its type and buttons as part of the first build
([[components/common|common]] → *Brand the consent UI*, step in [[new-page]],
check in `qa-verify`). The banner copy is cut to two lines: "We use cookies to
keep the site working. See our cookie policy."

## 2026-10-07

**CMS admin flow — `/cms`, three skills, copy-ready kits.** The Payload admin
built for a production site (every string editable, SEO per page with a link
preview, the site's look, consented analytics, an editor's guide with
screenshots) is now the starter's default way to add a CMS. New:
`obsidian/workflows/cms-admin.md`; skills `payload-admin` and
`payload-analytics`; `payload-cms` rewritten around decisions D1–D16 with
`references/` (content model, Supabase wiring, SEO global, legal rich text) and
`templates/` kits (`core`, `admin`, `analytics`, `guide`, `legal`) copied by
`scaffold.sh`; `tools/qa/admin-shots.mjs` (`yarn qa:shots`). Changed:
`generateMetadata` gains `absoluteTitle` / `ogImageSize` / `noIndex` / `locale`
and `getSiteStructuredData` takes overrides (both default to `siteConfig`);
`verify.sh` skips Payload's generated types and admin routes; rule `payload.md`
and [[cms-payload]] rewritten. Reasoning: [[decisions-log]] ADR-0027.

## Baseline — built from `next16-claude-starter` v0.1.0

What the starter ships, so the first project entry has something to diff against:

| Area | What is there |
|------|---------------|
| Framework | Next.js 16 App Router · React 19 · TypeScript · Yarn · Node ≥ 20.19 |
| Styling | Tailwind v4, CSS-only config, three-tier design tokens ([[design-system]]) |
| Motion | Vendored spring engine + `spring-text-engine`, shared rAF ticker, reduced-motion ([[animation-system]]) |
| Layout | Adaptive scaling grid — root font-size tracks the viewport ([[design-system]]) |
| Scroll | Lenis smooth scroll + Zustand scroll store ([[smooth-scroll]]) |
| Server | `app/api` route handlers, zod-validated env, `{ data }`/`{ error }` envelope ([[api-architecture]]) |
| SEO | Metadata generator, `robots.ts`, `sitemap.ts`, JSON-LD ([[seo-metadata]]) |
| Agent harness | 8 commands, 7 path-scoped rules, 11 skills, 4 subagents, `verify.sh` ([[agent-harness]]) |
| Not included | CMS, database, auth, payments, i18n, tests — added per project ([[backend/README]]) |

The home view (`src/views/home.tsx`, route `/`) ships empty on purpose — start
there ([[new-page]]).

<!-- Log this project's changes below, newest first, under a `## YYYY-MM-DD` heading. -->

## 2026-10-06 — The starter inherits lessons from many production sites

What 50+ production sites built from this starter taught — measured, optimised
and reviewed on real phones — is now part of the starter. Reasoning:
[[decisions-log]] ADR-0026.

- **New `knowledge/` section.** [[fix-catalog]] — every fix that moved a measured
  number, by area (LCP/load, hydration/TBT, CLS, scroll, 3D/WebGL, fonts/media,
  accessibility, SEO/robots/metadata, phones/iOS), each with symptom, cause, fix,
  before → after and *rule* (≥ 3 sites) or *observed* (1–2) status; it ends with
  the starter defaults that must not be undone. [[pitfalls]] — measurement,
  tooling, code and design-to-code traps. [[knowledge/README]] — how to use them
  and the evidence rules for adding to them; [[templates/fix-entry]].
- **New workflows.** [[testing-pipeline]] — build → `next start` → Lighthouse ×3
  PC + mobile (people + robot form) → scroll test PC + mobile (cold + warm) →
  mobile/iOS probes → axe sweep → real host → real device, with the bars:
  Performance ≥ 90 on PC and mobile, A11y/BP/SEO 100, scroll ideal (no frame
  > 50 ms). [[mobile-device-qa]] — the companion to the new `mobile-device-qa`
  skill (`/mobile`): Safari's toolbar resize, 120 Hz and dt, no phone frame caps,
  WebGL context loss, menus (dvh + safe area + dark mode), touch, gyroscope,
  loader and first scroll, stills, WebKit, the device walk.
- **Workflows updated** to the evolved practice and linked to the knowledge:
  [[optimize-load]] (the bars, the levers in the order they pay),
  [[optimize-performance]] (the scroll test's cause column → fix table),
  [[optimize-3d-scene]] (§3 prewarm against real targets; §5 **no fixed phone
  cap** + desktop 60 fps draw cap — replaces the 30/45 fps budgets; §13 never stop
  a visible canvas, context recovery; the starter's new scene helpers),
  [[qa-verification]] (layers 3 and 4: the `tools/qa/` checks and a real phone),
  [[seo-aeo]] (robot form, origin, empty `loading.tsx`, SEO 100 hiding real
  defects), [[ship]] (the new budget and post-deploy checks), [[new-page]]
  (build-it-fast defaults), [[ai-agent-guide]] and [[agent-harness]] (the new
  skill, command and `tools/qa/` scripts).

## 2026-09-30 — Dependency refresh: Next 16.3.7, React 19.3

Bumped to pick up upstream Turbopack fixes in the 16.3.x patch line.

- `next` + `eslint-config-next` 16.3.1 → 16.3.7
- `react` / `react-dom` 19.2.8 → 19.3.0 (and `@types/react*` → 19.3.0)
- `zod` 4.4.3 → 4.6.5 · `@types/node` → 24.19.0
- Still held back (see [[tech-stack]] § Deliberately held back): ESLint 10,
  TypeScript 7, `@types/node` 26.
- Installs must run on the `.nvmrc` Node (24.16.0); Yarn rejects Node < 20.19
  via `engines`.

## 2026-09-18 — `optimize-load`: Lighthouse as a measured workflow

- **New skill `optimize-load`** + `/load` command + [[optimize-load]]. Audits all
  four Lighthouse categories across **laptop, tablet and mobile**, medians of 3+
  runs, then fixes what the audit blames and re-measures. Hard rule 13 now routes
  by *which half* is slow — load → `optimize-load`, scroll jank after load →
  `optimize-performance` — because Lighthouse never scrolls and cannot see the
  second.
- **`references/runner.md`** carries the Lighthouse Node-API runner (three form
  factors, medians, per-audit failures by weight), a `PerformanceObserver` CLS
  probe — Lighthouse routinely reports shifts with **no node attached** — and the
  WCAG contrast arithmetic.
- **`references/fixes.md`** carries the fixes by weight (TBT 30 · LCP 25 · CLS 25),
  the LCP phase-breakdown table that names which fix applies, the measured
  contrast floors (**0.55 black on light, 0.46 white on black**), and the
  width-reservation pattern for figures that count up.
- **Findings worth carrying between projects**, all recorded: a single run is an
  anecdote (LCP swung 2.7→4.6s on an unchanged build); axe samples animated pages
  mid-reveal and reports artifacts; CLS sums distance, not frames, so speeding an
  animation up does nothing; and a CLS of 0 may just mean the trace ended early.
- **Ownership tidied so the skills cannot drift** — `seo-audit` §5 and
  [[seo-aeo]] now delegate Core Web Vitals to `optimize-load` instead of
  restating them (they were still advising a single Lighthouse run on one
  profile).
- **The ship gate now routes through it** — [[ship]] and the `ship-check` skill
  ask for all four categories ≥ 90 on all three profiles, medians of 3+, and name
  `optimize-performance` as the second pass Lighthouse cannot do.
- **No new dependency** — both scripts install into a scratch directory.
- See [[decisions-log]] ADR-0025 for why this is a second skill rather than an
  extension of the first.


## 2026-09-17 — performance becomes a measured workflow

- **New skill `optimize-performance`** + `/perf` command + [[optimize-performance]].
  Performance work now runs a loop — build, measure in real Chrome, attribute,
  fix one thing, re-measure — instead of applying a checklist. Hard rule 13 in
  `AGENTS.md` routes any "it's slow / janky / stutters" request into it; the old
  3D rule moved to 14.
- **The diagnostic it adds:** scroll the whole page twice and compare cold
  against warm. A page that stutters on the *first* pass and is smooth after is
  not slow — it is fetching and decoding lazy media inside the frames a reveal
  animation is running in. Lighthouse cannot see this (it never scrolls), and
  neither can you by hand, because you have already warmed the page.
- **References:** `references/measuring.md` carries the scroll bench (real wheel
  events over CDP, `requestAnimationFrame` deltas, long tasks, resource timing)
  and how to read it; `references/fixes.md` carries the fixes, most-likely first,
  including a `warmMedia` implementation with the four traps that make a naive
  version silently do nothing.
- **No new dependency** — the bench uses `playwright-core` installed in a scratch
  directory, not in the project.
- See [[decisions-log]] ADR-0024 for why this is a loop rather than a checklist.


## 2026-09-08

**`optimize-3d-scene` skill — resize no longer switched off on touch.** §13 of
the skill (and `patterns.md` §5 / §14) told agents to attach *no* `resize`
listener on the mobile tier, to dodge the iOS URL bar. That also removed the
only path that could react to a breakpoint drag, a rotation or DevTools
emulation being turned off, so a scene loaded as a phone kept its phone
framebuffer, frame budget, parked pointer and hidden desktop passes on a desktop
viewport and rendered skewed. The skill now listens on every tier, ignores
height-only changes on a coarse pointer, and re-reads the tier on a width
change or a pointer-media-query flip, with a `retune()` that re-applies DPR,
budget, visibility, draw range and pointer binding without compiling a program.
§2 and §11 of `SKILL.md` and the [[optimize-3d-scene]] workflow note were
updated to match; §14 gained a tier-switch round-trip check. Reasoning in
[[decisions-log]] ADR-0023. Measured on the project that surfaced it: phone
390×844 / 3 draws ↔ desktop 2160×1350 / 4 draws, program count unchanged.
