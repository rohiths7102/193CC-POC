"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/server/db";
import { requireUser } from "@/server/auth";
import { audit } from "@/server/audit";
import { deleteUpload, saveUpload } from "@/server/storage";
import { ALBUM_CATEGORIES, parseVideoUrl, slugify } from "@/server/gallery";
import { notifyMembers } from "@/server/notify";

type State = { error?: string; saved?: boolean } | undefined;

/** Everything a visitor can reach that shows gallery content. */
function refresh(slug?: string, id?: string) {
  revalidatePath("/gallery");
  if (slug) revalidatePath(`/gallery/${slug}`);
  revalidatePath("/portal/admin/gallery");
  if (id) revalidatePath(`/portal/admin/gallery/${id}`);
  revalidatePath("/sitemap.xml");
}

const AlbumFields = z.object({
  title: z.string().trim().min(2, "Give the album a title.").max(120),
  description: z.string().trim().max(600).optional(),
  category: z.enum(ALBUM_CATEGORIES),
  eventDate: z.string().optional(),
});

function readAlbum(formData: FormData) {
  return AlbumFields.safeParse({
    title: formData.get("title"),
    description: String(formData.get("description") ?? "") || undefined,
    category: formData.get("category"),
    eventDate: String(formData.get("eventDate") ?? "") || undefined,
  });
}
const toDate = (v?: string) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v) : null);

export async function createAlbumAction(_prev: State, formData: FormData): Promise<State> {
  const admin = await requireUser("manage_gallery");
  const parsed = readAlbum(formData);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  // A readable, unique address: the title, with a number added if taken.
  const base = slugify(parsed.data.title);
  let slug = base;
  for (let n = 2; await db.album.findUnique({ where: { slug } }); n++) slug = `${base}-${n}`;

  const album = await db.album.create({
    data: {
      slug, title: parsed.data.title, description: parsed.data.description ?? null,
      category: parsed.data.category, eventDate: toDate(parsed.data.eventDate),
    },
  });
  await audit({
    actorId: admin.id, actorName: admin.name, action: "gallery.album_create",
    entityType: "Album", entityId: album.id, after: { title: album.title },
  });
  refresh();
  redirect(`/portal/admin/gallery/${album.id}`);
}

export async function updateAlbumAction(_prev: State, formData: FormData): Promise<State> {
  const admin = await requireUser("manage_gallery");
  const id = String(formData.get("id"));
  const parsed = readAlbum(formData);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const before = await db.album.findUnique({ where: { id }, include: { _count: { select: { items: true } } } });
  if (!before) return { error: "Album not found." };

  const publish = formData.get("published") === "on";
  if (publish && before._count.items === 0) return { error: "Add at least one photo or video before publishing." };

  await db.album.update({
    where: { id },
    data: {
      title: parsed.data.title, description: parsed.data.description ?? null,
      category: parsed.data.category, eventDate: toDate(parsed.data.eventDate), published: publish,
    },
  });
  await audit({
    actorId: admin.id, actorName: admin.name,
    action: publish === before.published ? "gallery.album_update" : publish ? "gallery.album_publish" : "gallery.album_unpublish",
    entityType: "Album", entityId: id, after: { title: parsed.data.title, published: publish },
  });
  // Members hear about an album the first time it goes public.
  if (publish && !before.published) {
    await notifyMembers({
      kind: "gallery", title: `New in the gallery: ${parsed.data.title}`,
      body: "Photos from the Consortium have been published.", href: `/gallery/${before.slug}`,
    });
  }
  refresh(before.slug, id);
  return { saved: true };
}

export async function deleteAlbumAction(formData: FormData) {
  const admin = await requireUser("manage_gallery");
  const id = String(formData.get("id"));
  const album = await db.album.findUnique({ where: { id }, include: { items: true } });
  if (!album) return;
  await db.album.delete({ where: { id } }); // items cascade
  for (const i of album.items) if (i.fileKey) await deleteUpload(i.fileKey);
  await audit({
    actorId: admin.id, actorName: admin.name, action: "gallery.album_delete",
    entityType: "Album", entityId: id, after: { title: album.title, items: album.items.length },
  });
  refresh(album.slug);
  redirect("/portal/admin/gallery");
}

/** Photos arrive already resized by the browser (see GalleryUploader), a few
 *  per request. `dims` carries each one's width × height in the same order. */
