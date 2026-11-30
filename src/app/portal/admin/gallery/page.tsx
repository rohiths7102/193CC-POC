import { GalleryAdminView } from "@/views/gallery/admin";

export const dynamic = "force-dynamic";
export const metadata = { title: "Gallery" };

export default function GalleryAdminPage() {
  return <GalleryAdminView />;
}
