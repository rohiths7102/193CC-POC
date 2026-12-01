/**
 * Validated environment variables.
 *
 * `publicEnv` holds `NEXT_PUBLIC_*` values — inlined into the client bundle,
 * safe in the browser. `getServerEnv()` holds server-only values (secrets) —
 * never read it from client code; on the client those values are `undefined`.
 *
 * A missing/invalid variable fails fast with a clear zod error rather than
 * surfacing as a confusing runtime bug later.
 */

import { z } from "zod";

/**
 * Treat an empty env var as unset.
 *
 * `cp .env.example .env` leaves declared-but-blank keys (`CONTACT_ENDPOINT=`),
 * which reach us as `""` — and `""` is not `undefined`, so an `.optional()`
 * schema would reject it as "Invalid URL". Without this, the documented setup
 * flow would break every optional variable the moment someone copied the
 * example file.
 */
const optionalUrl = () =>
  z.preprocess((v) => (v === "" ? undefined : v), z.url().optional());

const publicSchema = z.object({
  NEXT_PUBLIC_SITE_URL: optionalUrl(),
});

/** An optional string, empty treated as unset (same reason as `optionalUrl`). */
const optionalString = () =>
  z.preprocess((v) => (v === "" ? undefined : v), z.string().optional());

const serverSchema = z.object({
  /** Optional upstream the contact endpoint forwards leads to (CRM / webhook). */
  CONTACT_ENDPOINT: optionalUrl(),
  /**
   * Vercel's production domain (a system variable, set at build time, no
   * scheme). The site's origin falls back to it when `NEXT_PUBLIC_SITE_URL` is
   * unset — see `src/lib/site.ts`.
   */
  VERCEL_PROJECT_PRODUCTION_URL: optionalString(),
  /** `production` | `preview` | `development` on Vercel builds (system variable). */
  VERCEL_ENV: optionalString(),
  /** Set to "1" by Vercel on every build and function (system variable). */
  VERCEL: optionalString(),
  /** `nodejs` | `edge` — set by Next for the running server (system variable). */
  NEXT_RUNTIME: optionalString(),

  // ── Platform ──
  /** Signs session cookies. Required in production — see `sessionSecret()`. */
  SESSION_SECRET: optionalString(),
  /** Shared secret Vercel Cron sends to /api/cron/tick. Unset = endpoint refuses to run. */
  CRON_SECRET: optionalString(),
  /** The site's own base URL on a host you control (custom domain). */
  APP_URL: optionalUrl(),
  /** Injected by Render (system variable). */
  RENDER_EXTERNAL_URL: optionalUrl(),
  /** "true" shows the holding page on every public route (production only). */
  UNDER_CONSTRUCTION: optionalString(),
  /** One-time secret for POST /api/bootstrap-admin, which creates the first
   *  real administrator. Remove it once that admin exists. */
  BOOTSTRAP_TOKEN: optionalString(),
  /** "true" prints the demo sign-ins on /login AND lets demo accounts sign in
   *  on a production build. Never set this on a public host. */
  SHOW_DEMO_LOGINS: optionalString(),

  // ── File storage (Vercel Blob) ──
  /** Read-write token of a Vercel Blob store. Set = uploads are kept in the
   *  store. Unset = the local ./storage directory (which does not persist on
   *  Vercel). Vercel injects this when a Blob store is connected to the project. */
  BLOB_READ_WRITE_TOKEN: optionalString(),
  /** "private" (default) or "public" — must match how the store was created. */
  BLOB_ACCESS: optionalString(),

  // ── Payments (Stripe) ──
  /** Secret key (sk_live_… / sk_test_…). Set = real card payments through
   *  Stripe Checkout. Unset = the simulated payment screen. */
  STRIPE_SECRET_KEY: optionalString(),
  /** Signing secret of the webhook endpoint (whsec_…) for /api/webhooks/stripe. */
  STRIPE_WEBHOOK_SECRET: optionalString(),
  /** Override the Stripe API origin — for a local test double only. */
  STRIPE_API_BASE: optionalUrl(),

  // ── Integrations (each is optional; the feature degrades without it) ──
  /** Postmark server token. Unset = mail is recorded in the outbox only. */
  POSTMARK_SERVER_TOKEN: optionalString(),
  /** From-address for transactional mail. */
  MAIL_FROM: optionalString(),
  /** Companies House API key. Unset = simulated lookups, never auto-approved. */
  COMPANIES_HOUSE_API_KEY: optionalString(),
  /** Assistant: overrides the key stored in Admin → AI assistant. */
  GROQ_API_KEY: optionalString(),
  /** Assistant: OpenAI-compatible base URL (proxy / test double). */
  GROQ_BASE_URL: optionalUrl(),
  /** Assistant: embeddings key; overrides the stored one. */
  GEMINI_API_KEY: optionalString(),
});

/** Public env — safe to read anywhere (server or client). */
export const publicEnv = publicSchema.parse({
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
});

let cachedServerEnv: z.infer<typeof serverSchema> | undefined;

/**
 * Server-only env. Call from route handlers / server code only — parsed
 * lazily so the client bundle never evaluates it.
 */
export function getServerEnv() {
  cachedServerEnv ??= serverSchema.parse({
    CONTACT_ENDPOINT: process.env.CONTACT_ENDPOINT,
    VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
    VERCEL_ENV: process.env.VERCEL_ENV,
    VERCEL: process.env.VERCEL,
    NEXT_RUNTIME: process.env.NEXT_RUNTIME,
    SESSION_SECRET: process.env.SESSION_SECRET,
    CRON_SECRET: process.env.CRON_SECRET,
    APP_URL: process.env.APP_URL,
    RENDER_EXTERNAL_URL: process.env.RENDER_EXTERNAL_URL,
    UNDER_CONSTRUCTION: process.env.UNDER_CONSTRUCTION,
    SHOW_DEMO_LOGINS: process.env.SHOW_DEMO_LOGINS,
    BOOTSTRAP_TOKEN: process.env.BOOTSTRAP_TOKEN,
    BLOB_READ_WRITE_TOKEN: process.env.BLOB_READ_WRITE_TOKEN,
    BLOB_ACCESS: process.env.BLOB_ACCESS,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    STRIPE_API_BASE: process.env.STRIPE_API_BASE,
    POSTMARK_SERVER_TOKEN: process.env.POSTMARK_SERVER_TOKEN,
    MAIL_FROM: process.env.MAIL_FROM,
    COMPANIES_HOUSE_API_KEY: process.env.COMPANIES_HOUSE_API_KEY,
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    GROQ_BASE_URL: process.env.GROQ_BASE_URL,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  });
  return cachedServerEnv;
}

/**
 * The key that signs session cookies. Production refuses to run without one;
 * the fallback exists only so `yarn dev` works on a fresh checkout. Shared by
 * `src/server/auth.ts` and `src/proxy.ts` so the two can never disagree.
 */
export function sessionSecret(): Uint8Array {
  const s = getServerEnv().SESSION_SECRET;
  if (!s && process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET must be set in production.");
  }
  return new TextEncoder().encode(s ?? "dev-secret");
}
