"use client";
// A file for a page whose place shows no progress of its own: the line at the
// window's corner does (UploadTray, components/upload-lines.tsx). Cancelled
// there it rejects with UploadCancelled: nothing to report.
import { uploadFile } from "./upload-file";
import { trayUploads } from "./upload-lines";

export function trayUpload<T>(form: FormData, name = (form.get("file") as File).name): Promise<T> {
  return trayUploads.run(name, (form.get("file") as File).size, (watch) => uploadFile<T>(form, watch));
}
