"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion, AnimatePresence, MotionConfig } from "framer-motion";
import { RouteFade } from "@/components/premium";
import {
  LayoutDashboard, BadgeCheck, CalendarClock, Landmark, PenSquare, Handshake,
  Users, Wallet, Ticket, ClipboardCheck, BarChart3, ScrollText, Mail, Settings,
  Briefcase, UserPlus, GraduationCap, Eye, LogOut, Menu, X, Newspaper,
  Globe, ShieldCheck, Search, CornerDownLeft, Bot, Activity, Images, Bell,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Avatar, DemoTag } from "@/components/ui";
import { Logo } from "@/components/logo";
import { logoutAction } from "@/server/actions/public";
import { cn } from "@/lib/utils";

const ICONS: Record<string, React.ReactNode> = {
  dashboard: <LayoutDashboard className="h-4 w-4" />,
  activity: <Activity className="h-4 w-4" />,
  gallery: <Images className="h-4 w-4" />,
  notifications: <Bell className="h-4 w-4" />,
  membership: <BadgeCheck className="h-4 w-4" />,
  mentoring: <CalendarClock className="h-4 w-4" />,
  summit: <Landmark className="h-4 w-4" />,
  content: <PenSquare className="h-4 w-4" />,
  pitch: <Handshake className="h-4 w-4" />,
  overview: <LayoutDashboard className="h-4 w-4" />,
  members: <Users className="h-4 w-4" />,
  payments: <Wallet className="h-4 w-4" />,
  "summit-console": <Ticket className="h-4 w-4" />,
  approvals: <ClipboardCheck className="h-4 w-4" />,
  reports: <BarChart3 className="h-4 w-4" />,
  audit: <ScrollText className="h-4 w-4" />,
  emails: <Mail className="h-4 w-4" />,
  settings: <Settings className="h-4 w-4" />,
  assistant: <Bot className="h-4 w-4" />,
  pipeline: <Briefcase className="h-4 w-4" />,
  enrol: <UserPlus className="h-4 w-4" />,
  sessions: <GraduationCap className="h-4 w-4" />,
  dealflow: <Eye className="h-4 w-4" />,
  news: <Newspaper className="h-4 w-4" />,
  profile: <Globe className="h-4 w-4" />,
  verification: <ShieldCheck className="h-4 w-4" />,
};

/** `badge` is a count shown beside the label — unread notifications. */
export type NavItem = { href: string; label: string; icon: keyof typeof ICONS; badge?: number };

/** ⌘K command palette — instant keyboard navigation across the console.
 *  The signature move of premium dashboards (Linear, Vercel, Stripe). */
