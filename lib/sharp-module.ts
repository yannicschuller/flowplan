// sharp, loaded on first use (lib/image-view-render.ts, lib/link-pictures.ts),
// set up for a long-lived server process (#1054): no operation cache (by
// default up to 50 MB and 100 operations stay in native memory) and one
// libvips thread per picture instead of one per core – the pictures drawn
// here are single ones of a request, and fewer threads leave less memory
// spread over the allocator's arenas. Null without sharp (a build that
// left it out); callers then do without. Texts in SVG pictures get the
// fonts Flowplan ships (lib/svg-fonts.ts).
import { setUpSvgFonts } from "./svg-fonts";

type Sharp = (typeof import("sharp"))["default"];
let loaded: Promise<Sharp | null> | null = null;

export function setUpSharp(sharp: Pick<Sharp, "cache" | "concurrency">) {
  try {
    sharp.cache(false);
    sharp.concurrency(1);
  } catch {}
}
export function sharpModule(): Promise<Sharp | null> {
  if (!loaded) setUpSvgFonts();
  loaded ??= import("sharp").then(
    (m) => {
      const sharp = m.default ?? (m as unknown as Sharp);
      setUpSharp(sharp);
      return sharp;
    },
    () => null,
  );
  return loaded;
}
