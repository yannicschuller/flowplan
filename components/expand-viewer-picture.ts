"use client";
// How a picture arrives in the viewer (components/expand-viewer.tsx). The
// file itself can take seconds: until it is there, its frame stands in its
// final size and place – the size comes from the file's first bytes, or from
// the server's placeholder, whichever is sooner – and shows the server's
// small version (lib/small-picture-address.ts), which a list mostly has
// loaded already, over the blurred placeholder. A picture the page shows
// anyway is there at once and asks for neither.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { markedAddress } from "./file-content";
import { usePlaceholder } from "./image-placeholder";
import { smallPictureUrl } from "@/lib/small-picture-address";
import { svgOfDataUrl, svgSize, type ExpandItem, type Size } from "@/lib/expand-viewer";

const addressOf = (item: ExpandItem) => (item.kind === "image" ? item.src : item.url);
// Of a file with a new version since this page was opened, the new one.
const smallOf = (item: ExpandItem) => {
  if (item.kind !== "image") return null;
  const small = smallPictureUrl(item.src, 480, item.alt);
  return small === item.src ? null : markedAddress(small);
};
const canLoad = () => typeof Image === "function";

export type PicturePhase = "waiting" | "loaded" | "failed";

export function usePictureLoad(item: ExpandItem, picture: RefObject<HTMLImageElement | null>) {
  const address = addressOf(item);
  // Each for the address it was found for: the next picture starts anew.
  const [done, setDone] = useState<{ address: string; phase: PicturePhase } | null>(null);
  const [natural, setNatural] = useState<{ address: string; size: Size } | null>(null);
  const [preview, setPreview] = useState<{ address: string; url: string; size: Size } | null>(null);
  // The picture that was not there at once.
  const [late, setLate] = useState("");
  const [attempt, setAttempt] = useState(0);
  const phase = done?.address === address ? done.phase : "waiting";
  const coming = late === address && phase !== "loaded";

  const take = useCallback(
    (size: Size) => setNatural((now) => (now?.address === address && now.size.width === size.width && now.size.height === size.height ? now : { address, size })),
    [address],
  );
  const onLoad = useCallback(() => {
    const img = picture.current;
    if (!img) return;
    const own = item.kind === "diagram" ? svgSize(svgOfDataUrl(item.url)) : null;
    take(own ?? { width: img.naturalWidth || 600, height: img.naturalHeight || 400 });
    const ready = () => void (picture.current === img && setDone({ address, phase: "loaded" }));
    // What stands in for it goes only once it can be painted.
    if (coming && typeof img.decode === "function") img.decode().then(ready, ready);
    else ready();
  }, [item, address, coming, take, picture]);
  const onError = useCallback(() => setDone({ address, phase: "failed" }), [address]);
  const retry = useCallback(() => {
    setDone(null);
    setAttempt((n) => n + 1);
  }, []);

  useLayoutEffect(() => {
    const img = picture.current;
    if (phase !== "waiting" || late === address) return;
    if (img?.complete && img.naturalWidth) onLoad();
    else setLate(address);
  }, [address, late, phase, onLoad, picture]);

  // The size, as soon as the first bytes of the file tell it.
  useEffect(() => {
    if (!coming || phase !== "waiting" || item.kind !== "image") return;
    let frame = requestAnimationFrame(function look() {
      const img = picture.current;
      if (img?.naturalWidth && img.naturalHeight) take({ width: img.naturalWidth, height: img.naturalHeight });
      else frame = requestAnimationFrame(look);
    });
    return () => cancelAnimationFrame(frame);
  }, [coming, phase, item, attempt, take, picture]);

  const small = coming ? smallOf(item) : null;
  useEffect(() => {
    if (!small || !canLoad()) return;
    const image = new Image();
    image.onload = () => setPreview({ address, url: small, size: { width: image.naturalWidth, height: image.naturalHeight } });
    image.src = small;
    return () => void (image.onload = null);
  }, [small, address, attempt]);

  // Only for a file as it is: a version or a cut of it has another size.
  const hint = usePlaceholder(coming && item.kind === "image" && !item.src.includes("?") ? item.src : null);
  const own = natural?.address === address ? natural.size : null;
  const stand = coming && preview?.address === address ? preview : null;
  const size = useMemo<Size | null>(
    () => own ?? (hint ? { width: hint.w, height: hint.h } : phase === "failed" && stand ? stand.size : null),
    [own, hint, phase, stand],
  );
  const behind = coming ? [stand?.url, hint?.url].filter((url) => !!url) : [];
  return {
    phase,
    size,
    // The CSS background that stands in for the picture; it stays when the
    // file does not come.
    background: behind.length ? behind.map((url) => `url("${url}")`).join(", ") : undefined,
    attempt,
    retry,
    onLoad,
    onError,
  };
}

// The neighbours of the picture shown, once that one is there: the small
// version of both, and the one that comes next as a whole (not where the
// device asks to save data).
export function useNextPictures(items: ExpandItem[], index: number, ready: boolean) {
  // Held, so the browser keeps them for the viewer.
  const held = useRef(new Map<string, HTMLImageElement>());
  const last = useRef(index);
  useEffect(() => {
    if (!ready || items.length < 2 || !canLoad()) return;
    const step = index < last.current ? -1 : 1;
    last.current = index;
    const saving = !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    const wanted = new Set<string>();
    const want = (item: ExpandItem | undefined, whole: boolean) => {
      // Only this server's files.
      if (item?.kind !== "image" || !item.src.startsWith("/api/")) return;
      const small = smallOf(item);
      if (small) wanted.add(small);
      if (whole && !saving) wanted.add(markedAddress(item.src));
    };
    want(items[index + step], true);
    want(items[index - step], false);
    for (const address of wanted) {
      if (held.current.has(address)) continue;
      const image = new Image();
      image.src = address;
      held.current.set(address, image);
    }
    for (const address of held.current.keys()) if (!wanted.has(address) && address !== markedAddress(addressOf(items[index]))) held.current.delete(address);
  }, [items, index, ready]);
  useEffect(() => {
    const images = held.current;
    return () => {
      // Closed: what has not arrived is not needed.
      for (const image of images.values()) if (!image.complete) image.src = "";
      images.clear();
    };
  }, []);
}
