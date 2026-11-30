---
tags: [frontend, backend, stable]
updated: 2026-12-01
---

# Gallery

Public photo and video albums, managed by admins. Decision: [[decisions-log]]
ADR-0037. Storage: [[file-storage]].

## Where things are

| | |
|---|---|
| Public pages | `/gallery` (albums by category), `/gallery/[slug]` (one album + lightbox) — `src/views/gallery/public.tsx` |
| Admin | `/portal/admin/gallery`, `/portal/admin/gallery/[id]` — `src/views/gallery/admin.tsx`; permission `manage_gallery` (ADMIN) |
| Actions | `src/server/actions/gallery.ts` — create / edit / publish / delete album, upload photos, add video, caption, reorder, cover, delete item |
| Queries | `src/server/gallery.ts` — `publishedAlbums`, `publishedAlbum`, `parseVideoUrl`, `ALBUM_CATEGORIES` |
| Images | `GET /api/gallery/[key]` — public only once the album is published; unpublished → gallery managers only |
| Grid + viewer | `src/components/gallery/lightbox.tsx` (`GalleryGrid`) |
| Uploader | `src/components/gallery/uploader.tsx` (`GalleryUploader`) |
| Data | `Album`, `MediaItem` (`IMAGE` → `fileKey`, `VIDEO` → `videoUrl`) |

## Rules

- **Photos are resized in the browser before upload** — longest side 2400 px,
  JPEG. A 12 MB phone photo goes up under 1 MB, in batches under 3 MB, which
  keeps it inside the ~4.5 MB request limit on Vercel. Never add a path that
  uploads an original.
- **Videos are links, not uploads** — a YouTube or Vimeo page URL.
  `parseVideoUrl` accepts only those hosts, keeps only the id and rebuilds the
  embed URL (the no-cookie YouTube player). The player is requested only when
  its slide is opened.
- **An album is public only when published and non-empty.** Deleting the last
  item unpublishes it. `/api/gallery/[key]` enforces the same rule for the
  image bytes, so an unpublished photo's address is not a way in.
- **Width and height are stored** per photo, so the grid reserves space and
  nothing shifts while images load.
- Pages are regenerated at most every 5 minutes (`revalidate = 300`) and at
  once by `revalidatePath` on every change. Published albums are in the sitemap.
- Publishing an album for the first time notifies every active member
  ([[activity-notifications]]).

## The viewer

A modal dialog rendered in a portal under `<body>`, `h-dvh` with the safe-area
insets. Focus moves to Close on open, is held inside, and returns to the
thumbnail on close. Escape and the backdrop close; ← / → and a swipe move.
The page behind is locked on the root element and the dialog is
`data-lenis-prevent` (the public pages run their own Lenis — ADR-0029 — so
`useScrollLock` does not reach it). Motion is a short fade (framer-motion,
ADR-0028) and is skipped under reduced motion.

## Not built

Drag-and-drop reordering (it is up/down buttons), bulk caption editing,
per-album download, and self-hosted video.
