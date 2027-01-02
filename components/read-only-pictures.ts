"use client";
// Pictures of documents shown without the editor: each takes its final room
// while it loads, with its blurred picture behind it. On published pages the
// server wrote both into the HTML (lib/published-pictures.ts); in the app
// they are asked for, as in the editor.
import { thumbHashFromBase64, thumbHashToDataURL } from "@/lib/thumbhash";
import { whenPlaceholder } from "./image-placeholder";

const blurred = (hash: string) => {
  const bytes = thumbHashFromBase64(hash);
  try {
    return bytes ? thumbHashToDataURL(bytes) : undefined;
  } catch {
    return undefined;
  }
};

export function holdPictures(root: HTMLElement): () => void {
  const stops = Array.from(root.querySelectorAll<HTMLImageElement>("img"), (img) => {
    if (img.complete && img.naturalWidth) return () => {};
    const behind = (url: string) => Object.assign(img.style, { backgroundImage: `url("${url}")`, backgroundSize: "100% 100%", backgroundRepeat: "no-repeat" });
    let unsubscribe = () => {};
    // The room itself stays: the document may be set up again before the
    // picture is there (its pages or the language changed).
    const stop = () => {
      unsubscribe();
      img.removeEventListener("load", end);
      img.removeEventListener("error", end);
    };
    const end = () => {
      stop();
      // A width in per cent is the document's own, not the room's.
      if (!img.style.width.endsWith("%")) img.style.removeProperty("width");
      for (const name of ["aspect-ratio", "background-image", "background-size", "background-repeat"]) img.style.removeProperty(name);
    };
    img.addEventListener("load", end);
    img.addEventListener("error", end);
    const thumb = img.dataset.thumb;
    if (thumb) {
      const url = blurred(thumb);
      if (url) behind(url);
    } else if (!img.style.aspectRatio && !["crop", "rotate", "flip"].some((view) => view in img.dataset))
      unsubscribe = whenPlaceholder(img.getAttribute("src"), (entry) => {
        if (!img.getAttribute("width") && !img.style.width) img.style.width = `${entry.w}px`;
        img.style.aspectRatio = `auto ${entry.w} / ${entry.h}`;
        if (entry.url) behind(entry.url);
      });
    return stop;
  });
  return () => stops.forEach((stop) => stop());
}
