import { AlbumAdminView } from "@/views/gallery/admin";

export const dynamic = "force-dynamic";
export const metadata = { title: "Album" };

export default async function AlbumAdminPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AlbumAdminView id={id} />;
}
