import "server-only";
import { db } from "./db";

/** Categories an album can be filed under — the filter chips on /gallery. */
export const ALBUM_CATEGORIES = ["Events", "House of Lords", "Summit", "Members", "Awards", "Press"] as const;

export const slugify = (title: string) =>
  title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "album";

export type Video = { provider: "youtube" | "vimeo"; id: string; embedUrl: string; thumbnail: string | null };

/**
 * Videos are links, not uploads: a YouTube or Vimeo page URL. Only those two
 * hosts are accepted, and only the video id is ever used — the embed URL is
 * rebuilt from it, so an admin-entered URL can never point the player elsewhere.
 */
export function parseVideoUrl(raw: string): Video | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\.|^m\./, "");
  let id: string | null = null;
  if (host === "youtu.be") id = url.pathname.slice(1).split("/")[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    id = url.searchParams.get("v") ?? url.pathname.match(/^\/(?:embed|shorts|live)\/([^/]+)/)?.[1] ?? null;
  }
  if (id && /^[\w-]{6,20}$/.test(id)) {
    return {
      provider: "youtube", id,
      // The no-cookie player: nothing is set on the visitor's device until they press play.
      embedUrl: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`,
      thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    };
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const vid = url.pathname.match(/(\d{6,12})/)?.[1];
    if (vid) return { provider: "vimeo", id: vid, embedUrl: `https://player.vimeo.com/video/${vid}?autoplay=1&dnt=1`, thumbnail: null };
  }
  return null;
}

/** Published albums, newest event first, each with its cover and counts. */
export async function publishedAlbums() {
  const albums = await db.album.findMany({
    where: { published: true },
    orderBy: [{ sortOrder: "asc" }, { eventDate: "desc" }, { createdAt: "desc" }],
    include: { items: { orderBy: { sortOrder: "asc" } } },
  });
  return albums
    .filter((a) => a.items.length > 0)
    .map((a) => {
      const cover = a.items.find((i) => i.id === a.coverId && i.kind === "IMAGE") ?? a.items.find((i) => i.kind === "IMAGE") ?? null;
      return {
        id: a.id, slug: a.slug, title: a.title, description: a.description, category: a.category, eventDate: a.eventDate,
        cover: cover?.fileKey ? { key: cover.fileKey, width: cover.width ?? 1600, height: cover.height ?? 1067, alt: cover.alt || a.title } : null,
        photos: a.items.filter((i) => i.kind === "IMAGE").length,
        videos: a.items.filter((i) => i.kind === "VIDEO").length,
      };
    });
}

export async function publishedAlbum(slug: string) {
  const album = await db.album.findFirst({
    where: { slug, published: true },
    include: { items: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] } },
  });
  if (!album) return null;
  return { ...album, items: album.items.map(toViewItem).filter((i) => i !== null) };
}

export type ViewItem =
  | { id: string; kind: "IMAGE"; src: string; width: number; height: number; alt: string; caption: string | null }
  | { id: string; kind: "VIDEO"; video: Video; alt: string; caption: string | null };

export function toViewItem(i: {
  id: string; kind: "IMAGE" | "VIDEO"; fileKey: string | null; videoUrl: string | null;
  width: number | null; height: number | null; alt: string; caption: string | null;
}): ViewItem | null {
  if (i.kind === "IMAGE" && i.fileKey) {
    return {
      id: i.id, kind: "IMAGE", src: `/api/gallery/${i.fileKey}`,
      width: i.width ?? 1600, height: i.height ?? 1067, alt: i.alt, caption: i.caption,
    };
  }
  const video = i.videoUrl ? parseVideoUrl(i.videoUrl) : null;
  return video ? { id: i.id, kind: "VIDEO", video, alt: i.alt, caption: i.caption } : null;
}
