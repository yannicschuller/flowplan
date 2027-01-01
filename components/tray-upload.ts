"use client";
// A file for a page whose place shows no progress of its own: the line at the
// window's corner does (UploadTray, components/upload-lines.tsx). Cancelled
// there, or by `stop` (the page is left), it rejects with UploadCancelled:
// nothing to report.
import { uploadFile } from "./upload-file";
import { trayUploads } from "./upload-lines";

export function trayUpload<T>(form: FormData, name = (form.get("file") as File).name, stop?: AbortSignal): Promise<T> {
  return trayUploads.run(name, (form.get("file") as File).size, async ({ signal, onProgress }) => {
    const control = new AbortController();
    const end = () => control.abort();
    const ends = [signal, ...(stop ? [stop] : [])];
    if (ends.some((s) => s.aborted)) end();
    for (const s of ends) s.addEventListener("abort", end, { once: true });
    try {
      return await uploadFile<T>(form, { signal: control.signal, onProgress });
    } finally {
      for (const s of ends) s.removeEventListener("abort", end);
    }
  });
}
