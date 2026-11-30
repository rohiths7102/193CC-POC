import { NextResponse } from "next/server";
import { currentUser } from "@/server/auth";
import { fileHeaders, readUpload } from "@/server/storage";
import { canReadFile } from "@/server/file-access";

/** Private file serving for uploads (company documents, intent letters,
 *  pitch materials). Signed in AND entitled to that file — see
 *  `src/server/file-access.ts`. A file you may not read answers 404, the
 *  same as one that does not exist. */
export async function GET(_req: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  const { key } = await params;
  const fileKey = key.join("/");
  try {
    if (!(await canReadFile(user, fileKey))) throw new Error("Forbidden");
    const buf = await readUpload(fileKey);
    if (!buf) throw new Error("Not found");
    return new NextResponse(new Uint8Array(buf), {
      headers: { ...fileHeaders(fileKey), "Cache-Control": "private, no-store" },
    });
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}
