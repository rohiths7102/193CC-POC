---
tags: [meta, decision]
updated: 2026-12-01
---

# Decisions Log (ADRs)

Why this project's conventions are what they are. Each entry records a decision,
the reasoning behind it, and what it constrains when you build.

These are **inherited from the starter** — they explain the rules in `AGENTS.md`
and across the vault, and notes link to them by number. Add your project's own
decisions on top, continuing the numbering. Amending an inherited decision is
fine; write a new ADR that says so rather than editing the old one.

Template: [[templates/adr-note]].

---

## ADR-0039 — One type system and one accent for every page

**Status:** Accepted · 2026-12-01 · completes the visual half of ADR-0029/0030 · note: [[design-system]]

**Decision.** The ported pages take the home page's language rather than keep
their own: Instrument Serif for titles, Geist for text, JetBrains Mono for
labels; gold for emphasised type, red only for surfaces; one button. Done by
re-pointing the ported token names (`font-display`, `font-sans`) and the
shared components, not by rewriting each page.

**Why.** The site had two looks: an editorial home page and a funnel and
portal in a condensed sans with red type and mixed button styles. Someone
moving from the home page to *Join* changed brands mid-journey. Re-pointing
the tokens changes ~130 call sites consistently in one place and removes two
font families from every page.

**Rejected.** Converting page by page (weeks, and inconsistent meanwhile). A
new palette or typeface (the client approved this one). Serif numerals for
data (the "1" is ambiguous).

**Consequences.** `font-display` and `font-headline` are now the same face;
new code uses `font-headline`. Titles cannot be bold. Numbers people act on
use `figure`. Any new text colour for emphasis is `text-accent`.

## ADR-0038 — Analytics are first-party and cookieless; notifications mirror email

**Status:** Accepted · 2026-12-01 · note: [[activity-notifications]]

**Decision.** Website visits are counted by this site itself: a beacon posts
the path, and a visitor is a hash that changes every day and is never stored
with an address. No analytics vendor, no cookie. The admin Activity page is
built only from records the platform already holds. In-portal notifications
are written at the same points that send email.

**Why.** A third-party analytics script would need a consent banner under
PECR before it could count anyone, would add weight to every public page, and
would send visitors' data to another company. Counting without storing
anything on the device needs no consent and costs one small request. Tying
notifications to the email call sites means the two can never disagree about
what happened.

**Rejected.** Google Analytics (consent, weight, third party). A separate
events table duplicating the audit log (two sources for the same fact).

**Consequences.** No cross-day or cross-device visitor identity, by design —
"returning visitors" cannot be reported. Country is only known on Vercel. New
audit actions need a phrase in `WORDS` to read well in the feed.

## ADR-0037 — Uploads live behind one storage module; gallery photos are resized before upload, videos are links

**Status:** Accepted · 2026-12-01 · notes: [[file-storage]], [[gallery]]

**Decision.** `src/server/storage.ts` stores uploads in Vercel Blob when a
token is configured and on disk otherwise, records every file in `StoredFile`,
and is the only module that knows which. Files are served only through this
app's routes, which decide who may read them. Gallery photos are resized in
the browser to 2400 px JPEG before upload; gallery videos are YouTube or Vimeo
links, embedded on demand.

**Why.** On Vercel the local disk does not persist, so every upload was being
lost. Blob is the store the host provides with no extra account. Serving
through our own routes keeps one place for access rules (an unpublished
photo, a company document) whatever holds the bytes. Resizing in the browser
keeps uploads inside the host's ~4.5 MB request limit and stops multi-megabyte
originals being served. Hosting video means transcoding, adaptive streaming
and a large bill; the client's films are already on video platforms.

**Rejected.** S3/R2 with pre-signed uploads (another account and CORS setup,
for no benefit at this size). Public blob URLs in pages (the access rule
would live in a URL). Uploading originals and resizing on the server (hits
the request limit first).

**Consequences.** `@vercel/blob` is a dependency. A new upload kind needs an
entry in `UPLOAD_KINDS` and a case in `canReadFile`. Document uploads are
still limited by the host's request size. The Blob path must be checked on the
live host — it has only been type-checked here.

## ADR-0036 — Demo accounts are defined by their address, blocked in production, and removed from the admin

**Status:** Accepted · 2026-11-30 · runbook: [[go-live]]

**Decision.** A demo account is any account whose email ends in `.demo`. On a
production build they cannot authenticate unless `SHOW_DEMO_LOGINS=true`. The
first real administrator is created through a token-protected endpoint that
closes itself; demo data is then removed by that administrator from the admin,
in one transaction that suspends the append-only triggers for its own duration.

**Why.** The production database was seeded with accounts whose password is in
the repository, and the seed was the only way any staff account could exist.
Blocking in code protects the site from the moment of deploy, without waiting
for someone to run a clean-up. Doing the clean-up from the admin needs no
database access or terminal, is audited, and shows what it will touch first.

**Rejected.** Deleting on deploy (a destructive step nobody chose to run). A
"demo" flag column (the address already identifies them, and a flag could be
missing on rows created before it). Leaving the triggers on and soft-deleting
(demo "payments" would stay in every revenue total).

**Consequences.** No real person can ever use a `.demo` address. Staff are
invited from Admin → Settings and choose their own passwords. `BOOTSTRAP_TOKEN`
must be removed after first use.

## ADR-0035 — Card payments are Stripe Checkout; "paid" is what Stripe says

**Status:** Accepted · 2026-11-30 · full note: [[payments-stripe]]

**Decision.** Memberships are paid on Stripe's hosted Checkout page. This
server creates a session for the fee frozen on the membership and redirects.
A payment counts only when Stripe reports it: through the signed webhook, or
through a direct lookup of the session when the member returns. Both call one
function (`settleGatewayPayment`) under the membership lock.

