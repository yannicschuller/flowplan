// HTML files (#398): an uploaded .html/.htm file opens in a sandboxed
// preview (modules/viewers/ui/html-viewer.tsx) – no scripts (unless run on
// request, isolated), no forms, nothing loaded from elsewhere. Shared by the browser and the server
// (modules/viewers/html-preview.ts); nothing here reads a file.
import { fileSubAddress } from "@/modules/shared/file-address";

// Larger files are only downloaded. The default; FLOWPLAN_HTML_PREVIEW_MB
// changes it on the server (modules/viewers/html-preview.ts htmlPreviewLimit()).
export const HTML_PREVIEW_LIMIT = 5 * 1024 * 1024;

// By the name only: HTML uploads are stored as plain downloads
// (modules/files/upload-safety.ts never keeps a type a browser would render).
export const isHtmlName = (name: string) => /\.html?$/i.test(name.trim());

// The preview's address next to a file's own (/api/files/<id> and the
// published /api/share/<token>/files/<id>); `scripts`: with the file's own
// scripts running (modules/viewers/html-preview.ts HTML_PREVIEW_SCRIPTS_CSP).
export const htmlPreviewUrl = (src: string, scripts = false) => fileSubAddress(src, `/html${scripts ? "?scripts=1" : ""}`);

// What the preview's HEAD answer tells the viewer: whether scripts may run
// on this instance ("allowed" or "off"), and, on the signed-in route only,
// whether the person remembered this file with its content ("yes" or "no").
export const HTML_PREVIEW_SCRIPTS_HEADER = "X-Flowplan-Preview-Scripts";
export const HTML_PREVIEW_REMEMBERED_HEADER = "X-Flowplan-Preview-Remembered";
