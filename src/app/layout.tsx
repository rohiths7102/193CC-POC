import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Instrument_Serif, Geist } from "next/font/google";
import { appUrl } from "@/lib/app-url";
import "./globals.css";
import { LivingBackground } from "@/components/magazine/living-background";
import { PageBeacon } from "@/components/common/page-beacon";

// JetBrains Mono is the micro-label register: kickers, captions, figures.
const mono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-jetbrains-mono",
  preload: false,
});

// Editorial redesign (ADR-0030): a high-contrast display serif for headlines
// and a neutral grotesk for reading. Instrument Serif ships one weight — its
// drama comes from size and the italic, not from boldness.
const headline = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  variable: "--font-instrument-serif",
});
const body = Geist({
  subsets: ["latin"],
  variable: "--font-geist",
});

export const metadata: Metadata = {
  // Absolute URL resolution for canonicals + OG images on any host.
  metadataBase: new URL(appUrl()),
  title: {
    default: "193 Countries Consortium — UK Business Membership · House of Lords Events & UK Investors Summit",
    template: "%s — 193 Countries Consortium",
  },
  description:
    "Business membership body for enterprises from 193 countries. Events at the House of Lords, the UK Investors Summit, enterprise mentoring and investor access. Tiers from £500.",
  applicationName: "193 Countries Consortium",
  openGraph: {
    type: "website",
    siteName: "193 Countries Consortium",
    locale: "en_GB",
  },
};

// The ground is the Lords maroon (ADR-0031); the mobile toolbar follows it so
// the top of the screen doesn't band against a dark page.
export const viewport: Viewport = {
  themeColor: "#1A0709",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB" className={`${mono.variable} ${headline.variable} ${body.variable}`}>
      <body className="grain font-sans min-h-svh">
        {/* One living background for every page (ADR-0031) — pages keep their
            own grounds transparent so it shows through. */}
        <LivingBackground />
        {children}
        {/* Cookieless page-view count for the public site — see /api/track. */}
        <PageBeacon />
      </body>
    </html>
  );
}
