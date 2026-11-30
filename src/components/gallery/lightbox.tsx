"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronLeft, ChevronRight, Play, X } from "lucide-react";
import type { ViewItem } from "@/server/gallery";

/**
 * The album grid and its full-screen viewer.
 *
 * The grid is plain links-as-buttons in a CSS column layout, so it reads and
 * tabs in order with no script. The viewer is a modal dialog: focus moves in
 * and is held there, Escape and the backdrop close it, arrow keys and a swipe
 * move between items, and focus returns to the thumbnail it was opened from.
 * A video's player is only requested once its slide is open.
 */
export function GalleryGrid({ items }: { items: ViewItem[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const triggers = useRef<(HTMLButtonElement | null)[]>([]);

  const close = useCallback(() => {
    setOpen((at) => {
      if (at !== null) requestAnimationFrame(() => triggers.current[at]?.focus());
      return null;
    });
  }, []);

  return (
    <>
      <ul className="columns-1 gap-4 sm:columns-2 lg:columns-3">
        {items.map((item, n) => (
          <li key={item.id} className="mb-4 break-inside-avoid">
            <button
              type="button"
              ref={(el) => { triggers.current[n] = el; }}
              onClick={() => setOpen(n)}
              aria-label={item.kind === "VIDEO" ? `Play video: ${item.caption ?? item.alt}` : `View photo ${n + 1} of ${items.length}${item.alt ? `: ${item.alt}` : ""}`}
              className="group relative block w-full overflow-hidden rounded-xl border border-line bg-night text-left transition-colors duration-[var(--duration-quick)] ease-editorial hover:border-gold-500/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-300"
            >
              {item.kind === "IMAGE" ? (
                <Image
                  src={item.src} alt={item.alt} width={item.width} height={item.height}
                  sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                  className="h-auto w-full transition-opacity duration-[var(--duration-quick)] ease-editorial group-hover:opacity-90"
                />
              ) : (
                <span className="relative flex aspect-video w-full items-center justify-center bg-night">
                  {item.video.thumbnail && (
                    <Image src={item.video.thumbnail} alt="" fill sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw" className="object-cover opacity-70" />
                  )}
                  <span className="relative inline-flex h-14 w-14 items-center justify-center rounded-full border border-line bg-paper/80 text-ivory-50">
                    <Play className="h-6 w-6 translate-x-0.5" aria-hidden="true" />
                  </span>
                </span>
              )}
              {item.caption && (
                <span className="block px-4 py-3 font-mono text-xs leading-5 text-mist">{item.caption}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
      <Lightbox items={items} index={open} onIndex={setOpen} onClose={close} />
    </>
  );
}

function Lightbox({
  items, index, onIndex, onClose,
}: { items: ViewItem[]; index: number | null; onIndex: (n: number) => void; onClose: () => void }) {
  const still = useReducedMotion();
  const dialog = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const swipeFrom = useRef<number | null>(null);
  const isOpen = index !== null;

  // The page behind must not scroll. The dialog covers the viewport and is
  // marked data-lenis-prevent, so the public pages' smooth scroll never sees
  // the wheel; locking the root handles touch and the keyboard.
  useEffect(() => {
    if (!isOpen) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => { root.style.overflow = before; };
  }, [isOpen]);

  // Portals need the document; this flips once, after hydration.
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);

  const step = useCallback((by: number) => {
    if (index === null) return;
    onIndex((index + by + items.length) % items.length);
  }, [index, items.length, onIndex]);

  useEffect(() => {
    if (!isOpen) return;
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "Tab") {
        // Keep focus inside the dialog.
        const focusable = dialog.current?.querySelectorAll<HTMLElement>("button, [href], iframe");
        if (!focusable?.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose, step]);

  if (!mounted) return null;
  const item = index === null ? null : items[index];

  return createPortal(
    <AnimatePresence>
      {item && index !== null && (
        <motion.div
          ref={dialog}
          role="dialog" aria-modal="true" aria-label={`Gallery viewer, item ${index + 1} of ${items.length}`}
          data-lenis-prevent=""
          className="fixed inset-0 z-[100] flex h-dvh flex-col bg-night/95 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: still ? 0 : 0.2 }}
          onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
          onPointerDown={(e) => { swipeFrom.current = e.clientX; }}
          onPointerUp={(e) => {
            const from = swipeFrom.current;
            swipeFrom.current = null;
            if (from === null || item.kind === "VIDEO") return;
            const dx = e.clientX - from;
            if (Math.abs(dx) > 60) step(dx < 0 ? 1 : -1);
          }}
        >
          <div className="flex items-center justify-between gap-4 px-4 py-3 sm:px-6">
            <p className="font-mono text-xs tracking-widest text-mist" aria-live="polite">
              {index + 1} / {items.length}
            </p>
            <button
              ref={closeButton} type="button" onClick={onClose} aria-label="Close viewer"
              className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-line text-ivory-50 transition-colors duration-[var(--duration-quick)] ease-editorial hover:bg-paper focus-visible:outline-2 focus-visible:outline-gold-300"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {/* The stage lets clicks through (pointer-events-none) so a click
              beside the picture reaches the backdrop and closes the viewer;
              the picture and the buttons take clicks themselves. */}
          <div className="pointer-events-none relative flex min-h-0 flex-1 items-center justify-center px-2 sm:px-16">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={item.id}
                className="flex h-full w-full items-center justify-center"
                initial={{ opacity: 0, scale: still ? 1 : 0.985 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}
                transition={{ duration: still ? 0 : 0.18 }}
              >
                {item.kind === "IMAGE" ? (
                  <Image
                    src={item.src} alt={item.alt} width={item.width} height={item.height}
                    sizes="100vw" priority
                    className="pointer-events-auto max-h-full w-auto max-w-full touch-pan-y select-none rounded-lg object-contain"
                    draggable={false}
                  />
                ) : (
                  <div className="pointer-events-auto aspect-video w-full max-w-5xl overflow-hidden rounded-lg border border-line bg-night">
                    <iframe
                      src={item.video.embedUrl} title={item.caption ?? item.alt}
                      allow="autoplay; fullscreen; picture-in-picture" allowFullScreen
                      referrerPolicy="strict-origin-when-cross-origin"
                      className="h-full w-full"
                    />
                  </div>
                )}
              </motion.div>
            </AnimatePresence>

            {items.length > 1 && (
              <>
                <button type="button" onClick={() => step(-1)} aria-label="Previous"
                  className="pointer-events-auto absolute left-2 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-night/80 text-ivory-50 transition-colors duration-[var(--duration-quick)] ease-editorial hover:bg-paper focus-visible:outline-2 focus-visible:outline-gold-300 sm:left-4">
                  <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                </button>
                <button type="button" onClick={() => step(1)} aria-label="Next"
                  className="pointer-events-auto absolute right-2 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-night/80 text-ivory-50 transition-colors duration-[var(--duration-quick)] ease-editorial hover:bg-paper focus-visible:outline-2 focus-visible:outline-gold-300 sm:right-4">
                  <ChevronRight className="h-5 w-5" aria-hidden="true" />
                </button>
              </>
            )}
          </div>

          <p className="min-h-12 px-6 py-3 text-center text-sm leading-6 text-ivory-100">{item.caption ?? ""}</p>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
