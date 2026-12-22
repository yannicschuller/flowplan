// Pictures as they are shown (#804), drawn on the server with sharp for the
// exports (Word, EPUB, Markdown, PDF) and /api/files/<id>?crop=…: upright
// (EXIF orientation applied – Word and some readers ignore it), turned,
// mirrored and cut as the view says (modules/shared/image-view.ts). The stored file
// is never changed; nothing drawn here is kept. Without sharp, or for a
// picture it cannot read, the answer is null and the caller uses the
// original.
import { isPlainView, pixelCrop, type ImageView } from "@/modules/shared/image-view";
import { jpegInfo } from "./image-decode";
import { sharpModule } from "@/modules/platform/sharp-module";

// Larger pictures are not decoded (about 100 megapixels), for a view asked
// for in a request (modules/files/file-response.ts) not beyond about 40.
const MAX_INPUT_PIXELS = 100_000_000;
export const MAX_REQUEST_VIEW_PIXELS = 40_000_000;
const RASTER = /^image\/(png|jpeg|gif|webp|avif)$/;
export const viewableMime = (mime: string) => RASTER.test(mime);

export type DrawnPicture = { bytes: Buffer; mime: "image/png" | "image/jpeg"; width: number; height: number };

// Whether a JPEG carries an orientation other than upright.
export function turnedJpeg(bytes: Uint8Array) {
  const info = bytes[0] === 0xff && bytes[1] === 0xd8 ? jpegInfo(bytes) : null;
  return !!info && info.orientation > 1 && info.orientation <= 8;
}

// The picture as the view shows it; JPEGs stay JPEGs, the rest becomes PNG
// (the first frame of an animation). One sharp pipeline: the picture is
// never held decoded as a whole beside its result. `maxPixels`: larger
// pictures are not drawn (null, the caller uses the original).
export async function drawImageView(bytes: Buffer, mime: string, view: ImageView, maxPixels = MAX_INPUT_PIXELS): Promise<DrawnPicture | null> {
  if (!viewableMime(mime)) return null;
  const sharp = await sharpModule();
  if (!sharp) return null;
  try {
    const quarter = view.rotate === 90 || view.rotate === 270;
    const flop = quarter ? view.flipV : view.flipH,
      flip = quarter ? view.flipH : view.flipV;
    let picture = sharp(bytes, { limitInputPixels: maxPixels, animated: false, failOn: "error" });
    const meta = await picture.metadata();
    const width = meta.autoOrient?.width ?? meta.width,
      height = meta.autoOrient?.height ?? meta.height;
    if (!width || !height || width * height > maxPixels) return null;
    // pixelCrop takes the upright size and cuts the turned, mirrored
    // picture. With a turn, sharp turns and mirrors before it cuts; without
    // one it cuts first and mirrors after, so the cut is mirrored back.
    const crop = pixelCrop(view, width, height);
    if (!view.rotate) {
      if (flop) crop.left = width - crop.left - crop.width;
      if (flip) crop.top = height - crop.top - crop.height;
    }
    picture = picture.autoOrient();
    if (view.rotate) picture = picture.rotate(view.rotate);
    if (flop) picture = picture.flop();
    if (flip) picture = picture.flip();
    picture = picture.extract(crop);
    const jpeg = mime === "image/jpeg";
    const out = jpeg ? await picture.jpeg({ quality: 90 }).toBuffer() : await picture.png().toBuffer();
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
