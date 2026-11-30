import { db } from "@/server/db";
import { currentUser } from "@/server/auth";
import { can } from "@/server/rbac";
import { fileHeaders, kindOfKey, readUpload } from "@/server/storage";

/**
 * Public gallery photographs. A file is served to everyone only once it is in
 * a PUBLISHED album; before that, only to the staff who manage the gallery
 * (so they can see what they are arranging). Keys never repeat, so a
 * published image can be cached for a year.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  if (kindOfKey(key) !== "gallery") return new Response("Not found", { status: 404 });

  const item = await db.mediaItem.findFirst({ where: { fileKey: key }, select: { album: { select: { published: true } } } });
  if (!item) return new Response("Not found", { status: 404 });
  let cache = "public, max-age=31536000, immutable";
  if (!item.album.published) {
    const viewer = await currentUser();
    if (!viewer || !can(viewer.role, "manage_gallery")) return new Response("Not found", { status: 404 });
    cache = "private, no-store";
  }
  const bytes = await readUpload(key);
  if (!bytes) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(bytes), { headers: { ...fileHeaders(key), "Cache-Control": cache } });
}
