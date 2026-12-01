"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { uploadPhotosAction } from "@/server/actions/gallery";
import { Button } from "@/components/ui";

/**
 * Photo upload for an album. Each photo is resized in the browser first —
 * longest side 2400 px, JPEG — so a 12 MB phone photo goes up as well under
 * 1 MB. That keeps uploads fast on a phone connection and inside the request
 * size the host allows, and means the gallery never serves an oversized file.
 * Photos are sent a few at a time; progress is announced as it goes.
 */
const LONGEST = 2400;
const BATCH_BYTES = 3_000_000;

async function resize(file: File): Promise<{ blob: Blob; width: number; height: number } | null> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, LONGEST / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.86));
    return blob ? { blob, width, height } : null;
  } catch {
    return null; // not an image the browser can read
  }
}

export function GalleryUploader({ albumId }: { albumId: string }) {
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");

  async function upload(files: File[]) {
    setBusy(true);
    let done = 0, skipped = 0;
    let batch = new FormData(), size = 0, count = 0;
    batch.set("albumId", albumId);
    const send = async () => {
      if (count === 0) return true;
      const result = await uploadPhotosAction(batch);
      done += result.added;
      batch = new FormData(); batch.set("albumId", albumId); size = 0; count = 0;
      if (result.error) { setStatus(`${done} added. Stopped: ${result.error}`); return false; }
      return true;
    };
    for (const [n, file] of files.entries()) {
      setStatus(`Preparing photo ${n + 1} of ${files.length}…`);
      const out = await resize(file);
      if (!out) { skipped++; continue; }
      if (count > 0 && (size + out.blob.size > BATCH_BYTES || count >= 8)) {
        setStatus(`Uploading… ${done} of ${files.length} done`);
        if (!(await send())) { setBusy(false); router.refresh(); return; }
      }
      const name = `${file.name.replace(/\.[^.]+$/, "").slice(0, 60) || "photo"}.jpg`;
      batch.append("photos", new File([out.blob], name, { type: "image/jpeg" }));
      batch.append("dims", `${out.width}x${out.height}`);
      size += out.blob.size; count++;
    }
    setStatus(`Uploading… ${done} of ${files.length} done`);
    if (await send()) {
      setStatus(`${done} photo${done === 1 ? "" : "s"} added.${skipped ? ` ${skipped} could not be read and were skipped.` : ""}`);
    }
    setBusy(false);
    if (input.current) input.current.value = "";
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <input
        ref={input} id="gallery-photos" type="file" accept="image/jpeg,image/png,image/webp" multiple
        className="sr-only" disabled={busy}
        onChange={(e) => { const files = Array.from(e.target.files ?? []); if (files.length) void upload(files); }}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="sm" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? "Working…" : "Add photos"}
        </Button>
        <label htmlFor="gallery-photos" className="text-xs text-mist">JPEG, PNG or WebP. Choose as many as you like — they are resized before upload.</label>
      </div>
      <p role="status" aria-live="polite" className="min-h-5 text-sm text-ivory-100">{status}</p>
    </div>
  );
}
