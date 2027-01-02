"use client";
// The light part of Nextcloud embeds (#1274): the mounting in read-only
// documents (the editor's node view: components/embed-nodes.tsx). The card itself
// (components/nextcloud-embed.tsx, with the PDF and Office viewers it
// reaches) loads only once a Nextcloud embed is on the page, so documents
// without one do not carry it in their bundle (scripts/quality-check.mjs).
import type { Locale } from "@/lib/i18n";

// Where a card is: the page (and record) in the app, or the link on a
// published page – the server checks that the embed is on it.
export type NextcloudContext = { pageId?: string; rowId?: string; shareToken?: string };

// Read-only documents and published pages (components/read-only-document.tsx):
// each stored card becomes the interactive one, once the card's module has
// loaded; until then the stored link shows. `published`: never loads on its own.
export function mountNextcloudEmbeds(root: ParentNode, locale: Locale, context: NextcloudContext, published: boolean): () => void {
  if (!root.querySelector("div.nextcloud-embed[data-nextcloud-embed]")) return () => {};
  let done = false;
  let unmount: (() => void) | null = null;
  import("./nextcloud-embed")
    .then((mod) => {
      if (!done) unmount = mod.mountNextcloudEmbeds(root, locale, context, published);
    })
    .catch(() => {});
  return () => {
    done = true;
    unmount?.();
  };
}