**Why.** Hosted Checkout keeps card data off this server entirely (the
smallest PCI scope), is built for phones, and brings Apple Pay / Google Pay
and 3-D Secure with no extra work. Settling from two independent signals means
a late or misconfigured webhook cannot leave a paying member inactive, and a
member who closes the tab is still activated.

**Rejected.** Card fields on our own page (Stripe Elements): more control over
the look, but more to build and secure, for no benefit to this flow. Trusting
the success redirect: anyone can type that URL.

**Consequences.** Stripe's SDK is a dependency. Simulated card and Direct
Debit are unreachable once the key is set, so instalments are unavailable
online until a real mandate flow is built. Refunds are made in Stripe and
recorded by hand. A duplicate payment is kept in the ledger, excluded from the
wallet, and flagged for refund.

## ADR-0034 — State changes are locked transactions; sessions and limits live in Postgres

**Status:** Accepted · 2026-11-30 · full note: [[integrity]]

**Decision.**
1. Anything that moves money or a membership's state runs in `atomic()`
   (`src/server/tx.ts`): take the row lock, check state under it, write ledger
   + status + audit through the transaction, and push email / network calls to
   run after commit.
2. The database carries its own guarantees, created by migration: append-only
   triggers on the ledger and audit log, a unique key per instalment, the price
   frozen on the membership.
3. Sign-in state is a `Session` row the cookie points at; rate limits are rows
   in `RateLimit`; the scheduler's mutual exclusion is a `JobLease` row.

**Why.** The ported code checked a status, then wrote, in separate statements —
two requests could both pass the check. In-memory limiters and a stateless
7-day cookie do nothing across serverless instances and cannot be revoked.
Everything is kept in Postgres rather than adding Redis: the volumes are small,
it is one fewer service to run and secure, and it is transactional with the
data it protects.

**Rejected.** A `PAYMENT_PROCESSING` status as the claim (a crashed request
strands the row; a row lock releases itself). A partial unique index for "one
live unlock per benefit" (Prisma's diff would try to drop it on the next
migration; the user lock gives the same guarantee). Advisory locks for the
scheduler (they pin a pooled connection for the whole run).

**Consequences.** New state-changing code follows the pattern in [[integrity]]
and adds a case to `scripts/integrity-check.ts`. A real payment gateway's
webhook handler keeps the shape of `mockCardPayment`. One extra indexed read
per authenticated request (the session row, which also returns the user).
Deploying this signs every user out once.

## ADR-0033 — A membership id is an address, not a credential

**Status:** Accepted · 2026-11-30

**Decision.** Nothing in the enrolment flow is authorised by knowing an id or an
email address. Three rules:

1. **Sessions.** The public join action issues a session only for an account it
   created in that request. An email that already has an account must already be
   signed in as it. A non-member account is never reused by `startEnrolment`.
2. **Enrolment steps.** Every page and action under `/verify-email`, `/sign`,
   `/pay`, `/status` goes through `src/server/enrolment-access.ts`: the applicant,
   the staff member recorded as `salesRepId` (phone enrolments), or an admin.
   Pages use `requireEnrolmentAccess` (signed-out → `/login?next=`, no claim →
   404); actions use `enrolmentAccess` and return the same "not found" error.
3. **Files.** An upload's key prefix is its kind (`UPLOAD_KINDS` in
   `src/server/storage.ts`); `src/server/file-access.ts` authorises a read by the
   record that points at the key. A key no record points at is readable by nobody.

**Why.** The ported platform treated the membership id in the URL as proof of
identity and reused accounts by email, which let a stranger take over any
account (including admin), sign another person's contract, and read any upload
once signed in.

**Consequences.** The join form now tells a visitor that an email is already
registered (an account-existence signal — accepted, because the alternative
strands returning members; revisit with emailed sign-in links). An applicant
whose 7-day session has expired signs in to continue. Adding a new upload
kind means adding it to `UPLOAD_KINDS` **and** a case in `canReadFile` — the
`switch` is exhaustive, so the type-checker enforces it. New enrolment-step
routes must call the access helper and be added to `RETURN_RE`.

## ADR-0032 — "Ask 193 CC": retrieval-augmented assistant

**Status:** Accepted

**Decision.** A public chatbot that answers only from 193 CC's own pages and live
database facts. Generation: Groq (OpenAI-compatible API, model chosen in admin).
Retrieval: hybrid — BM25 always, plus Gemini embeddings (gemini-embedding-001, 768d)
when a Gemini key is set, merged by reciprocal-rank fusion. Vectors live in Postgres
(`KnowledgeChunk.embedding Float[]`) and are scored in memory.

**Why.** Groq has no embeddings endpoint, so semantic vectors need a second provider;
BM25 keeps the bot useful with a Groq key alone. The corpus is hundreds of chunks, so
in-memory cosine is milliseconds — no pgvector extension (which could fail a
production `migrate deploy`) and no separate vector service to pay for.

**Consequences.** API keys are entered on Admin → AI assistant, verified, stored
AES-256-GCM-encrypted (key derived from SESSION_SECRET) and never returned to the
browser; host env vars override. Re-index after content changes. Conversations and
feedback are logged (IP hashed). `GROQ_BASE_URL` exists for proxies/test doubles.

## ADR-0031 — The Lords palette

**Status:** Accepted · supersedes ADR-0030's paper / night / oxblood palette

**Decision.** The whole site is dark: maroon and warm black surfaces, gold-leaf
accent, ivory type — sampled from 193 CC's own House of Lords footage (chamber
red benches and carpet, gilded flock wallpaper, dark panelling). Only the tier-1
primitives in `globals.css` changed; the semantic roles (`paper`, `night`,
`copy`, `accent` …) kept their names, so every page built on them followed.
New roles: `chamber`, `chamber-deep`, `gilt`; new utility `text-gilt`.

**Why.** The client asked for a dark maroon/black site mapped to the event.
Taking the colours from the venue makes the photography sit in the page rather
than on it; gold carries contrast that red on maroon cannot.

