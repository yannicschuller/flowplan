// Pictures as they are shown (#804), drawn on the server with sharp for the
// exports (Word, EPUB, Markdown, PDF) and /api/files/<id>?crop=…: upright
// (EXIF orientation applied – Word and some readers ignore it), turned,
// mirrored and cut as the view says (lib/image-view.ts). The stored file
// is never changed; nothing drawn here is kept. Without sharp, or for a
// picture it cannot read, the answer is null and the caller uses the
// original.
import { isPlainView, pixelCrop, type ImageView } from "./image-view";
import { jpegInfo } from "./image-decode";

type Sharp = (typeof import("sharp"))["default"];
let loaded: Promise<Sharp | null> | null = null;
function sharpModule(): Promise<Sharp | null> {
  loaded ??= import("sharp").then(
    (m) => m.default ?? (m as unknown as Sharp),
    () => null,
  );
  return loaded;
}
// Larger pictures are not decoded (about 100 megapixels).
const MAX_INPUT_PIXELS = 100_000_000;
const RASTER = /^image\/(png|jpeg|gif|webp|avif)$/;
export const viewableMime = (mime: string) => RASTER.test(mime);

export type DrawnPicture = { bytes: Buffer; mime: "image/png" | "image/jpeg"; width: number; height: number };

// Whether a JPEG carries an orientation other than upright.
export function turnedJpeg(bytes: Uint8Array) {
  const info = bytes[0] === 0xff && bytes[1] === 0xd8 ? jpegInfo(bytes) : null;
  return !!info && info.orientation > 1 && info.orientation <= 8;
}

// The picture as the view shows it; JPEGs stay JPEGs, the rest becomes PNG
// (the first frame of an animation).
export async function drawImageView(bytes: Buffer, mime: string, view: ImageView): Promise<DrawnPicture | null> {
  if (!viewableMime(mime)) return null;
  const sharp = await sharpModule();
  if (!sharp) return null;
  try {
    // Upright, turned and mirrored first (sharp mirrors before it turns:
    // a mirroring after a quarter turn is the other axis before it).
    const quarter = view.rotate === 90 || view.rotate === 270;
    const flop = quarter ? view.flipV : view.flipH,
      flip = quarter ? view.flipH : view.flipV;
    let turned = sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, animated: false, failOn: "error" }).autoOrient();
    if (view.rotate) turned = turned.rotate(view.rotate);
    if (flop) turned = turned.flop();
    if (flip) turned = turned.flip();
    const { data, info } = await turned.raw().toBuffer({ resolveWithObject: true });
    // pixelCrop takes the size before the turn; the raw picture is turned.
    const crop = quarter ? pixelCrop(view, info.height, info.width) : pixelCrop(view, info.width, info.height);
    const cut = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).extract(crop);
    const jpeg = mime === "image/jpeg";
    const out = jpeg ? await cut.jpeg({ quality: 90 }).toBuffer() : await cut.png().toBuffer();
    return { bytes: out, mime: jpeg ? "image/jpeg" : "image/png", width: crop.width, height: crop.height };
  } catch {
    return null;
  }
}

// A file for an export: drawn when it has a view or an EXIF turn, else
// null (the original goes along unchanged).
export async function exportPicture(bytes: Buffer, mime: string, view: ImageView) {
  if (isPlainView(view) && !(mime === "image/jpeg" && turnedJpeg(bytes))) return null;
  return await drawImageView(bytes, mime, view);
}
