import { HomeView } from "@/views/home";

// Reads products and the next Summit live from the database on each request.
// Served from cache and rebuilt at most every 5 minutes; staff changes to
// products and the next Summit refresh it at once (revalidatePublic in src/server/actions/staff.ts).
export const revalidate = 300;

export const metadata = { alternates: { canonical: "/" } };

export default function Home() {
  return <HomeView />;
}
