"use client";
// Pictures for the AI (#1536, modules/editor-kit/ui/ai-picture.tsx), made in the
// browser from what is shown: an image of a document cropped and turned as
// on the page, and any picture brought within the limits of the request.
// Drawing it anew leaves the file's metadata (place, camera) behind.
import { PICTURE_LIMITS } from "@/modules/shared/picture-shared";
import { orientedSize, viewSize, type ImageView } from "@/modules/shared/image-view";
import { pictureData } from "@/modules/ui/picture-data";

const canvasBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

function canvasOf(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas");
  // Transparent pictures are read on white, as on paper.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  return { canvas, context };
}

// PNG where it fits (sharp lines), else JPEG, smaller until it does.
async function encode(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const png = await canvasBlob(canvas, "image/png");
  if (png && png.size <= PICTURE_LIMITS.bytes) return png;
  for (const quality of [0.88, 0.75, 0.6, 0.4]) {
    const jpeg = await canvasBlob(canvas, "image/jpeg", quality);
    if (jpeg && jpeg.size <= PICTURE_LIMITS.bytes) return jpeg;
  }
  return null;
}

async function load(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

// A picture drawn by the board or the ink, within the limits.
export async function fitPicture(blob: Blob): Promise<Blob | null> {
  const url = URL.createObjectURL(blob);
  try {
    const image = await load(url);
    const scale = Math.min(1, PICTURE_LIMITS.sendSide / Math.max(image.naturalWidth, image.naturalHeight, 1));
    if (scale === 1 && blob.type === "image/png" && blob.size <= PICTURE_LIMITS.bytes) return blob;
    const { canvas, context } = canvasOf(image.naturalWidth * scale, image.naturalHeight * scale);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await encode(canvas);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// An image of a document as it is shown. Null when the browser may not read
// it (a picture of another website that does not allow it).
export async function documentPicture(src: string, view: ImageView): Promise<Blob | null> {
  const data = await pictureData(src);
  if (!data) return null;
  const image = await load(data);
  // An SVG without a size of its own.
  const width = image.naturalWidth || 1024,
    height = image.naturalHeight || 1024;
  const shown = viewSize(width, height, view);
  const scale = Math.min(1, PICTURE_LIMITS.sendSide / Math.max(shown.width, shown.height, 1));
  const { canvas, context } = canvasOf(shown.width * scale, shown.height * scale);
  const turned = orientedSize(width, height, view.rotate);
  const crop = view.crop || { x: 0, y: 0, w: 1, h: 1 };
  // The turned picture's centre, then turned and mirrored about it (as
  // viewPlacement in modules/shared/image-view.ts does with CSS: mirrored as shown).
  context.scale(scale, scale);
  context.translate(turned.width * (0.5 - crop.x), turned.height * (0.5 - crop.y));
  context.scale(view.flipH ? -1 : 1, view.flipV ? -1 : 1);
  context.rotate((view.rotate * Math.PI) / 180);
  context.drawImage(image, -width / 2, -height / 2, width, height);
  return await encode(canvas);
}
