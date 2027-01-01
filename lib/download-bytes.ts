// The bytes of an answer, and how much of them has arrived: for files the
// browser reads itself (PDF, 3D models, drawings). Written straight into one
// buffer of the announced size, so a large file is never held twice. Without
// a size (compressed on the way, or none announced) it just waits for all.
import { wholePercents, type Progress } from "./progress-fetch";

export async function downloadBytes(response: Response, onProgress?: (progress: Progress) => void): Promise<ArrayBuffer> {
  const total = response.headers.get("content-encoding") ? 0 : Number(response.headers.get("content-length")) || 0;
  if (!onProgress || !response.body || total <= 0) return await response.arrayBuffer();
  let bytes = new Uint8Array(total);
  const report = wholePercents(onProgress);
  const reader = response.body.getReader();
  let loaded = 0;
  report({ loaded, total });
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // More than announced.
    if (loaded + value.length > bytes.length) {
      const grown = new Uint8Array(Math.max(bytes.length * 2, loaded + value.length));
      grown.set(bytes.subarray(0, loaded));
      bytes = grown;
    }
    bytes.set(value, loaded);
    loaded += value.length;
    if (loaded <= total) report({ loaded, total });
  }
  return loaded === bytes.length ? bytes.buffer : bytes.slice(0, loaded).buffer;
}