export async function uploadPhotosAction(formData: FormData): Promise<{ error?: string; added: number }> {
  const admin = await requireUser("manage_gallery");
  const albumId = String(formData.get("albumId"));
  const album = await db.album.findUnique({ where: { id: albumId }, include: { _count: { select: { items: true } } } });
  if (!album) return { error: "Album not found.", added: 0 };

  const files = formData.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  const dims = formData.getAll("dims").map((d) => String(d).split("x").map(Number));
  if (files.length === 0) return { error: "Choose at least one photo.", added: 0 };
  if (files.length > 12) return { error: "Too many photos in one request.", added: 0 };
  if (album._count.items + files.length > 300) return { error: "An album holds at most 300 items.", added: 0 };

  let added = 0;
  const max = await db.mediaItem.aggregate({ where: { albumId }, _max: { sortOrder: true } });
  let order = (max._max.sortOrder ?? 0) + 1;
  try {
    for (const [n, file] of files.entries()) {
      const key = await saveUpload(file, "gallery", admin.id);
      const [w, h] = dims[n] ?? [];
      const ok = (v: number) => Number.isInteger(v) && v > 0 && v <= 12000;
      await db.mediaItem.create({
        data: { albumId, kind: "IMAGE", fileKey: key, width: ok(w) ? w : null, height: ok(h) ? h : null, sortOrder: order++ },
      });
      added++;
    }
  } catch (e) {
    refresh(album.slug, albumId);
    return { error: e instanceof Error ? e.message : "A photo could not be stored.", added };
  }
  await audit({
    actorId: admin.id, actorName: admin.name, action: "gallery.photos_add",
    entityType: "Album", entityId: albumId, after: { added },
  });
  refresh(album.slug, albumId);
  return { added };
}

export async function addVideoAction(_prev: State, formData: FormData): Promise<State> {
  const admin = await requireUser("manage_gallery");
  const albumId = String(formData.get("albumId"));
  const album = await db.album.findUnique({ where: { id: albumId } });
  if (!album) return { error: "Album not found." };
  const url = String(formData.get("videoUrl") ?? "").trim();
  if (!parseVideoUrl(url)) return { error: "Paste a YouTube or Vimeo link (the address of the video's page)." };
  const caption = String(formData.get("caption") ?? "").trim().slice(0, 200) || null;
  const max = await db.mediaItem.aggregate({ where: { albumId }, _max: { sortOrder: true } });
  await db.mediaItem.create({
    data: { albumId, kind: "VIDEO", videoUrl: url.slice(0, 300), caption, alt: caption ?? "Video", sortOrder: (max._max.sortOrder ?? 0) + 1 },
  });
  await audit({
    actorId: admin.id, actorName: admin.name, action: "gallery.video_add",
    entityType: "Album", entityId: albumId, after: { url },
  });
  refresh(album.slug, albumId);
  return { saved: true };
}

export async function updateItemAction(_prev: State, formData: FormData): Promise<State> {
  await requireUser("manage_gallery");
  const id = String(formData.get("id"));
  const item = await db.mediaItem.findUnique({ where: { id }, include: { album: true } });
  if (!item) return { error: "Item not found." };
  await db.mediaItem.update({
    where: { id },
    data: {
      caption: String(formData.get("caption") ?? "").trim().slice(0, 200) || null,
      alt: String(formData.get("alt") ?? "").trim().slice(0, 200),
    },
  });
  refresh(item.album.slug, item.albumId);
  return { saved: true };
}

/** One form, three buttons: move earlier, move later, make cover, delete. */
export async function itemCommandAction(formData: FormData) {
  const admin = await requireUser("manage_gallery");
  const id = String(formData.get("id"));
  const command = String(formData.get("command"));
  const item = await db.mediaItem.findUnique({ where: { id }, include: { album: true } });
  if (!item) return;

  if (command === "delete") {
    await db.mediaItem.delete({ where: { id } });
    if (item.fileKey) await deleteUpload(item.fileKey);
    if (item.album.coverId === id) await db.album.update({ where: { id: item.albumId }, data: { coverId: null } });
    // An album with nothing in it cannot stay public.
    if ((await db.mediaItem.count({ where: { albumId: item.albumId } })) === 0) {
      await db.album.update({ where: { id: item.albumId }, data: { published: false } });
    }
    await audit({
      actorId: admin.id, actorName: admin.name, action: "gallery.item_delete",
      entityType: "Album", entityId: item.albumId, after: { kind: item.kind },
    });
  } else if (command === "cover" && item.kind === "IMAGE") {
    await db.album.update({ where: { id: item.albumId }, data: { coverId: id } });
  } else if (command === "earlier" || command === "later") {
    // Renumber the whole album 1..n with this item swapped with its neighbour,
    // so ordering stays stable whatever numbers were there before.
    const all = await db.mediaItem.findMany({ where: { albumId: item.albumId }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
    const at = all.findIndex((i) => i.id === id);
    const to = command === "earlier" ? at - 1 : at + 1;
    if (to >= 0 && to < all.length) {
      [all[at], all[to]] = [all[to], all[at]];
      await db.$transaction(all.map((i, n) => db.mediaItem.update({ where: { id: i.id }, data: { sortOrder: n + 1 } })));
    }
  }
  refresh(item.album.slug, item.albumId);
}
