// The marketplace's pictures of a theme, made in the browser when it is
// published (modules/editor-kit/ui/marketplace.tsx PublishDialog, docs/specs/themes.md
// "Preview pictures"): each scene of modules/appearance/ui-theme-preview.ts as an SVG
// image painted onto a canvas and saved as PNG (WebP when a PNG would be
// larger than 1 MB). The SVG has no external references, so the canvas
// stays clean and no request leaves the page; the CSP allows data: images.
import { PREVIEW_SCENES, PREVIEW_SIZE, themePreviewSvg, type PreviewLabels, type PreviewScene } from "./ui-theme-preview";
import type { ThemeFile } from "./ui-theme";

const MAX_BYTES = 1024 * 1024;

async function svgToBlob(svg: string): Promise<Blob> {
  const image = new Image();
  image.decoding = "async";
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = PREVIEW_SIZE.width;
  canvas.height = PREVIEW_SIZE.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas");
  context.drawImage(image, 0, 0);
  const encode = (type: string, quality?: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  const png = await encode("image/png");
  if (png && png.size <= MAX_BYTES) return png;
  const webp = await encode("image/webp", 0.9);
  if (webp && webp.size <= MAX_BYTES && webp.type === "image/webp") return webp;
  const jpeg = await encode("image/jpeg", 0.85);
  if (jpeg && jpeg.size <= MAX_BYTES) return jpeg;
  throw new Error("too large");
}

export async function renderThemePreviews(theme: ThemeFile, labels: PreviewLabels, scenes: readonly PreviewScene[] = PREVIEW_SCENES): Promise<File[]> {
  const files: File[] = [];
  for (const scene of scenes) {
    const blob = await svgToBlob(themePreviewSvg(theme, scene, labels));
    const ext = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
    files.push(new File([blob], `theme-${scene}.${ext}`, { type: blob.type }));
  }
  return files;
}
