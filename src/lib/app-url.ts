import { getServerEnv } from "@/env";

/**
 * The platform's own public base URL.
 *
 * Resolution order:
 *  1. APP_URL — set it explicitly on any host you control (use this for a
 *     custom domain).
 *  2. VERCEL_PROJECT_PRODUCTION_URL / RENDER_EXTERNAL_URL — injected by the
 *     host, so a deploy gets correct share links and secure cookies with no
 *     manual configuration.
 *  3. localhost fallback for development.
 */
export function appUrl(): string {
  const env = getServerEnv();
  if (env.APP_URL) return env.APP_URL.replace(/\/$/, "");
  if (env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (env.RENDER_EXTERNAL_URL) return env.RENDER_EXTERNAL_URL.replace(/\/$/, "");
  return "http://127.0.0.1:3000";
}
