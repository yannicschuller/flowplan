// A picture as it goes into the document: at most as large as a page needs,
// so that a photo from a phone does not make the file (and what is sent to
// the others) many megabytes.
const PIXELS = 2000,
  WIDTH = 600,
  KEEP_BYTES = 1_000_000;
const read = (blob: Blob) =>
  new Promise<string>((done, failed) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => failed(reader.error);
    reader.readAsDataURL(blob);
  });
export async function pictureFor(file: File) {
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  const shown = Math.min(1, WIDTH / width);
  const size = { width: Math.round(width * shown), height: Math.round(height * shown) };
  const alt = file.name.replace(/\.[^.]+$/, "");
  // Word shows PNG, JPEG and GIF everywhere, the newer ones not.
  if (/^image\/(png|jpeg|gif)$/.test(file.type) && file.size <= KEEP_BYTES) return { src: await read(file), alt, size };
  const scale = Math.min(1, PIXELS / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, file.type === "image/jpeg" ? "image/jpeg" : "image/png", 0.88));
  if (!blob) throw new Error("picture");
  return { src: await read(blob), alt, size };
}
