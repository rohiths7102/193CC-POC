import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowDown, ArrowLeft, ArrowUp, Play, Star, Trash2 } from "lucide-react";
import { db } from "@/server/db";
import { requireUser } from "@/server/auth";
import { parseVideoUrl } from "@/server/gallery";
import { storagePersistent } from "@/server/storage";
import { deleteAlbumAction, itemCommandAction } from "@/server/actions/gallery";
import { GlassCard, Badge, Button, Empty, LinkButton } from "@/components/ui";
import { PageFx } from "@/components/motion";
import { ukDate } from "@/lib/utils";
import { AlbumForm, AddVideoForm, ItemTextForm } from "@/components/gallery/admin-forms";
import { GalleryUploader } from "@/components/gallery/uploader";

const StorageWarning = () =>
  storagePersistent() ? null : (
    <p role="alert" className="mt-4 rounded-xl border border-line bg-night px-4 py-3 text-sm leading-6 text-ivory-50">
      Photos uploaded now will not be kept: this site has no permanent file storage connected.
      Connect a Vercel Blob store to the project first (Settings → Go-live checklist).
    </p>
  );

/** Admin → Gallery: every album, and the form to start a new one. */
export async function GalleryAdminView() {
  await requireUser("manage_gallery");
  const albums = await db.album.findMany({
    orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    include: { _count: { select: { items: true } } },
  });
  return (
    <PageFx>
      <h1 className="font-headline text-4xl text-ivory-50 md:text-5xl">Gallery</h1>
      <p className="mt-1.5 text-sm text-mist">Albums of photos and videos shown on the public site. An album appears only once it is published.</p>
      <StorageWarning />

      <h2 className="mt-8 font-display text-xl text-ivory-50">New album</h2>
      <GlassCard className="mt-4 p-6"><AlbumForm /></GlassCard>

      <h2 className="mt-10 font-display text-xl text-ivory-50">Albums</h2>
      <div className="mt-4 space-y-3">
        {albums.length === 0 && <Empty title="No albums yet" sub="Create the first one above." />}
        {albums.map((a) => (
          <GlassCard key={a.id} className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="min-w-0">
              <p className="truncate font-display text-lg text-ivory-50">{a.title}</p>
              <p className="text-xs text-mist">
                {a.category} · {a._count.items} item{a._count.items === 1 ? "" : "s"}
                {a.eventDate && <> · {ukDate(a.eventDate)}</>}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Badge tone={a.published ? "green" : "grey"}>{a.published ? "Published" : "Draft"}</Badge>
              {a.published && <LinkButton href={`/gallery/${a.slug}`} variant="ghost" size="sm">View</LinkButton>}
              <LinkButton href={`/portal/admin/gallery/${a.id}`} size="sm">Manage</LinkButton>
            </div>
          </GlassCard>
        ))}
      </div>
    </PageFx>
  );
}

/** Admin → Gallery → one album: details, uploads, order, captions. */
export async function AlbumAdminView({ id }: { id: string }) {
  await requireUser("manage_gallery");
  const album = await db.album.findUnique({
    where: { id }, include: { items: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] } },
  });
  if (!album) notFound();
  const coverId = album.items.find((i) => i.id === album.coverId)?.id ?? album.items.find((i) => i.kind === "IMAGE")?.id;

  return (
    <PageFx>
      <Link href="/portal/admin/gallery" className="inline-flex min-h-11 items-center gap-2 text-sm text-mist hover:text-ivory-100">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All albums
      </Link>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className="font-headline text-4xl text-ivory-50 md:text-5xl">{album.title}</h1>
        <Badge tone={album.published ? "green" : "grey"}>{album.published ? "Published" : "Draft"}</Badge>
      </div>
      <StorageWarning />

      <GlassCard className="mt-6 p-6">
        <AlbumForm album={{
          id: album.id, title: album.title, description: album.description, category: album.category,
          eventDate: album.eventDate ? album.eventDate.toISOString().slice(0, 10) : "", published: album.published,
        }} />
      </GlassCard>

      <h2 className="mt-10 font-display text-xl text-ivory-50">Add to this album</h2>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <GlassCard className="p-6"><GalleryUploader albumId={album.id} /></GlassCard>
        <GlassCard className="p-6"><AddVideoForm albumId={album.id} /></GlassCard>
      </div>

      <h2 className="mt-10 font-display text-xl text-ivory-50">
        In this album <span className="text-sm text-mist">({album.items.length})</span>
      </h2>
      {album.items.length === 0 && <div className="mt-4"><Empty title="Nothing here yet" sub="Add photos or a video above." /></div>}
      <ul className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {album.items.map((item, n) => {
          const video = item.videoUrl ? parseVideoUrl(item.videoUrl) : null;
          return (
            <li key={item.id}>
              <GlassCard className="space-y-4 p-4">
                <div className="relative aspect-video overflow-hidden rounded-lg border border-line bg-night">
                  {item.kind === "IMAGE" && item.fileKey ? (
                    <Image src={`/api/gallery/${item.fileKey}`} alt={item.alt} fill sizes="(min-width: 1280px) 25vw, (min-width: 640px) 45vw, 100vw" className="object-cover" unoptimized={!album.published} />
                  ) : (
                    <span className="absolute inset-0 flex items-center justify-center">
                      {video?.thumbnail && <Image src={video.thumbnail} alt="" fill sizes="400px" className="object-cover opacity-70" />}
                      <Play className="relative h-8 w-8 text-ivory-50" aria-hidden="true" />
                    </span>
                  )}
                  {coverId === item.id && <span className="absolute left-2 top-2"><Badge tone="gold">Cover</Badge></span>}
                </div>
                <ItemTextForm id={item.id} caption={item.caption} alt={item.alt} isImage={item.kind === "IMAGE"} />
                <form action={itemCommandAction} className="flex flex-wrap gap-2 border-t hairline pt-3">
                  <input type="hidden" name="id" value={item.id} />
                  <Button name="command" value="earlier" size="sm" variant="ghost" disabled={n === 0} aria-label="Move earlier"><ArrowUp className="h-4 w-4" aria-hidden="true" /></Button>
                  <Button name="command" value="later" size="sm" variant="ghost" disabled={n === album.items.length - 1} aria-label="Move later"><ArrowDown className="h-4 w-4" aria-hidden="true" /></Button>
                  {item.kind === "IMAGE" && coverId !== item.id && (
                    <Button name="command" value="cover" size="sm" variant="ghost"><Star className="h-4 w-4" aria-hidden="true" /> Make cover</Button>
                  )}
                  <Button name="command" value="delete" size="sm" variant="danger" aria-label="Delete this item"><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
                </form>
              </GlassCard>
            </li>
          );
        })}
      </ul>

      <h2 className="mt-12 font-display text-xl text-ivory-50">Delete album</h2>
      <GlassCard className="mt-4 flex flex-wrap items-center justify-between gap-4 p-5">
        <p className="text-sm text-mist">Removes the album and all {album.items.length} item(s) in it. This cannot be undone.</p>
        <form action={deleteAlbumAction}>
          <input type="hidden" name="id" value={album.id} />
          <Button size="sm" variant="danger">Delete album</Button>
        </form>
      </GlassCard>
    </PageFx>
  );
}
