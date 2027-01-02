"use client";
// Click-to-load embeds (#1095) and Nextcloud embeds (#1274) as the editor's
// blocks, apart from their cards: pages to read come without the editor.
import { Suspense, lazy } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { ConsentEmbed } from "./consent-embed";
import { loadView } from "./load-view";
import type { NextcloudContext } from "./nextcloud-embed-lazy";

export function ConsentEmbedView({ node, selected }: NodeViewProps) {
  const { src, title, width } = node.attrs as { src: string; title: string; width: number };
  return (
    <NodeViewWrapper
      className={`consent-embed${selected ? " is-selected" : ""}`}
      data-consent-embed={src}
      style={width && width !== 100 ? { width: `${width}%` } : undefined}
      contentEditable={false}
    >
      <ConsentEmbed src={src} title={title} />
    </NodeViewWrapper>
  );
}

const NextcloudEmbed = lazy(() => loadView(() => import("./nextcloud-embed")));

// The block in the editor; `context` comes from the editor (its page and
// record). Until the card has loaded, the share link stands in its place.
export function nextcloudEmbedView(context: NextcloudContext) {
  return function NextcloudEmbedView({ node, selected }: NodeViewProps) {
    const { src, title, width } = node.attrs as { src: string; title: string; width: number };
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
          <NextcloudEmbed src={src} title={title} context={context} />
        </Suspense>
      </NodeViewWrapper>
    );
  };
}

