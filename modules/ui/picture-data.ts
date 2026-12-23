// Pictures as data in the browser: any picture of the page as a data URL (cut out of
// modules/whiteboards/ui/board-export.ts) and a blob as base64 (cut out of
// modules/notebooks/ui/ink/ink-image.ts), below the modules that draw, copy or ask about them.
const blobToData = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
const dataCache = new Map<string, Promise<string | null>>();
// A picture of another site as data, when the site allows reading it
// (CORS). The page's Content Security Policy lets images load from https
// but no fetch, so it goes through an image element and a canvas.
function corsData(href: string) {
  return new Promise<string | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.referrerPolicy = "no-referrer";
    let settled = false;
    const finish = (data: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(data);
    };
    const timer = setTimeout(() => finish(null), 6000);
    img.onerror = () => finish(null);
    img.onload = () => {
      if (settled) return;
      try {
        const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight, 1));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
        // Small pictures (icons) keep transparency, photos become JPEG.
        finish(canvas.width * canvas.height <= 256 * 256 ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", 0.88));
      } catch {
        finish(null);
      }
    };
    img.src = href;
  });
}
// Pictures as data: files of the workspace (same origin) with the
// session, pictures of other sites through CORS where allowed; null
// otherwise.
export function pictureData(href: string) {
  if (href.startsWith("data:")) return Promise.resolve(href);
  let known = dataCache.get(href);
  if (!known) {
    known = (async () => {
      try {
        const url = new URL(href, location.href);
        if (url.origin !== location.origin) return url.protocol === "https:" ? await corsData(url.href) : null;
        const response = await fetch(url, { credentials: "same-origin" });
        if (!response.ok) return null;
        return await blobToData(await response.blob());
      } catch {
        return null;
      }
    })();
    dataCache.set(href, known);
  }
  return known;
}

export async function blobBase64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
