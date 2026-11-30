"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

type Signals = Navigator & { globalPrivacyControl?: boolean };

/** Reports each public page view to /api/track (see that route for what is
 *  and is not recorded). Honours Do Not Track and Global Privacy Control. */
export function PageBeacon() {
  const pathname = usePathname();
  useEffect(() => {
    if (!pathname || pathname.startsWith("/portal")) return;
    const nav = navigator as Signals;
    if (nav.doNotTrack === "1" || nav.globalPrivacyControl) return;
    const body = JSON.stringify({ path: pathname, referrer: document.referrer || undefined });
    // sendBeacon survives the page being closed; fetch is the fallback.
    if (!navigator.sendBeacon?.("/api/track", new Blob([body], { type: "application/json" }))) {
      void fetch("/api/track", { method: "POST", body, headers: { "content-type": "application/json" }, keepalive: true }).catch(() => {});
    }
  }, [pathname]);
  return null;
}