**Consequences.** Red is never used for text on maroon (fails contrast) — it is
a surface and a light (`ChamberLight`). Cold licensed stock is regraded warm
(`leadenhall-building-warm.jpg`).

## ADR-0030 — The editorial redesign

**Status:** Accepted · first page shipped: `/` (`src/views/home.tsx`)

**Decision.** The site is redesigned as an editorial magazine: Instrument Serif
(one weight — drama from size and italic) for headlines, Geist for reading,
JetBrains Mono for chapter marks and captions; a paper / night palette with an
oxblood accent. Pages read as an issue: cover, numbered chapters (№ 01…),
figures labelled "Fig. n", captions on every photograph, a colophon.

**Content rules.** Every number on a public page is either already published by
193 CC or read live from the database — demo/past data is never shown as fact.
Photography is 193 CC's own material or licensed images of *places*; no stock
person stands in for a member (`public/images/CREDITS.md`).

**Tokens.** Three-tier per ADR-0015, named so they do not collide with the ported
`ink/ivory/gold` scales (`paper`, `copy`, `night`, `accent`…). The ported
scales retire page by page as each page is converted.

**Motion.** `src/components/magazine/motion.tsx` (framer-motion, ADR-0028).
Any reveal whose element starts clipped (overflow mask or clip-path) must be
observed from an unclipped wrapper — see [[pitfalls]].

---

## ADR-0029 — Port the platform at parity first, conform it second

**Status:** Accepted

**Decision.** The 193 Countries Consortium platform was ported into this starter
*behaving exactly as it did* before any of it was rewritten to the starter's
conventions. The ported pages keep their fixed 16px root and their own Lenis
(`PremiumShell`); the starter's adaptive grid (viewport-scaled root font) and
`ScrollLayout` are not applied to them yet.

**Why.** "Works end to end" has to be provable, and it can only be proven against
a known-good baseline. Changing framework version, Tailwind major *and* layout
system in one step would make any regression impossible to attribute. The
starter's grid scales every `rem` with the viewport, which would visibly shift
pages tuned for a fixed root.

**Consequence — known `verify.sh` FAILs until the redesign lands:**
1. CSS keyframes (decorative loops + two no-JS failsafes that must stay CSS)
2. hardcoded colours in class names
3. routes that do not delegate to `views/`
4. `process.env` read outside `src/env.ts`

The redesign rebuilds styling to tokens and the starter's grid, which retires
1–2; 3–4 are mechanical and are cleared independently.

---

## ADR-0028 — framer-motion is allowed alongside the springs

**Status:** Accepted · amends ADR-0002

**Decision.** `framer-motion` is an approved animation library in this project, next
to `@react-spring/web`. Use it for route in/out transitions (`AnimatePresence`) and
for the motion code ported from the 193 Countries Consortium platform, which is
written in framer-motion. The spring components in `src/components/animation/springs/`
remain the default for new scroll reveals and stay `#do-not-modify`. GSAP and every
other animation library stay banned. The CSS-keyframes ban from ADR-0002 is unchanged.

**Why.** Chosen by the project owner: the site being migrated in already runs on
framer-motion (preloader, intro gate, reveals, magnetic CTAs, route crossfade), and
page in/out transitions are first-class in framer-motion via `AnimatePresence`.
Rewriting ~1,000 lines of working motion into springs would add risk for no visible gain.

**When building.** One owner per animated node — never drive the same element from
both libraries. Honour reduced motion in both. `verify.sh` no longer flags
`framer-motion` / `motion/react` imports.

---

## ADR-0027 — The CMS admin is a flow with kits: derived fields, merged reads, SEO per page, the site's look, a guide

**Status:** Accepted · 2026-10-07 · extends ADR-0020 (Payload + Supabase)

**Context.** ADR-0020 chose Payload but left the admin to be designed per
project. On a production site built from this starter, the owner's admin grew
over ~twenty requests: "every text on the site, grouped sensibly" → "SEO per
page, with images and links like the site has" → "it hurts the eyes, make it in
the site's style" → "light analytics: who came, how long, from where" → "photos
too" → "let me change how many cards, but not break it" → "bold and links in
the privacy policy" → "documentation inside the admin, with screenshots". Each
landed; together they made an admin the owner called great. Each also cost a
round-trip that the next site doesn't need to pay.

**Decision.** The admin is built by one flow ([[cms-admin]], `/cms`) from
copy-ready kits (`.claude/skills/payload-cms/templates/`, scaffolded by
`scaffold.sh`) under three skills — `payload-cms` (core, content model, SEO,
migrations, proof), `payload-admin` (skin + guide), `payload-analytics`. Its
architecture:
- **Fields are derived from the content objects** in `src/data/mocks/`; wiring
  keys are skipped; card lists have fixed rows unless opened with a floor the
  layout can carry.
- **Reads merge the admin's strings over the code's object and return its type**
  — a deliberate exception to "use the generated type in the view": views and
  components don't change, and blank / never-saved / unreachable falls back to
  the code's copy.
- **Globals, not blocks**, for choreographed marketing pages.
- **One SEO global, a tab per page**, with parity to everything `<head>`,
  JSON-LD and the sitemap emit, a link preview, and the share card seeded into
  Media. The starter's `generateMetadata` gains `absoluteTitle`, `ogImageSize`,
  `noIndex`, `locale`; `getSiteStructuredData` takes overrides — both default to
  `siteConfig`, so non-CMS projects are unaffected.
- **Routes stay static**; saves revalidate. Pages still import only views.
- **The admin wears the site's tokens** (one Tier 1 block in `custom.css`), calm,
  light, no added motion; sidebar in reading order; an editor's guide in the
  admin with the site's screens (`yarn qa:shots`).
- **Analytics are optional, consent-gated, cookieless and self-hosted.**
- **Legal text is rich text** from the start.

**Why.** Every item was a real request or defect; writing them as defaults turns
twenty iterations into one pass, and the merge model is what keeps a CMS from
ever taking the site down.

