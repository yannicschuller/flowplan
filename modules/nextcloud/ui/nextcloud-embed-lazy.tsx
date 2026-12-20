"use client";
// The light part of Nextcloud embeds (#1274): the editor's node view and
// the mounting in read-only documents. The card itself
// (modules/nextcloud/ui/nextcloud-embed.tsx, with the PDF and Office viewers it
// reaches) loads only once a Nextcloud embed is on the page, so documents
// without one do not carry it in their bundle (scripts/quality-check.mjs).
import { z } from "zod";
import { Suspense, lazy } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { loadView } from "@/modules/ui/ui/view-fallback";
import type { Locale } from "@/modules/i18n/i18n";

import type { NextcloudContext } from "../nextcloud-consent";
export type { NextcloudContext } from "../nextcloud-consent";

const NextcloudEmbed = lazy(() => loadView(() => import("./nextcloud-embed")));

// The block in the editor; `context` comes from the editor (its page and
// record). Until the card has loaded, the share link stands in its place.
export function nextcloudEmbedView(context: NextcloudContext) {
  return function NextcloudEmbedView({ node, selected }: NodeViewProps) {
    const { src, title, width } = z.object({ src: z.string(), title: z.string().nullish(), width: z.number().nullish() }).parse(node.attrs);
    return (
      <NodeViewWrapper className={`consent-embed nextcloud-embed${selected ? " is-selected" : ""}`} data-nextcloud-embed={src} data-width={width && width !== 100 ? width : undefined} contentEditable={false}>
        <Suspense
          fallback={
            <div className="consent-embed-card nextcloud-embed-pending" aria-busy="true">
              <a className="consent-embed-url" href={src} target="_blank" rel="noopener noreferrer">
                {title || src.replace(/^https:\/\//, "")}
              </a>
            </div>
          }
        >
          <NextcloudEmbed src={src} title={title ?? undefined} context={context} />
        </Suspense>
      </NodeViewWrapper>
    );
  };
}

// Read-only documents and published pages (modules/documents/ui/read-only-document.tsx):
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
    .catch((error) => { if (!done) console.error("Nextcloud embed failed to load", error); });
  return () => {
    done = true;
    unmount?.();
  };
}
