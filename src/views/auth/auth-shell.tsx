import type { ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowLeft } from "lucide-react";
import { GlassCard } from "@/components/ui";
import { Reveal } from "@/components/motion";
import { Logo } from "@/components/logo";

/** The frame the account pages share with /login: the Palace at dusk, the
 *  mark, and one card. `title` is the page's only <h1>. */
export function AuthShell({
  title, intro, backHref, backLabel, children,
}: {
  title: ReactNode; intro: string; backHref: string; backLabel: string; children: ReactNode;
}) {
  return (
    <main id="main" className="relative mx-auto flex min-h-svh max-w-md flex-col justify-center px-5 py-8 sm:px-6 sm:py-16">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-20">
        <Image src="/images/westminster-dusk.jpg" alt="" fill priority sizes="100vw" className="object-cover" />
        <div className="absolute inset-0 bg-linear-to-b from-night/70 via-paper/70 to-night/95" />
      </div>
      <Link href={backHref} className="relative z-10 mb-8 inline-flex min-h-11 items-center gap-2 text-sm text-mist hover:text-ivory-100 lg:min-h-0">
        <ArrowLeft className="h-4 w-4" /> {backLabel}
      </Link>
      <Reveal immediate>
        <div className="relative z-10 mb-8 flex justify-center">
          <Logo size={56} stacked className="text-lg" />
        </div>
        <div className="card-flagship relative z-10 rounded-2xl">
          <GlassCard strong className="p-6 sm:p-8">
            <div className="mb-6 text-center">
              <h1 className="font-headline text-4xl text-ivory-50">{title}</h1>
              <p className="mt-1.5 text-xs leading-5 text-mist">{intro}</p>
            </div>
            {children}
          </GlassCard>
        </div>
      </Reveal>
    </main>
  );
}
