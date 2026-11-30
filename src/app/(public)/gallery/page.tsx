import { GalleryView } from "@/views/gallery/public";

// Rebuilt at most every 5 minutes; publishing an album refreshes it at once.
export const revalidate = 300;

export const metadata = {
  title: "Gallery",
  description: "Photographs and films from 193 Countries Consortium events at the House of Lords, the UK Investors Summit and our members worldwide.",
  alternates: { canonical: "/gallery" },
};

export default function GalleryPage() {
  return <GalleryView />;
}
