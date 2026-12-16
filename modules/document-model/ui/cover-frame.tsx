"use client";
// A cover (page, record): a colour or an image filling the box; uploaded
// images show their blurred placeholder until they have faded in
// (modules/files/ui/image-placeholder.ts). A cropped or turned cover (#804: the
// view in the address's fragment, modules/shared/image-view.ts) fills the box the
// same way, cut and turned in the browser.
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useRef, useState, type ReactNode } from "react";
import { useImagePlaceholder } from "@/modules/files/ui/image-placeholder";
import { isPlainView, splitViewSource, viewQuery, type ImageView } from "@/modules/shared/image-view";
import { showView } from "@/modules/files/image-view-dom";

// The vertical position ("50% 30%" → 30).
const coverY = (position?: string) => Number(/\s(\d+(?:\.\d+)?)%\s*$/.exec(position || "")?.[1] ?? 50);

export function CoverView({ src, view, position, alt = "", lazy = false }: { src: string; view: ImageView; position?: string; alt?: string; lazy?: boolean }) {
  const outer = useRef<HTMLSpanElement>(null),
    box = useRef<HTMLSpanElement>(null),
    img = useRef<HTMLImageElement>(null);
  // The view by its text: a new object with the same view changes nothing.
  const [shown, setShown] = useState({ src, view });
  if (shown.src !== src || viewQuery(shown.view) !== viewQuery(view)) setShown({ src, view });
  useSubscription(() => {
    if (!box.current || !img.current) return () => {};
    return showView(box.current, img.current, shown.view);
  }, [shown]);
  const y = coverY(position);
  useLayoutSync(() => {
    outer.current?.style.setProperty("--fp-cover-y", String(y));
  }, [y]);
  return (
    <span ref={outer} className="fp-cover-view @container-size block relative w-full h-full overflow-hidden">
      <span ref={box}>
        <img ref={img} src={src} alt={alt} loading={lazy ? "lazy" : undefined} />
      </span>
    </span>
  );
}

export function CoverFrame({
  className,
  cover,
  image,
  alt = "",
  position,
  lazy = false,
  children,
}: {
  className: string;
  /** A colour ("#rrggbb") or an image URL (with its view, #804). */
  cover: string;
  /** Whether `cover` is an image to show. */
  image: boolean;
  alt?: string;
  /** object-position of the image. */
  position?: string;
  /** Loaded when it comes near the screen (the cards of an overview, #858). */
  lazy?: boolean;
  children?: ReactNode;
}) {
  const { src, view } = image ? splitViewSource(cover) : { src: cover, view: null };
  const viewed = !!view && !isPlainView(view);
  const placeholder = useImagePlaceholder(image && !viewed ? src : null, { position });
  return (
    <div className={className} style={cover.startsWith("#") ? { background: cover } : placeholder.frameStyle}>
      {image &&
        (viewed ? (
          <CoverView src={src} view={view} position={position} alt={alt} lazy={lazy} />
        ) : (
          <img src={src} alt={alt} loading={lazy ? "lazy" : undefined} style={position ? { objectPosition: position } : undefined} {...placeholder.imgProps} />
        ))}
      {children}
    </div>
  );
}
