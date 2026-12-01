---
tags: [architecture, config, stable]
updated: 2026-11-30
---

# Environment Variables

Rules for handling configuration and secrets.

## Rules

- Store all secrets in **`.env.local`** — never commit it (it is git-ignored).
- Document every required variable in **`.env.example`** (committed, no real values).
- Read variables through `src/env.ts` (`getServerEnv()`, `publicEnv`) — never
  `process.env` directly. `yarn verify` fails on a direct read. Two exceptions,
  both build-time constants Next replaces in the bundle: `NODE_ENV` and
  `NEXT_RUNTIME` (`src/instrumentation.ts` depends on that replacement).
- Prefix with **`NEXT_PUBLIC_`** only if the value is safe to expose to the browser.
  Unprefixed variables are server-only.

## Current variables

| Name | Scope | Purpose |
|------|-------|---------|
| `NEXT_PUBLIC_SITE_URL` | public | Site origin (no trailing slash). Drives canonical URLs, OG/Twitter tags, `robots.txt`, `sitemap.xml`, JSON-LD. Unset → `VERCEL_PROJECT_PRODUCTION_URL` → `http://localhost:3000`. **Set it for a custom domain.** See [[seo-metadata]] → Origin. |
| `VERCEL_PROJECT_PRODUCTION_URL` | server-only (Vercel system) | The project's production domain, no scheme, set by Vercel at build time — the origin fallback. Not set by hand; for a local check: `VERCEL_PROJECT_PRODUCTION_URL=x.vercel.app next build`. |
| `VERCEL_ENV` | server-only (Vercel system) | `production` / `preview` / `development`. A `production` build **fails** while `siteConfig` holds `TODO:` placeholders. |
| `CONTACT_ENDPOINT` | server-only | Optional upstream the `/api/contact` route forwards leads to (CRM / webhook). When unset, submissions are logged server-side. See [[api-architecture]]. |

### Platform variables (193 CC)

All server-only, all validated in `src/env.ts`, all documented in `.env.example`.

| Name | Purpose |
|------|---------|
| `DATABASE_URL` | Postgres connection (Prisma). Required. |
| `SESSION_SECRET` | Signs session cookies. **Required in production** — `sessionSecret()` throws without it. Rotating it signs everyone out and makes the API keys stored on Admin → AI assistant unreadable. |
| `CRON_SECRET` | Bearer secret for `/api/cron/tick`. Unset → the endpoint refuses to run. |
| `APP_URL` | The site's own base URL (custom domain). Links in emails, share URLs. Falls back to Vercel's / Render's URL. |
| `UNDER_CONSTRUCTION` | `"true"` → holding page on public routes (production only). |
| `SHOW_DEMO_LOGINS` | `"true"` → demo sign-ins printed on `/login` **and** demo accounts allowed to sign in on a production build. Never on a public host. |
| `BOOTSTRAP_TOKEN` | One-time secret for `POST /api/bootstrap-admin` (creates the first real admin). Remove after use. See [[go-live]]. |
| `BLOB_READ_WRITE_TOKEN`, `BLOB_ACCESS` | Vercel Blob store for uploads. Without the token, uploads on Vercel are not kept. `BLOB_ACCESS` is `private` (default) or `public`. See [[file-storage]]. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Real card payments. Without the key the pay page is the simulated screen. See [[payments-stripe]]. `STRIPE_API_BASE` is for the local test double only. |
| `POSTMARK_SERVER_TOKEN`, `MAIL_FROM` | Mail delivery. Without the token, mail is recorded in the Email log only. |
| `COMPANIES_HOUSE_API_KEY` | Live company lookups. Without it they are simulated and never auto-approve. |
| `GROQ_API_KEY`, `GEMINI_API_KEY`, `GROQ_BASE_URL` | Assistant; each overrides the value stored in the admin. |
| `VERCEL`, `RENDER_EXTERNAL_URL` | Host system variables — read, never set by hand. |

Documented in `.env.example` (committed). Validated by `src/env.ts` (zod):
`publicEnv` for `NEXT_PUBLIC_*` (safe anywhere), `getServerEnv()` for
server-only secrets (route handlers only) — see [[api-architecture]]. Read env
through `src/env.ts`, never `process.env` directly.

> [!important] Optional variables must treat `""` as unset
> `cp .env.example .env` — the documented setup step — leaves declared-but-blank
> keys (`CONTACT_ENDPOINT=`), which arrive as `""`, **not** `undefined`. A bare
> `z.url().optional()` rejects `""` as *"Invalid URL"*, so the copy alone broke
> `/api/contact`. Every optional variable therefore goes through the
> `optionalUrl()` helper in `src/env.ts`, which preprocesses `""` → `undefined`.
> **Follow this for any new optional variable** — `.optional()` on its own is not
> enough. (`optionalString()` does the same for non-URL strings.) This bites at
> build time too: `site.ts` parses the server env at import, so a blank
> optional var that fails validation **fails the build**.

> [!important] Secret handling
> Secret keys are **unprefixed** — `NEXT_PUBLIC_` is only for values safe in the
> browser. Secrets are read in server code (`app/api/**`); the browser never
> holds one. See [[api-architecture]].

When the next variable is introduced:
1. Add it to `.env.example` with a comment describing it.
2. Add a row to the table above (name, scope, purpose).
3. If it is optional, wrap it so `""` parses as unset (see the note above) —
   otherwise copying `.env.example` breaks it.
4. Add a [[changelog]] entry.

## Related

[[tech-stack]] · [[seo-metadata]] · [[backend/README]]
