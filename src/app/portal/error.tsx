"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Button, GlassCard } from "@/components/ui";

/**
 * Error boundary for the portal's content area. It sits INSIDE the portal
 * layout, so the menu stays on screen and the person can go somewhere else —
 * the root boundary would replace the whole console with a blank page.
 */
export default function PortalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // The digest is what ties this screen to the entry in the server log.
    console.error("[portal]", error.digest ?? error.message);
  }, [error]);
  return (
    <GlassCard className="mx-auto mt-10 max-w-xl p-8 text-center">
      <h1 className="font-display text-3xl text-ivory-50">This page could not be shown.</h1>
      <p className="mt-3 text-sm leading-6 text-mist">
        The fault is on our side, and nothing you entered has been lost elsewhere. Try again, or use the menu to go to another page.
      </p>
      {error.digest && <p className="mt-3 font-mono text-xs text-mist">Reference: {error.digest}</p>}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-4">
        <Button onClick={reset}>Try again</Button>
        <Link href="/portal" className="inline-flex min-h-11 items-center text-sm text-mist underline underline-offset-2 hover:text-ivory-100">Portal home</Link>
      </div>
    </GlassCard>
  );
}
