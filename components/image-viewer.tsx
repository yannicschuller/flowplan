"use client";
// The viewer of images and diagrams (components/expand-viewer.tsx, #1046),
// loaded on first use: the image tools of the editor (#240), comment
// attachments (#450), images of a Files property (#928) and a document's
// images and Mermaid diagrams (components/expand-host.tsx) open this one.
import { lazy, Suspense } from "react";
import type { ExpandItem } from "@/lib/expand-viewer";

const Viewer = lazy(() => import("./expand-viewer"));

export function ExpandViewer(props: { items: ExpandItem[]; index?: number; onClose: () => void; from?: Element | null }) {
  return (
    <Suspense fallback={null}>
      <Viewer {...props} />
    </Suspense>
  );
}

// One image alone (its alt text as its name).
export function ImageViewer({ image, onClose, from }: { image: { src: string; alt: string }; onClose: () => void; from?: Element | null }) {
  return <ExpandViewer items={[{ kind: "image", src: image.src, alt: image.alt, title: image.alt }]} onClose={onClose} from={from} />;
}
