// sharp, loaded on first use (modules/files/image-view-render.ts, modules/whiteboards/link-pictures.ts),
// set up for a long-lived server process (#1054): no operation cache (by
// default up to 50 MB and 100 operations stay in native memory) and one
// libvips thread per picture instead of one per core – the pictures drawn
// here are single ones of a request, and fewer threads leave less memory
// spread over the allocator's arenas. Null without sharp (a build that
// left it out); callers then do without. Texts in SVG pictures get the
// fonts Flowplan ships (modules/platform/svg-fonts.ts).
import { setUpSvgFonts } from "./svg-fonts";

type Sharp = (typeof import("sharp"))["default"];
let loaded: Promise<Sharp | null> | null = null;

export function setUpSharp(sharp: { cache(enabled: false): void; concurrency(threads: number): void }) {
  try {
    sharp.cache(false);
    sharp.concurrency(1);
  } catch {}
}
async function loadSharp() {
  let m;
  try {
    m = await import("sharp");
  } catch {
    return null;
  }
  const sharp = m.default ?? m;
  setUpSharp(sharp);
  return sharp;
}
export function sharpModule(): Promise<Sharp | null> {
  if (!loaded) setUpSvgFonts();
  return (loaded ??= loadSharp());
}