**Consequences.** `verify.sh` skips `src/payload-types.ts` and the `(payload)`
routes. The kits were scaffolded into a copy of the starter and typechecked,
linted, verified (0 FAIL) and built with Payload 3.89. Payload's admin class
names are not a public API — the skin is re-checked on every Payload upgrade
([[cms-admin]]). The kits drift from Payload over time: re-verify them when the
pinned version moves.

---

## ADR-0026 — The starter inherits lessons from many production sites

**Status:** Accepted · 2026-10-06 · amends ADR-0025 (the bars) and the frame
budgets in [[optimize-3d-scene]] §5 (ADR-0016's registration)

**Context.** More than fifty animation-heavy marketing sites were built from this
starter and then measured, optimised and reviewed one by one: Lighthouse on the
real host, a real-Chrome scroll test on PC and mobile, and finally a person on an
iPhone. Three things came out of it. (1) A **catalogue of fixes with measured
evidence** — and of measurements that lied. (2) A list of **defects the starter
itself seeded into every site**: a client-only consent banner that was the mobile
LCP element on all of them, an empty `loading.tsx` hiding the page from non-JS
crawlers, a localhost canonical, looping springs that froze the page for
reduced-motion visitors, a missing privacy route, 900 × 600 share images.
(3) A **class of phone defects no instrument saw** — Safari's toolbar resizing
scenes, 30 fps caps drawing 20–26 fps, motion 2–4× too fast at 120 Hz, lost WebGL
contexts, menus under the toolbar or unreadable in dark mode — found on 26 sites by
a person's phone after every number said "done". None of it was in the starter:
the next project would have relearned all of it.

**Decision.** The starter carries that knowledge in four places:

- **What** — `obsidian/knowledge/`: [[fix-catalog]] (symptom · cause · fix ·
  evidence · *rule*/*observed*), [[pitfalls]], and [[knowledge/README]] with the
  evidence rules. Generic: techniques and numbers, no client names.
- **How** — `obsidian/workflows/`: [[testing-pipeline]] (the order and the bars)
  and [[mobile-device-qa]]; the optimisation workflows updated to the evolved
  practice. The skills (`optimize-*`, the new `mobile-device-qa`) carry the
  procedures, and `tools/qa/` the instruments — standalone, `--url`-driven, their
  dependencies in a cache directory outside the project so the starter gains
  none.
- **Where in code** — the seeded defects fixed in `src/` and the reusable helpers
  shipped as starter modules (robot form, origin, stable viewport, per-frame dt,
  context recovery, device tilt); see the frontend notes. The fix-catalog's last
  section lists them as defaults not to undo.
- **The bars** — Performance **≥ 90 on PC and mobile** (people runs, real host);
  Accessibility, Best Practices, SEO **100** on both, people runs **and** the robot
  form; the scroll test **ideal** on both (no frame > 50 ms, ≤ 1 % dropped, p99 ≤
  33 ms, cold and warm); and a check on a real phone. PC and mobile are the
  record; tablet is for digging.

**Why.**

- **Evidence over advice.** Every entry carries a before → after and a site count.
  A rule is something that reproduced on three sites; a one-site observation is
  marked as such and has, more than once, failed to transfer (counter-cases are
  recorded). This is the same discipline as ADR-0024/0025, kept as the way new
  entries get in.
- **Fixing upstream stops the next fifty.** A defect that sat in every site cost a
  pass per site; fixed in the starter it costs nothing.
- **The phone is the judge.** The most expensive lesson was that a page can pass
  Lighthouse ≥ 90, A11y 100 and an ideal scroll test and still look broken on an
  iPhone. Hence a dedicated skill and workflow, probes for the known classes
  (toolbar, fps, context loss, WebKit), and a device walk as the last gate — with
  "not checked on a device" stated in any report that skipped it.
- **Phone frame caps are removed.** ADR-0016's scene workflow budgeted 30 fps on
  phones. On seven sites the cap drew 20–26 fps and read as broken; lifting it
  gave 55–120 fps with the phone scroll test the same or better. Pay for
  smoothness with a cheaper frame. (A desktop 60 fps *draw* cap for GPU-bound
  scenes is a separate measured rule.)

**Consequences.**

- Read [[fix-catalog]] and [[pitfalls]] before optimising; add to them by the
  evidence rules; promote a rule into its skill and workflow in the same change.
- The ship gate ([[ship]]) uses the new bars and ends on a real device.
- A change that reverts a listed starter default re-measures first.
- Projects cut from this starter keep their own entries; an entry that recurs in
  three projects is worth proposing upstream.

**Related.** [[knowledge/README]] · [[testing-pipeline]] · [[mobile-device-qa]] ·
[[changelog]]

---

## ADR-0025 — Load and runtime performance are separate skills

**Status:** Accepted · 2026-09-18

**Decision.** `optimize-load` owns what Lighthouse measures — the four category
scores across laptop, tablet and mobile, medians of 3+ runs.
`optimize-performance` owns what happens after the load — scroll jank and
micro-freezes. Hard rule 13 routes by which one is slow. Green is **≥ 90**, and
no score is reported without a re-measurement under the same config.

**Why two skills rather than one.** They look at different halves of the same
visit and neither can see the other's half. **Lighthouse never scrolls**: it
measures navigation to settled and stops, so an animation-heavy page can score
well and still stutter the moment anyone touches it. Conversely the scroll bench
says nothing about LCP, contrast or crawlability. Merging them would produce a
skill that runs the wrong tool half the time.

Making load a skill of its own also buys somewhere to keep the findings that cost
the most to learn, because none of them are discoverable from the report itself:

- **A single run is an anecdote.** On one unchanged build, LCP swung 2.7s → 4.6s
  and CLS flipped 0 → 0.18 between consecutive runs. Medians are mandatory; the
  first pass of this work was partly spent chasing noise.
- **Lighthouse frequently does not name the element that shifted** — its
  `layout-shifts` audit returns scores with no node. A `PerformanceObserver` on
  `layout-shift` does, with before/after rects.
- **A CLS of 0 can mean the trace ended before the shift.** A score that gets
  worse when the page gets faster is usually this, not a regression.
- **axe samples animated pages mid-reveal**, reporting text at `opacity: 0.4` as
  a contrast failure. Fix resting values; the flake is not a defect.
- **CLS sums distance travelled, not frames**, so speeding an animation up does
  not reduce it.

**When building.** Three constraints follow.

- **Audit the build, medians, one change at a time** — and **test the hypothesis
  before acting on it**. An opening loader is the obvious suspect for a bad LCP;
  measured with it removed, TBT moved ~20ms and two profiles scored *worse*.
- **A `--content-*` token must clear 4.5:1 at rest** (see [[design-system]]).
  Add a new Tier-1 alpha and repoint the semantic role — never raise a raw value
  that a border token shares, since borders are held to 3:1.
- **When a score is capped by the design, report it with the number and let the
  user decide.** Per-word text animation costs TBT no markup change touches; a
  geometry-animated reveal always costs CLS. Neither is a bug, and neither is
  the agent's call to rewrite. Details: [[optimize-load]].

---

## ADR-0024 — Performance is a measured loop, not a checklist

**Status:** Accepted · 2026-09-17

**Decision.** Performance work runs through the `optimize-performance` skill and
its loop — build, measure in real Chrome, attribute, fix one thing, re-measure —
and no performance claim is made without a before/after taken under the same
config. Hard rule 13. The first diagnostic is always **scroll the whole page
twice and compare the two passes.**

**Why.** This starter exists for animation-heavy marketing sites, and its
characteristic failure is invisible to the tool everyone reaches for. Lighthouse
measures a cold *load* and never scrolls; everything the starter is built for —
springs on scroll, text engines, Lenis, full-bleed imagery — happens after load.
The failure mode is a page that stutters on the **first** scroll and is smooth on
every one after, because lazy media is fetched and decoded in the exact frames a
reveal animation is running in. Nobody catches it by hand either: by the time you
scroll your own site, you have warmed it. Only a cold-versus-warm comparison
shows it, so that comparison is the workflow rather than an optional extra.

Measuring also settles arguments that guessing gets wrong. In the case this
workflow was written from, frames were dropping to 387ms while the longest
main-thread task was 21ms — the main thread was idle and the stall was image
decode in the GPU process. Every hour spent optimising JavaScript there would
have been wasted.

**When building.** Three constraints follow.

- **Measure the build, never `next dev`**, repeat 3–5 runs, and throttle the CPU
  4× so a phone's problems are visible on a laptop.
- **Tracing perturbs what it measures.** Headline numbers come from untraced
  runs; a trace only explains *why*. The `cc` / `viz` trace categories are
  banned — their overhead swamps the jank and the problem appears to vanish.
- **Never warm a page by pre-scrolling it.** It consumes every `mode="once"`
  reveal and `<Inview>` trigger before anyone sees them. Warm the media instead.

The bench depends on `playwright-core` installed in a scratch directory, kept
deliberately **out** of the project's dependencies. Details: [[optimize-performance]].

---

## ADR-0023 — 3D scenes resize on every tier; the iOS URL bar is filtered, not the listener

**Status:** Accepted · 2026-09-08 · amends the `optimize-3d-scene` skill (ADR-0016)

**Decision.** A WebGL scene keeps its rAF-coalesced `resize` /
`orientationchange` listener on **every** device tier, plus a listener on the
`(hover: none) and (pointer: coarse)` media query. On a coarse pointer it
ignores a change that moves `innerHeight` only. Any width change or media-query
flip re-reads the device tier; if the tier changed, `retune(tier)` re-applies
DPR (renderer and composer), frame budget, per-tier visibility, draw ranges,
pointer binding and freeze state before the surface is resized.

**Why.** The skill's earlier rule — no resize listener at all on touch — was
written to stop the iOS URL bar from rebuilding the framebuffer mid-scroll,
which reads as a whole-scene flash. It over-corrected. The listener was also the
only path that could notice a viewport that genuinely changed: a window dragged
across a breakpoint, a rotation, or DevTools device emulation switched off. A
scene loaded as a phone then held its 390-wide buffer, 30 fps budget, parked
pointer and hidden desktop-only passes on a 2160-wide viewport and drew skewed
until reload. The URL bar only ever changes `innerHeight`, so filtering
height-only events on a coarse pointer keeps the flicker fix and loses nothing.

**Constraints on retune.** It may touch uniforms, sizes, visibility, draw
ranges and listeners only — never a define, light count or
`material.transparent`, so no shader program compiles after the loader (skill
§3.2). Particle counts vary through `geometry.setDrawRange` on a buffer sized
for the largest tier, never through a rebuild.

**When building.** Follow `patterns.md` §1, §5 and §14 in the skill; do not
port the listener-less resize block from `mycelia/src/lib/scene/canvas3d.ts`.
Verify with the tier-switch round-trip in skill §14: emulation on → off → on
must move the buffer and draw count both ways with a stable program count.
See [[optimize-3d-scene]].

---

## ADR-0022 — Track latest within majors; hold TypeScript 7 and ESLint 10

**Status:** Accepted · 2026-08-18

**Decision.** Dependencies track the newest release **within their current
major**. Three majors are deliberately held back.

**Why.** Stale pins hand every new project a migration debt on day one; a broken
toolchain is worse. Each hold was tested, not assumed:

- **TypeScript 5, not 7** — `eslint-config-next` depends on `typescript-eslint@8`,
  whose peer range is `typescript >=4.8.4 <6.1.0`. TS 7 breaks `yarn lint`.
- **ESLint 9, not 10** — ESLint 10 removed `context.getFilename()`;
  `eslint-plugin-react` still calls it, so linting dies on startup.
- **`@types/node` tracks the Node major in use**, not the newest published.

**When building.** The blockers live in someone else's dependency graph, so they
lift without work here — **re-test periodically** rather than treating them as
permanent. [[tech-stack]] carries the table and the reasons. Node ≥ 20.19 is a
hard floor (`engines` + `.nvmrc`): the ESLint toolchain fails to install below it.

---

## ADR-0021 — SEO is a practice with a workflow, not just a metadata helper

**Status:** Accepted · 2026-08-18

**Decision.** SEO and AEO get skills, an audit agent and a documented order of
work ([[seo-aeo]]), not just the metadata utilities.

**Why.** The mechanism existed; the practice did not. Nothing checked whether a
new route reached `sitemap.ts`, whether titles were unique, or whether the site
was legible to answer engines — the fastest-moving part of search and the one
most likely to be skipped.

**When building.** Audit in order: indexability → metadata → content structure →
structured data → performance → AEO. A perfectly optimised page that cannot be
crawled is worth nothing. **AI-crawler policy is the user's decision** — "be
cited by AI" and "don't train on my content" need different bots allowed. Never
cloak, and never emit schema describing content that is not on the page.

---

## ADR-0020 — Payload + Supabase are the CMS and database, added per project

**Status:** Accepted · 2026-08-18

**Decision.** Payload (Postgres adapter) on Supabase are the documented defaults.
**Neither ships in the starter** — the `payload-cms` / `supabase-db` skills
install them when a project needs them.

**Why.** Payload runs *inside* the Next app — admin as a route group, content via
an in-process Local API, types generated from the schema — which matches how this
starter already works (Server Components reading data, passing props down) and
keeps deployment one Vercel project. Supabase covers database, media bucket and
optional auth in one service. Most projects from this starter are marketing sites
that never need either, so an unused install would be a large dependency surface
and a migration story maintained for nothing.

**When building.** [[cms-payload]] and [[database-supabase]] carry the
conventions. Two constraints break installs if ignored: `@payloadcms/next` pins a
minimum Next version (verify before installing), and Supabase's connection
strings are not interchangeable — runtime on the transaction pooler (6543, no
prepared statements), migrations on the direct connection (5432).

---

## ADR-0019 — Hard rules get a mechanical check, not just prose

**Status:** Accepted · 2026-08-18

**Decision.** `.claude/scripts/verify.sh` checks every hard rule that is
objectively decidable from source and exits non-zero on any FAIL. Judgement calls
stay with the `qa-verify` skill.

**Why.** Rules that are never checked decay into suggestions, and silently — a
stray `@keyframes` or hardcoded hex surfaces at review, if at all. `yarn lint`
knows nothing about springs, token tiers or route delegation.

**When building.** Run it after any code change ([[qa-verification]]). It greps
rather than parsing TypeScript, so it is biased toward false positives: a
dismissed warning costs seconds, an unchecked rule costs a review cycle. WARNs
never fail a build, so justify them rather than ignoring them.

---

## ADR-0018 — Split the docs into knowledge (vault) and execution (`.claude/`)

**Status:** Accepted · 2026-08-18

**Decision.** The vault stays the single source of truth for *why* and *what*;
`.claude/` holds *how it runs* — path-scoped rules, skills, agents, commands and
the verify script ([[agent-harness]]). Every skill, agent and command is
registered in the vault.

**Why.** Documentation that cannot be executed gets skipped; execution files
without recorded reasoning drift and duplicate. Keeping each mechanism to one job
avoids both.

**When building.** `.claude/` files stay short and point into the vault rather
than restating it — restated rules drift out of sync. **Path-scoped rules fire
when Claude *reads* a matching file, not when it writes one, and are not
re-injected after `/compact`.** They reinforce; they never guarantee. Anything
that must hold unconditionally belongs in `verify.sh` or a hook.

---

## ADR-0017 — A skill states its preconditions and its own internal conflicts

**Status:** Accepted · 2026-07-24

**Decision.** Every skill must state the environment its measurements assume, and
name explicitly where one of its steps undermines another.

**Why.** `optimize-3d-scene` was run on a real scene and the fix *order* held up
— what cost hours was everything left implicit: a first step that could not be
executed on the stack in front of it, measurements silently invalidated by the
dev server, and two individually correct steps that contradicted each other.

**When building.** When writing or editing a skill: a step names its
preconditions, and a step names where it fights another step. Numbers taken in
the wrong environment are worse than no numbers, because they read as evidence.

---

## ADR-0016 — Skills are registered in the vault, not just dropped in `.claude/`

**Status:** Accepted · 2026-07-24

**Decision.** A skill is only "installed" once it lives in `.claude/skills/<name>/`,
has a vault note under `workflows/`, is linked from [[README]] and
[[ai-agent-guide]], and — if invocation should be non-optional — has a routing
rule in `AGENTS.md`.

**Why.** A skill folder is discoverable to Claude Code at runtime but invisible in
the vault, leaving the invocation decision to model judgement. Where the skill
exists *because the order of operations matters*, that is exactly the wrong thing
to leave to chance.

**When building.** Registration is also when a skill gets checked against reality
— stale paths and references to files that do not exist surface here.

---

## ADR-0015 — Strict three-tier design-token naming convention

**Status:** Accepted · 2026-07-17 · amends ADR-0004

**Decision.** Tokens follow three tiers with an explicit grammar: primitive
`--raw-<category>-<name>[-<shade>]` → semantic `--<role>[-<variant>][-<state>]` →
`@theme inline` binding. Only Tier 1 holds literals; Tier 2 names purpose, never
appearance, and is the themeable layer. No tier may be skipped.

**Why.** ADR-0004 made tokens the styling currency but never said what a token
should be *called*, so every project would invent its own — defeating the point of
a shared starter. The names are predictable across projects by design.

**When building.** Full rules in [[design-system]]. Two Tailwind v4 facts,
verified by compiling a probe stylesheet, that guides commonly get wrong:

1. Naming primitives `--color-*` would **generate a utility for every raw value**
   and let markup bypass the semantic tier — hence the `--raw-*` prefix, kept out
   of `@theme`.
2. **There is no `--duration-*` namespace.** `duration-fast` compiles to nothing.
   Durations stay Tier 2 and are used as `duration-[var(--duration-fast)]`.
   (`--ease-*` *is* real.)

`@theme inline` is load-bearing: `inline` inlines the `var()` into each utility so
Tier 2 overrides cascade. Binding a literal there freezes the value and silently
breaks theming.

---

## ADR-0014 — Narrow CSS-transition exception for trivial state changes

**Status:** Accepted · 2026-07-17 · amends ADR-0002

**Decision.** All real motion stays spring-based, with one exception: CSS
`transition-*` for simple discrete state changes — `hover:` / `focus-visible:` /
`active:` colour, opacity, border, underline, and small decorative nudges.

**Why.** The outright ban cost most where it helped least: a nav link fading its
colour on hover needed a client component and a spring config to animate one
property nobody will interrupt. The rule pushed toward boilerplate or quiet
rule-breaking.

**When building.** Three conditions, all required, or it is a spring:
token-backed timing (`duration-[var(--duration-fast)] ease-entrance`),
`transition-*` only (`@keyframes` stay banned outright), and utilities only —
never a CSS file. Everything scroll-driven, revealing, staggered, orchestrated,
layout-affecting or interruptible remains a spring; text stays [[text-engine]].
The list is enumerated rather than a judgement call ("simple animations") so it
cannot erode into general CSS animation. Past the list, use `<Hover>`.

---

## ADR-0013 — `<Inview>` self-observe fix; spring components honour resize

**Status:** Accepted · 2026-06-07

**Decision.** Second authorised edit to the protected engine: `<Inview>` now
calls its callback ref so it observes itself when no `trigger` is passed, and
`<Inview>` / `<Spring>` / `<Hover>` pass the React-tracked `width` into
`isMobileDisabled(value, width)`.

**Why.** `<Inview>` only animated when given an external `trigger` — the common
case silently did nothing, because a callback ref was being assigned as
`.current` instead of called. Separately the `width` dependency was tracked but
never used, so resize re-evaluation of mobile gating did nothing.

**When building.** The springs folder stays `#do-not-modify` by default — these
were explicitly signed-off bug fixes, not an opening.

---

## ADR-0012 — Styling lives in utilities and components, not `globals.css`

**Status:** Accepted · 2026-05-22 · amends ADR-0004

**Decision.** A strict placement order, first match wins:

| Situation | Goes where |
|-----------|-----------|
| One-off styling | Tailwind utilities in `className` |
| Repeated pattern with markup/structure/props | a **React component** in `components/ui/` |
| Repeated pure-utility combo, no structure | a Tailwind v4 `@utility` |
| Pseudo-elements, 3rd-party overrides, complex selectors | `@layer components` |
| A new colour/spacing/radius value | a token (per ADR-0015) |

**Why.** With tokens in `globals.css` and guidance to extract repeated patterns
into `@layer components`, the path of least resistance made that file a dumping
ground — hundreds of component-specific classes never deleted when their
component was. Splitting the file would only spread the same bloat; the fix is a
placement rule.

**When building.** The default answer to "this looks repeated" is a **React
component**, not a CSS class — an eyebrow label with a `::before` dot is an
`<Eyebrow>`, not a `.label-eyebrow`. `globals.css` holds imports, tokens, base
resets and the narrow `@layer components` exceptions; if it grows past that,
something was misplaced. **CSS Modules were considered and rejected** — a second
styling mechanism is not worth the mental model when motion is spring-based (no
keyframes to co-locate) and utilities plus components cover everything else.

---

## ADR-0011 — API layer: `app/api` route handlers, secrets server-side

**Status:** Accepted · 2026-05-22

**Decision.** External calls go through Next.js Route Handlers at
`src/app/api/<resource>/route.ts`. The handler owns the work — business logic,
upstream calls, filtering, secret env vars. No mandatory passthrough service
layer; extract shared code only when genuinely reused.

**Why.** `route.ts` is never bundled to the browser, so it is the natural place
for secrets, and a single convention keeps every endpoint the same shape.

**When building.** Every endpoint validates input with `zod` and returns the
`{ data }` / `{ error }` envelope via the shared `handle()` wrapper. Secret env
vars are unprefixed and read through `getServerEnv()`; `NEXT_PUBLIC_` is only for
browser-safe values. Client Components fetch same-origin via `apiFetch`;
render-time data is read in Server Components. Full note: [[api-architecture]].
Server Actions were considered for mutations and deferred — revisit with a new
ADR if forms need progressive enhancement.

---

## ADR-0010 — SEO & performance hardening

**Status:** Accepted · 2026-05-21

**Decision.** `src/lib/site.ts` (`siteConfig`) is the single source of truth for
SEO. `metadataBase` is always set; `themeColor` lives on the `viewport` export.
Added `robots.ts`, `sitemap.ts`, JSON-LD, `loading.tsx` / `error.tsx` /
`not-found.tsx`, and `<ReducedMotion>`.

**Why.** Relative OG/canonical URLs never resolved to absolute, so social
previews broke in production; an animation-heavy starter ignored
`prefers-reduced-motion`; and the home view was a top-level `"use client"`,
breaking the server-first rule it should model.

**When building.** Set `NEXT_PUBLIC_SITE_URL` in every deployed environment or
canonical and OG URLs resolve to localhost. `<ReducedMotion>` toggles
react-spring's global `skipAnimation` from one app-root mount, covering every
spring and the text engine at once. **`isBot()` is discouraged** — it opts the
route out of static rendering and edges toward cloaking; reduced motion is the
preferred lever, since springs only animate opacity/transform and content is in
the DOM for crawlers regardless ([[seo-metadata]]).

---

## ADR-0009 — Shared animation ticker; authorised engine performance refactor

**Status:** Accepted · 2026-05-21 · amends ADR-0002

**Decision.** One-time authorised refactor of the protected engine, plus a shared
loop primitive: `src/lib/animation/ticker.ts` — a single app-wide,
reference-counted rAF loop that starts on the first subscriber and stops on the
last. It is **not** `#do-not-modify`; it is the supported extension point.

**Why.** Cost scaled with the number of animated components: a private rAF loop
per `useLoop` instance that never stopped, a debounced `resize` listener per
spring component, and an `IntersectionObserver` re-created on every render.

**When building.** A page with N animated components now runs **one** rAF loop
and **one** resize listener. Subscribe new per-frame work to the ticker rather
than starting a loop. Hard rule #2 was amended here: the engine stays protected
by default and changes need explicit sign-off — this ADR is not a precedent for
editing it.

---

## ADR-0008 — Adaptive scaling grid via root font-size

**Status:** Accepted · 2026-05-21

**Decision.** Keep a rem-based design proportional across viewports by scaling
`html { font-size }`: `vw`-based media queries in `globals.css` for scaling down,
and a `<AdaptiveGrid>` client component for scaling up beyond the largest
breakpoint.

**Why.** The behaviour arrived as a `styled-components` implementation, which is
not a project dependency and conflicts with the CSS-only config rule. Only the
behaviour was kept; the implementation was rebuilt on the project stack.

**When building.** Breakpoints live in `grid.config.ts` **and** are mirrored in
the `globals.css` media queries — duplicated by design, since ADR-0004 forbids
generating CSS config from JS. **Keep the two in sync**; the formula is written
in both files. Design px map cleanly to rem at the design base width.

---

## ADR-0007 — Automate the vault workflow with Claude Code hooks

**Status:** Accepted · 2026-05-21

**Decision.** Encode the "read the vault first, update the docs after" workflow as
hooks in `.claude/settings.json`: `SessionStart` injects a pointer to the vault,
`UserPromptSubmit` reminds the agent to consult the relevant guide,
and `Stop` blocks **once per turn** to confirm docs were updated.

**Why.** Documentation drifts the moment it depends on someone remembering.

**When building.** The `Stop` hook uses a `${TMPDIR}` marker keyed by session id
so it blocks at most once per turn — no infinite loop. Hooks are reviewable and
disableable via `/hooks`, and take effect at the next session start.

---

## ADR-0006 — The vault is the single source of truth

**Status:** Accepted · 2026-05-21 · amends ADR-0001

**Decision.** The vault is the **only** documentation source. The repo root keeps
thin shims: `AGENTS.md` carries the breaking-change warning and hard rules and
points into the vault; `CLAUDE.md` and `.cursorrules` `@`-import it.

**Why.** Dense spec files at the root duplicated the vault's content as terse
specs, and the two would drift.

**When building.** Put documentation in the vault and link to it. Keep the root
shims consistent with it — they are the first thing every agent reads.

---

## ADR-0005 — Use standard `next/link` for navigation

**Status:** Accepted · 2026-05-21

**Decision.** Standard Next.js navigation — `<Link>` from `next/link`,
`useRouter` from `next/navigation`. The custom `<AnimLink>` / `useAnimRouter()`
convention referenced in early drafts is dropped; it was never built.

**Why.** Two conflicting conventions existed in the docs and only one had code.

**When building.** No animated route-transition layer exists. If one is needed,
revisit with a new ADR rather than reviving the old names. See [[routing]].

---

## ADR-0004 — Tailwind v4 with CSS-based config

**Status:** Accepted (starter baseline) · amended by ADR-0012 and ADR-0015

**Decision.** All theme configuration lives in `globals.css` under `:root` and
`@theme inline`. There is no `tailwind.config.js`. Raw values in class names are
banned.

**Why.** Tailwind v4 removes the JS config file in favour of CSS-native config.

**When building.** Design tokens are the only styling currency: a value that does
not exist as a token gets added to `globals.css` first — following the three-tier
grammar (ADR-0015) — and component-specific *classes* do not go there at all
(ADR-0012). See [[design-system]].

---

## ADR-0003 — Routes delegate to Views

**Status:** Accepted (starter baseline)

**Decision.** `app/**/page.tsx` only imports and renders a component from
`src/views/`. All layout and UI logic lives in the view.

**Why.** Mixing routing concerns with page UI makes `app/` files heavy and hard
to test.

**When building.** Every route is a ~3-line file; views are the real page
components. `verify.sh` FAILs on a route importing anything else. See [[routing]].

---

## ADR-0002 — All motion is spring-based (`@react-spring/web`)

**Status:** Accepted (starter baseline) · amended by ADR-0014, ADR-0009 and ADR-0028

**Decision.** Every animation uses `@react-spring/web` through the component
layer in `src/components/animation/springs/`. CSS keyframes and `framer-motion`
are **banned**. Text animation goes through `spring-text-engine`.

**Why.** Marketing sites need rich, interruptible, physically natural motion. CSS
transitions and keyframes are rigid; competing libraries add weight.

**When building.** The springs folder and `src/hooks/animation/` are
`#do-not-modify` — consume them, wrap them, never edit them without sign-off.
ADR-0014 narrows the CSS ban to allow `transition-*` for trivial hover/focus
state only. See [[animation-system]] and [[text-engine]].

---

## ADR-0001 — Adopt an Obsidian vault as the project brain

**Status:** Accepted (starter baseline) · amended by ADR-0006

**Decision.** `obsidian/` is a linked, navigable vault documenting how the
project is built and why.

**Why.** Project knowledge scattered across root markdown files gave new
contributors and AI agents no structured map of the system.

**When building.** Docs are maintained alongside code — see [[meta/README]] for
the maintenance rules, and [[agent-harness]] for how the vault and `.claude/`
divide the work.