function CommandPalette({ nav, open, onClose }: { nav: NavItem[]; open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  const items = useMemo(
    () => nav.filter((n) => n.label.toLowerCase().includes(q.trim().toLowerCase())),
    [nav, q]
  );

  useEffect(() => {
    if (open) {
      // Remember the invoker so Escape/backdrop return focus where it came from.
      restoreRef.current = document.activeElement as HTMLElement | null;
      setQ(""); setSel(0);
      const t = setTimeout(() => inputRef.current?.focus(), 30);
      return () => clearTimeout(t);
    }
    restoreRef.current?.focus?.();
  }, [open]);
  useEffect(() => setSel(0), [q]);

  const go = (href: string) => { onClose(); router.push(href); };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          // A scrim must DARKEN the page behind it. `ink-950` is a light grey
          // on the new palette, so the old token would have dimmed nothing.
          className="fixed inset-0 z-80 bg-navy-deep/45 backdrop-blur-xs"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
        >
          <motion.div
            role="dialog" aria-modal="true" aria-label="Command palette"
            className="glass-strong mx-auto mt-[16vh] w-[min(560px,92vw)] overflow-hidden rounded-2xl shadow-lift ring-1 ring-line"
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.985 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              // Single-input modal: Tab must not wander into the obscured page.
              if (e.key === "Tab") { e.preventDefault(); inputRef.current?.focus(); }
            }}
          >
            <div className="flex items-center gap-3 border-b hairline px-5 py-4">
              <Search className="h-4 w-4 shrink-0 text-gold-400" />
              <input
                ref={inputRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                role="combobox"
                aria-expanded="true"
                aria-controls="cc-palette-list"
                aria-activedescendant={items[sel] ? `cc-palette-opt-${sel}` : undefined}
                aria-label="Search console destinations"
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)); }
                  if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
                  if (e.key === "Enter" && items[sel]) go(items[sel].href);
                }}
                placeholder="Where to?"
                className="w-full bg-transparent text-sm text-ivory-100 placeholder:text-mist focus:outline-hidden"
              />
              <kbd className="rounded-md border hairline px-1.5 py-0.5 text-[10px] text-mist">esc</kbd>
            </div>
            <ul id="cc-palette-list" role="listbox" aria-label="Destinations" className="max-h-[42vh] overflow-y-auto p-2" data-lenis-prevent>
              {items.length === 0 && <li className="px-4 py-6 text-center text-sm text-mist" role="presentation">Nothing matches.</li>}
              {items.map((item, i) => (
                <li key={item.href} role="option" id={`cc-palette-opt-${i}`} aria-selected={i === sel}>
                  <button
                    tabIndex={-1}
                    onClick={() => go(item.href)}
                    onMouseEnter={() => setSel(i)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm transition-colors",
                      i === sel ? "bg-gold-500/12 text-ivory-50 ring-1 ring-line" : "text-mist"
                    )}
                  >
                    <span className={cn(i === sel ? "text-gold-400" : "text-mist")}>{ICONS[item.icon]}</span>
                    <span className="flex-1">{item.label}</span>
                    {i === sel && <CornerDownLeft className="h-3.5 w-3.5 text-gold-500/70" />}
                  </button>
                </li>
              ))}
            </ul>
            <p className="sr-only" aria-live="polite">
              {items.length === 0 ? "No results" : `${items.length} result${items.length === 1 ? "" : "s"}, ${items[sel]?.label ?? ""} selected`}
            </p>
            <div className="flex items-center gap-4 border-t hairline px-5 py-2.5 text-[10px] uppercase tracking-widest text-mist">
              <span>↑↓ navigate</span><span>↵ open</span><span className="ml-auto">193CC Console</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function PortalShell({
  nav, user, roleLabel, notice, children,
}: { nav: NavItem[]; user: { name: string; email: string }; roleLabel: string; notice?: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // SSR renders the Windows/Linux hint; Macs swap after mount (hydration-safe).
  const [modKey, setModKey] = useState("Ctrl");
  useEffect(() => {
    if (/Mac|iP(hone|ad|od)/.test(navigator.platform)) setModKey("⌘");
  }, []);

  // Device tiering for the console too — same flag the public shell sets.
  useEffect(() => {
    const smallTouch = window.matchMedia(
      "(max-width: 1023px) and (hover: none), (max-width: 1023px) and (pointer: coarse)"
    ).matches;
    if ((navigator.hardwareConcurrency ?? 8) <= 4 || smallTouch) {
      document.documentElement.classList.add("low-power");
    }
  }, []);

  // The console drawer was a bare 288px panel with nothing behind it: the
  // exposed strip of page stayed live (taps hit member rows and Approve forms
  // underneath), the page kept scrolling behind it, and Escape did nothing. Same
  // treatment the public mobile-nav already has.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Close if the viewport grows past lg — otherwise rotating to landscape hides
  // the panel and its close button (lg:hidden) while `open` stays true, leaving
  // the page scroll-locked with no way to release it.
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => { if (mq.matches) setOpen(false); };
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // ⌘K / Ctrl+K opens the palette from anywhere in the portal.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
      if (e.key === "Escape") setPaletteOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Longest-prefix match → exactly ONE item is ever active (fixes the root
  // item lighting up alongside its children on sub-pages).
  const activeHref = nav
    .filter((i) => pathname === i.href || pathname.startsWith(i.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  const NavLinks = (
    <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
      {nav.map((item) => {
        const active = item.href === activeHref;
        return (
          <Link key={item.href} href={item.href} onClick={() => setOpen(false)}
            className={cn(
              "relative flex min-h-11 items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm transition-colors lg:min-h-0",
              active ? "text-ivory-50" : "text-mist hover:text-ivory-100 hover:bg-ink-700/40"
            )}>
            {active && (
              <motion.span layoutId="nav-active" className="absolute inset-0 rounded-xl bg-gold-500/12 ring-1 ring-line"
                transition={{ type: "spring", stiffness: 380, damping: 32 }} />
            )}
            <span className={cn("relative z-10", active && "text-gold-400")}>{ICONS[item.icon]}</span>
            <span className="relative z-10">{item.label}</span>
            {item.badge ? (
              <span className="relative z-10 ml-auto inline-flex min-w-6 items-center justify-center rounded-full bg-gold-500/25 px-2 py-0.5 text-xs font-medium text-ivory-50">
                {item.badge > 99 ? "99+" : item.badge}
                <span className="sr-only"> unread</span>
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );

  const UserBlock = (
    <div className="border-t hairline p-4">
      <div className="flex items-center gap-3">
        <Avatar name={user.name} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-ivory-50">{user.name}</p>
          <p className="truncate text-[11px] text-mist">{roleLabel}</p>
        </div>
        <form action={logoutAction}>
          <button title="Sign out" className="rounded-lg p-2 text-mist transition-colors hover:bg-ink-700/60 hover:text-ivory-100">
            <LogOut className="h-4 w-4" />
          </button>
        </form>
      </div>
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
    <div className="flex min-h-screen">
      {/* Desktop sidebar */}
      <aside className="glass-strong sticky top-0 hidden h-screen w-64 flex-col border-r hairline lg:flex">
        <div className="flex items-center justify-between px-5 py-5">
          <Link href="/" className="text-sm"><Logo size={34} /></Link>
        </div>
        <div className="px-3 pb-1">
          <button
            onClick={() => setPaletteOpen(true)}
            className="flex min-h-11 w-full items-center gap-2.5 rounded-xl border hairline bg-ink-800/50 px-3.5 py-2 text-left text-xs text-mist transition-colors hover:border-line hover:text-ivory-100 lg:min-h-0"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="flex-1">Jump to…</span>
            <kbd aria-label={`${modKey === "⌘" ? "Command" : "Control"} plus K`} className="rounded-md border hairline px-1.5 py-0.5 text-[10px]">{modKey} K</kbd>
          </button>
        </div>
        {NavLinks}
        {UserBlock}
      </aside>

      <CommandPalette nav={nav} open={paletteOpen} onClose={() => setPaletteOpen(false)} />

      {/* Mobile top bar + drawer */}
      <div className="fixed inset-x-0 top-0 z-40 flex items-center justify-between border-b hairline bg-ink-900/90 px-4 py-3 backdrop-blur-sm lg:hidden">
        <Link href="/" className="text-xs"><Logo size={28} /></Link>
        <button onClick={() => setOpen(!open)} aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} className="flex h-11 w-11 items-center justify-center rounded-lg text-ivory-100">{open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}</button>
      </div>
      {open && (
        <>
          {/* z-45 deliberately covers the z-40 topbar, so the whole page
              behind the drawer is inert; the drawer's own X is the close path. */}
          <div
            className="fixed inset-0 z-45 bg-navy-deep/40 lg:hidden"
            onClick={() => setOpen(false)}
            aria-hidden
          />
        <motion.div initial={{ x: -280 }} animate={{ x: 0 }} role="dialog" aria-modal="true" aria-label="Console menu" className="fixed inset-y-0 left-0 z-50 flex w-72 flex-col glass-strong lg:hidden">
          <div className="flex items-center justify-between px-5 py-4">
            <span className="font-display text-ivory-50">Menu</span>
            <button onClick={() => setOpen(false)} aria-label="Close menu" className="flex h-11 w-11 items-center justify-center rounded-lg"><X className="h-5 w-5 text-mist" /></button>
          </div>
          {NavLinks}
          {UserBlock}
        </motion.div>
        </>
      )}

      {/* Content */}
      <main id="main" className="mx-auto w-full min-w-0 max-w-7xl flex-1 px-5 pb-16 pt-20 md:px-10 lg:pt-8">
        <div className="mb-6 hidden items-center justify-end gap-3 lg:flex">
          {notice && <DemoTag>{notice}</DemoTag>}
        </div>
        {/* Out-then-in route transition for the console content — the same
            measured RouteFade the public pages use. The sidebar sits outside
            it, so navigation never moves the chrome. */}
        <RouteFade>{children}</RouteFade>
      </main>
    </div>
    </MotionConfig>
  );
}
