import "server-only";
import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import { del, get, put } from "@vercel/blob";
import { db } from "./db";
import path from "path";
import crypto from "crypto";
import os from "os";
import { getServerEnv } from "@/env";

/**
 * Upload store for member documents, logos, profile pictures and the gallery.
 *
 * Two places a file can live, chosen once by configuration:
 *
 *  - **Vercel Blob** when BLOB_READ_WRITE_TOKEN is set. This is the production
 *    answer on Vercel, where the local disk is thrown away between requests.
 *  - **./storage on disk** otherwise — local dev, Docker, any host with a
 *    persistent disk. On Vercel WITHOUT a Blob store this falls back to the
 *    temp directory and files are lost; `storagePersistent()` reports that
 *    and the go-live checklist shows it.
 *
 * Every file gets a StoredFile row saying which of the two holds it, so a
 * file uploaded before the store was connected is still found on disk.
 * Nothing outside this module knows where bytes are.
 */
const ON_SERVERLESS = Boolean(getServerEnv().VERCEL);
const ROOT = ON_SERVERLESS
  ? path.join(os.tmpdir(), "membership-storage")
  : path.join(process.cwd(), "storage");

const blobToken = () => getServerEnv().BLOB_READ_WRITE_TOKEN;
const blobAccess = () => (getServerEnv().BLOB_ACCESS === "public" ? "public" as const : "private" as const);

/** Will a file uploaded now still be there tomorrow? */
export const storagePersistent = () => Boolean(blobToken()) || !ON_SERVERLESS;

const IMAGES = ["png", "jpg", "jpeg", "webp", "gif", "avif"] as const;
const DOCS = ["pdf", "doc", "docx"] as const;

/**
 * What each kind of upload may contain. The key prefix IS the kind, so the
 * read side (`src/server/file-access.ts`) can authorise by it. SVG and HTML
 * are deliberately absent: both can carry script, and these files are served
 * back from the app's own origin.
 */
export const UPLOAD_KINDS = {
  orgdoc: [...DOCS, "png", "jpg", "jpeg"],
  intent: DOCS,
  pitch: [...DOCS, "ppt", "pptx"],
  logo: IMAGES,
  photo: IMAGES,
  article: IMAGES,
  video: ["mp4", "mov", "m4v", "webm", "pdf", ...IMAGES],
  // Public gallery photographs. Resized in the browser before upload.
  gallery: ["jpg", "jpeg", "png", "webp"],
} as const satisfies Record<string, readonly string[]>;

export type UploadKind = keyof typeof UPLOAD_KINDS;

const has = (b: Buffer, bytes: number[], at = 0) => bytes.every((v, i) => b[at + i] === v);
const ZIP = (b: Buffer) => has(b, [0x50, 0x4b, 0x03, 0x04]);
const OLE = (b: Buffer) => has(b, [0xd0, 0xcf, 0x11, 0xe0]);
const FTYP = (b: Buffer) => b.subarray(4, 8).toString("latin1") === "ftyp";

/** The first bytes each extension must start with — a renamed .html fails here. */
const SIGNATURE: Record<string, (b: Buffer) => boolean> = {
  pdf: (b) => b.subarray(0, 5).toString("latin1") === "%PDF-",
  png: (b) => has(b, [0x89, 0x50, 0x4e, 0x47]),
  jpg: (b) => has(b, [0xff, 0xd8, 0xff]),
  jpeg: (b) => has(b, [0xff, 0xd8, 0xff]),
  gif: (b) => b.subarray(0, 4).toString("latin1") === "GIF8",
  webp: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
  avif: FTYP,
  mp4: FTYP,
  m4v: FTYP,
  mov: FTYP,
  webm: (b) => has(b, [0x1a, 0x45, 0xdf, 0xa3]),
  docx: ZIP,
  pptx: ZIP,
  doc: OLE,
  ppt: OLE,
};

