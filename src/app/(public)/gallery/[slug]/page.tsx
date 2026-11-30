import { AlbumView } from "@/views/gallery/public";
import { publishedAlbum } from "@/server/gallery";

export const revalidate = 300;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const album = await publishedAlbum(slug);
  if (!album) return { title: "Gallery", robots: { index: false } };
  return {
    title: `${album.title} — Gallery`,
    description: album.description ?? `Photographs from ${album.title} — 193 Countries Consortium.`,
    alternates: { canonical: `/gallery/${album.slug}` },
  };
}

export default async function AlbumPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <AlbumView slug={slug} />;
}
