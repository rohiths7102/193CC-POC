import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { publishedAlbum, publishedAlbums } from "@/server/gallery";
import { PublicHeader, PublicFooter } from "@/components/public-chrome";
import { Reveal } from "@/components/motion";
import { GalleryGrid } from "@/components/gallery/lightbox";
import { ukDate } from "@/lib/utils";

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** /gallery — every published album, grouped by category. */
export async function GalleryView() {
  const albums = await publishedAlbums();
  const categories = [...new Set(albums.map((a) => a.category))];

  return (
    <div className="flex min-h-svh flex-col">
      <PublicHeader />
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-6 py-16">
        <Reveal immediate>
          <p className="font-mono text-xs uppercase tracking-widest text-mist">Gallery</p>
          <h1 className="mt-3 font-headline text-5xl text-ivory-50 md:text-6xl">
            The Consortium, <em className="text-gilt">in pictures</em>
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-7 text-ivory-100">
            Photographs and films from our events at the House of Lords, the UK Investors Summit and our members around the world.
          </p>
        </Reveal>

        {albums.length === 0 && (
          <p className="mt-16 text-sm text-mist">Albums will appear here as our events are published.</p>
        )}

        {categories.length > 1 && (
          <nav aria-label="Album categories" className="mt-10 flex flex-wrap gap-2">
            {categories.map((c) => (
              <a key={c} href={`#${c.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                className="inline-flex min-h-11 items-center rounded-full border border-line px-5 text-sm text-ivory-100 transition-colors duration-[var(--duration-quick)] ease-editorial hover:bg-paper">
                {c}
              </a>
            ))}
          </nav>
        )}

        {categories.map((c) => (
          <section key={c} id={c.toLowerCase().replace(/[^a-z0-9]+/g, "-")} aria-labelledby={`cat-${c}`} className="mt-14 scroll-mt-24">
            <h2 id={`cat-${c}`} className="font-headline text-3xl text-ivory-50">{c}</h2>
            <ul className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {albums.filter((a) => a.category === c).map((a) => (
                <li key={a.id}>
                  <Link href={`/gallery/${a.slug}`}
                    className="group block overflow-hidden rounded-2xl border border-line bg-night transition-colors duration-[var(--duration-quick)] ease-editorial hover:border-gold-500/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-300">
                    <span className="relative block aspect-[4/3] overflow-hidden bg-night">
                      {a.cover && (
                        <Image src={`/api/gallery/${a.cover.key}`} alt="" fill
                          sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                          className="object-cover transition-opacity duration-[var(--duration-quick)] ease-editorial group-hover:opacity-90" />
                      )}
                    </span>
                    <span className="block p-5">
                      <span className="block font-headline text-2xl text-ivory-50">{a.title}</span>
                      <span className="mt-1.5 block font-mono text-xs text-mist">
                        {[a.eventDate ? ukDate(a.eventDate) : null, a.photos ? count(a.photos, "photo") : null, a.videos ? count(a.videos, "video") : null].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </main>
      <PublicFooter />
    </div>
  );
}

/** /gallery/[slug] — one album, with the lightbox. */
export async function AlbumView({ slug }: { slug: string }) {
  const album = await publishedAlbum(slug);
  if (!album) notFound();
  const photos = album.items.filter((i) => i.kind === "IMAGE").length;
  const videos = album.items.length - photos;

  return (
    <div className="flex min-h-svh flex-col">
      <PublicHeader />
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-6 py-16">
        <Link href="/gallery" className="inline-flex min-h-11 items-center gap-2 text-sm text-mist transition-colors duration-[var(--duration-quick)] ease-editorial hover:text-ivory-100">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All albums
        </Link>
        <Reveal immediate>
          <p className="mt-4 font-mono text-xs uppercase tracking-widest text-mist">
            {[album.category, album.eventDate ? ukDate(album.eventDate) : null].filter(Boolean).join(" · ")}
          </p>
          <h1 className="mt-3 font-headline text-4xl text-ivory-50 md:text-6xl">{album.title}</h1>
          {album.description && <p className="mt-4 max-w-2xl text-base leading-7 text-ivory-100">{album.description}</p>}
          <p className="mt-3 font-mono text-xs text-mist">
            {[photos ? count(photos, "photo") : null, videos ? count(videos, "video") : null].filter(Boolean).join(" · ")}
          </p>
        </Reveal>
        <div className="mt-10">
          <GalleryGrid items={album.items} />
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
