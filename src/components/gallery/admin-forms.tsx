"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Button, Field, inputCls } from "@/components/ui";
import { addVideoAction, createAlbumAction, updateAlbumAction, updateItemAction } from "@/server/actions/gallery";

const CATEGORIES = ["Events", "House of Lords", "Summit", "Members", "Awards", "Press"];

function Save({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return <Button size="sm" disabled={pending}>{pending ? "Saving…" : children}</Button>;
}
const Problem = ({ text }: { text?: string }) =>
  text ? <p role="alert" className="text-sm text-ivory-50">{text}</p> : null;
const Saved = ({ show }: { show?: boolean }) =>
  <span role="status" aria-live="polite" className="text-xs text-mist">{show ? "Saved." : ""}</span>;

export type AlbumValues = { id: string; title: string; description: string | null; category: string; eventDate: string; published: boolean };

/** Create (no `album`) or edit an album. */
export function AlbumForm({ album }: { album?: AlbumValues }) {
  const [state, action] = useActionState(album ? updateAlbumAction : createAlbumAction, undefined);
  return (
    <form action={action} className="space-y-4">
      {album && <input type="hidden" name="id" value={album.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Title"><input name="title" required maxLength={120} defaultValue={album?.title} className={inputCls} placeholder="House of Lords reception, October 2026" /></Field>
        <Field label="Category">
          <select name="category" defaultValue={album?.category ?? "Events"} className={inputCls}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
      </div>
      <Field label="Description (optional)"><textarea name="description" maxLength={600} rows={2} defaultValue={album?.description ?? ""} className={inputCls} /></Field>
      <div className="flex flex-wrap items-end gap-6">
        <Field label="Date of the event (optional)"><input name="eventDate" type="date" defaultValue={album?.eventDate} className={inputCls} /></Field>
        {album && (
          <label className="flex min-h-11 items-center gap-3 text-sm text-ivory-100">
            <input type="checkbox" name="published" defaultChecked={album.published} className="h-4 w-4" />
            Published — visible on the public gallery
          </label>
        )}
      </div>
      <Problem text={state?.error} />
      <div className="flex items-center gap-3">
        <Save>{album ? "Save album" : "Create album"}</Save>
        <Saved show={state?.saved} />
      </div>
    </form>
  );
}

export function AddVideoForm({ albumId }: { albumId: string }) {
  const [state, action] = useActionState(addVideoAction, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="albumId" value={albumId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="YouTube or Vimeo link"><input name="videoUrl" type="url" required className={inputCls} placeholder="https://www.youtube.com/watch?v=…" /></Field>
        <Field label="Caption (optional)"><input name="caption" maxLength={200} className={inputCls} /></Field>
      </div>
      <Problem text={state?.error} />
      <div className="flex items-center gap-3"><Save>Add video</Save><Saved show={state?.saved} /></div>
    </form>
  );
}

/** Caption shown under the item; description read out by screen readers. */
export function ItemTextForm({ id, caption, alt, isImage }: { id: string; caption: string | null; alt: string; isImage: boolean }) {
  const [state, action] = useActionState(updateItemAction, undefined);
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      <Field label="Caption"><input name="caption" maxLength={200} defaultValue={caption ?? ""} className={inputCls} /></Field>
      {isImage
        ? <Field label="Describe the photo" hint="Read aloud to people who cannot see it."><input name="alt" maxLength={200} defaultValue={alt} className={inputCls} /></Field>
        : <input type="hidden" name="alt" value={alt} />}
      <Problem text={state?.error} />
      <div className="flex items-center gap-3"><Save>Save</Save><Saved show={state?.saved} /></div>
    </form>
  );
}
