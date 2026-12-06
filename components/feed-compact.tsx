"use client";
// The compact content of a feed record (#939): the record's document,
// rendered read-only like "Full", cut to a fixed height
// (--feed-compact-height in app/globals.css) with a fade at the bottom and
// "Show full content" below – both only when the document is taller. With a
// placeholder (the plain-text excerpt) the document is only drawn once the
// record comes near the screen, so a long feed does not draw every document
// (diagrams, code highlighting, math) at once.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "./i18n";
import { contentClipped } from "@/lib/database-feed";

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
  const [loaded, setLoaded] = useState(!placeholder),
    [expanded, setExpanded] = useState(false),
    [clipped, setClipped] = useState(false);
  // Drawn once the record comes near the screen (and kept then).
  useEffect(() => {
    if (loaded) return;
    const element = box.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setLoaded(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setLoaded(true);
      },
      { rootMargin: LOAD_MARGIN },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [loaded]);
  // Taller than the box? Measured again whenever the content changes size
  // (pictures, diagrams and highlighted code arrive later).
  useLayoutEffect(() => {
    const outer = box.current,
      inner = content.current;
    if (!outer || !inner) return;
    const measure = () => setClipped(contentClipped(inner.offsetHeight, outer.clientHeight));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(inner);
    return () => observer.disconnect();
  }, [loaded, expanded]);
  return (
    <>
      <div
        ref={box}
        className={`feed-compact${expanded ? " expanded" : ""}${clipped && !expanded ? " clipped" : ""}`}
        data-loaded={loaded ? "true" : undefined}
      >
        <div ref={content} className="feed-compact-content">
          {loaded ? children : placeholder}
        </div>
      </div>
      {(clipped || expanded) && (
        <button
          className="feed-expand"
          onClick={() => {
            setLoaded(true);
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
