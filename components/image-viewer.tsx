"use client";
// The viewer of images and diagrams (components/expand-viewer.tsx, #1046),
// loaded on first use: the image tools of the editor (#240), comment
// attachments (#450), images of a Files property (#928) and a document's
// images and Mermaid diagrams (components/expand-host.tsx) open this one.
// Until its code is there the same frame stands in its place.
import { lazy, Suspense, useState } from "react";
import { loadView } from "./load-view";
import { ExpandViewerLoading } from "./expand-viewer-loading";
import { useT } from "./i18n";
import { imageItem, itemTitle, type ExpandItem } from "@/lib/expand-viewer";

const Viewer = lazy(() => loadView(() => import("./expand-viewer"), { viewer: true }));

export function ExpandViewer(props: { items: ExpandItem[]; index?: number; onClose: () => void; from?: Element | null }) {
  const t = useT();
  const [waited, setWaited] = useState(false);
  const title = itemTitle(props.items[props.index ?? 0] ?? props.items[0], t);
  return (
    <Suspense fallback={<ExpandViewerLoading title={title} from={props.from} onClose={props.onClose} onShown={setWaited} />}>
      <Viewer {...props} title={title} still={waited} />
    </Suspense>
  );
}

// One image alone (its alt text as its name; a view in its address's
// fragment, as a cover keeps it, is shown as in the page, #1139).
export function ImageViewer({ image, onClose, from }: { image: { src: string; alt: string }; onClose: () => void; from?: Element | null }) {
  return <ExpandViewer items={[imageItem(image)]} onClose={onClose} from={from} />;
}

// Several images to page through (the thumbnails of a Files cell, #1311),
// starting at `index`.
export function ImagesViewer({ images, index, onClose, from }: { images: { src: string; alt: string; mime?: string }[]; index: number; onClose: () => void; from?: Element | null }) {
  return <ExpandViewer items={images.map((image) => imageItem(image))} index={index} onClose={onClose} from={from} />;
}
