---
tags: [backend, stable]
updated: 2026-12-01
---

# File storage

`src/server/storage.ts` is the only code that knows where uploaded bytes are.

- **Vercel Blob** when `BLOB_READ_WRITE_TOKEN` is set — the production answer
  on Vercel, whose local disk is discarded between requests.
- **`./storage` on disk** otherwise (local dev, Docker, a host with a
  persistent disk). On Vercel with no Blob store it falls back to the temp
  directory and **files are lost**; `storagePersistent()` reports that, and it
  shows on the go-live checklist and as a warning on the gallery admin.

Every upload gets a `StoredFile` row (`key`, `kind`, `url`, `contentType`,
`size`, `uploaderId`). `url` set = in the Blob store; null = on disk — so a
file uploaded before the store was connected is still found.

| Function | |
|---|---|
| `saveUpload(file, kind, uploaderId?)` | extension allow-list per kind (`UPLOAD_KINDS`) + leading-bytes check, then store |
| `readUpload(key)` | bytes or null |
| `deleteUpload(key)` | bytes + record; missing is not an error |
| `fileHeaders(key)` | explicit type, `nosniff`, sandbox CSP |

Bytes are never linked to directly. Private files go through `/api/files`
(authorised per record — `src/server/file-access.ts`), public profile images
through `/api/public-assets`, gallery photos through `/api/gallery`. With
`BLOB_ACCESS=private` (the default) the store itself refuses direct reads.

> [!warning] Not exercised against a real Blob store
> The Vercel Blob path was written against the installed SDK's type
> definitions (`@vercel/blob` 2.9) and has **not** been run against a real
> store — only the disk path is covered by tests. After connecting a store,
> upload one gallery photo and one company document and open both.

Files already uploaded to a host's temp directory are gone; there is nothing
to migrate. Uploads larger than ~4.5 MB still fail on Vercel for the document
fields (only the gallery resizes first).
