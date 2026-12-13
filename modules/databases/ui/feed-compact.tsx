"use client";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useNearOnce } from "@/modules/ui/ui/observer-effects";
// The compact content of a feed record (#939): the record's document,
// rendered read-only like "Full", cut to a fixed height
// (--feed-compact-height in app/globals.css) with a fade at the bottom and
// "Show full content" below – both only when the document is taller. With a
// placeholder (the plain-text excerpt) the document is only drawn once the
// record comes near the screen, so a long feed does not draw every document
// (diagrams, code highlighting, math) at once.
import { useRef, useState, type ReactNode } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { contentClipped } from "@/modules/database-model/database-feed";

// How far ahead of the screen a record's document is drawn.
const LOAD_MARGIN = "400px 0px";

export function FeedCompact({
  children,
  placeholder,
}: {
  // The document (a ReadOnlyDocument).
  children: ReactNode;
  // Shown until the record comes into view; without one the document is
  // drawn right away (published pages, rendered on the server).
  placeholder?: ReactNode;
}) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null),
    content = useRef<HTMLDivElement>(null);
  const [requested, setRequested] = useState(!placeholder),
    [expanded, setExpanded] = useState(false),
    [clippedContent, setClippedContent] = useState<"placeholder" | "document" | null>(null);
  // Drawn once the record comes near the screen (and kept then).
  const near = useNearOnce(box, { rootMargin: LOAD_MARGIN, initiallyNear: requested, fallback: "show" });
  const loaded = requested || near;
  const visibleContent = loaded ? "document" : "placeholder";
  const clipped = clippedContent === visibleContent;
  // Taller than the box? Measured again whenever the content changes size
  // (pictures, diagrams and highlighted code arrive later).
  useLayoutSync(() => {
    const outer = box.current,
      inner = content.current;
    if (!outer || !inner || expanded) return;
    const measure = () => setClippedContent(contentClipped(inner.offsetHeight, outer.clientHeight) ? visibleContent : null);
    measure();
    if (!globalThis.ResizeObserver) return;
    const observer = new ResizeObserver(measure);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [visibleContent, expanded]);
  return (
    <>
      <div
        ref={box}
        className={`feed-compact${expanded ? " expanded" : ""}${clipped && !expanded ? " clipped" : ""}`}
        data-loaded={loaded ? "true" : undefined}
      >
        <div ref={content} className="feed-compact-content flow-root">
          {loaded ? children : placeholder}
        </div>
      </div>
      {(clipped || expanded) && (
        <button
          className="feed-expand p-[theme(--spacing-fixed-6)_0]"
          onClick={() => {
            setRequested(true);
            setExpanded((v) => !v);
          }}
          aria-expanded={expanded}
        >
          {expanded
            ? t("Inhaltsvorschau anzeigen", "Show content preview")
            : t("Vollständigen Inhalt anzeigen", "Show full content")}
        </button>
      )}
    </>
  );
}