const extOf = (name: string) => name.slice(name.lastIndexOf(".") + 1).toLowerCase();

export async function saveUpload(file: File, kind: UploadKind, uploaderId?: string): Promise<string> {
  const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
  const ext = extOf(safe);
  const allowed: readonly string[] = UPLOAD_KINDS[kind];
  if (!allowed.includes(ext)) {
    throw new Error(`That file type isn't accepted here. Allowed: ${allowed.join(", ")}.`);
  }
  if (file.size > 10 * 1024 * 1024) throw new Error("File too large (10 MB max).");
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!SIGNATURE[ext]?.(bytes)) {
    throw new Error(`That file doesn't look like a real .${ext} file — please export it again and retry.`);
  }
  const key = `${kind}-${crypto.randomUUID().slice(0, 8)}-${safe}`;
  const contentType = CONTENT_TYPES[ext] ?? "application/octet-stream";

  let url: string | null = null;
  const token = blobToken();
  if (token) {
    const blob = await put(key, bytes, { access: blobAccess(), token, contentType, addRandomSuffix: false });
    url = blob.url;
  } else {
    await mkdir(ROOT, { recursive: true });
    await writeFile(path.join(ROOT, key), bytes);
  }
  await db.storedFile.create({ data: { key, kind, url, contentType, size: bytes.length, uploaderId } });
  return key;
}

/** The bytes of a stored file, or null when there is no such file. */
export async function readUpload(key: string): Promise<Buffer | null> {
  if (!KEY_RE.test(key)) return null;
  const row = await db.storedFile.findUnique({ where: { key } });
  try {
    if (row?.url) {
      const token = blobToken();
      if (!token) return null; // stored in a Blob store this deployment is not connected to
      const res = await get(key, { access: blobAccess(), token });
      if (!res || res.statusCode !== 200) return null;
      return Buffer.from(await new Response(res.stream).arrayBuffer());
    }
    return await readFile(storagePath(key));
  } catch {
    return null;
  }
}

/** Remove a stored file and its record. Missing files are not an error. */
export async function deleteUpload(key: string): Promise<void> {
  if (!KEY_RE.test(key)) return;
  const row = await db.storedFile.findUnique({ where: { key } });
  try {
    const token = blobToken();
    if (row?.url && token) await del(row.url, { token });
    else await unlink(storagePath(key));
  } catch {
    // already gone
  }
  await db.storedFile.deleteMany({ where: { key } });
}

/** `<kind>-<8 hex>-<sanitised name>` — nothing else is ever a valid key. */
const KEY_RE = /^([a-z]+)-[0-9a-f]{8}-[A-Za-z0-9._-]+$/;

/** The upload kind encoded in a key, or null when the key is not one of ours. */
export function kindOfKey(key: string): UploadKind | null {
  const kind = KEY_RE.exec(key)?.[1];
  return kind && kind in UPLOAD_KINDS ? (kind as UploadKind) : null;
}

export function storagePath(key: string): string {
  if (!KEY_RE.test(key)) throw new Error("Invalid path.");
  const resolved = path.resolve(ROOT, key);
  if (!resolved.startsWith(ROOT + path.sep)) throw new Error("Invalid path.");
  return resolved;
}

const CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  webp: "image/webp", avif: "image/avif", mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime",
  webm: "video/webm", doc: "application/msword", ppt: "application/vnd.ms-powerpoint",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

/** Types a browser may render in place. Everything else downloads. */
const INLINE_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
};

/**
 * Response headers for serving a stored file. An explicit type plus `nosniff`
 * stops the browser guessing HTML out of an upload; the sandbox policy means
 * that even a file that does render cannot run script on this origin.
 */
export function fileHeaders(key: string): Record<string, string> {
  const type = INLINE_TYPES[extOf(key)];
  return {
    "Content-Type": type ?? "application/octet-stream",
    "Content-Disposition": `${type ? "inline" : "attachment"}; filename="${key}"`,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  };
}
