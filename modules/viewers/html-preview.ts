// The HTML preview (#398): the bytes of an uploaded .html/.htm file as a
// page that can show but never do anything – unless the viewer asks for its
// scripts (?scripts=1, see below). The app frames it in an
// <iframe sandbox=""> (modules/viewers/ui/html-viewer-dialog.tsx); the response's
// own policy sandboxes it as well, so the address opened directly is just
// as inert: no scripts, no forms, no popups, no navigating the app, and
// nothing loaded from anywhere – only pictures and fonts inside the file
// (data:) and its own styles. Who may see it is decided by the caller
// with the download's own checks (modules/files/file-access.ts, modules/publishing/publication.ts).
import { HttpError } from "@/modules/platform/http-error";
import { HTML_PREVIEW_LIMIT, HTML_PREVIEW_REMEMBERED_HEADER, HTML_PREVIEW_SCRIPTS_HEADER, isHtmlName } from "@/modules/files/html-files";
import { PREVIEW_HEADERS, previewLimit, readStored } from "./stored-preview";

// FLOWPLAN_HTML_PREVIEW_MB (#398), default 5 MB.
export const htmlPreviewLimit = (raw = process.env.FLOWPLAN_HTML_PREVIEW_MB) => previewLimit(raw, HTML_PREVIEW_LIMIT);

// Only files named .html/.htm, stored as a download (as every HTML upload
// is) – never a picture or a PDF that happens to be named so.
export function requireHtmlFile(file: { name: string; mime: string }) {
  if (!isHtmlName(file.name) || !/^(application\/octet-stream|text\/html)$/.test(file.mime)) throw new HttpError(415, "Keine HTML-Datei.");
}

export const HTML_PREVIEW_CSP =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox";

// "Run scripts" (#398), per opening of the viewer: the frame becomes
// <iframe sandbox="allow-scripts"> and loads the preview with ?scripts=1
// (honoured only for a frame, Sec-Fetch-Dest: iframe), whose policy lets the file's own inline scripts run and nothing else –
// no script from elsewhere, no request of any kind (connect-src, images
// only data:/blob:), no forms. The sandbox keeps the page's origin opaque
// (never allow-same-origin): no access to the app, its cookies or storage,
// no popups, no navigating the app, no dialogs.
export const HTML_PREVIEW_SCRIPTS_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts";
// The frame's sandbox tokens with scripts on – exactly this one.
export const HTML_PREVIEW_SCRIPTS_SANDBOX = "allow-scripts";

// FLOWPLAN_HTML_PREVIEW_SCRIPTS: on unless 0/false/off. Off, the viewer
// shows no button (it learns so from HTML_PREVIEW_SCRIPTS_HEADER on its HEAD
// request) and ?scripts=1 is ignored: the page comes with the scriptless
// policy, as shown by default.
export function htmlPreviewScriptsAllowed(raw = process.env.FLOWPLAN_HTML_PREVIEW_SCRIPTS) {
  return !/^(0|false|off|no)$/i.test((raw ?? "").trim());
}

// The character set to declare: a byte order mark, else a <meta charset>
// (or http-equiv Content-Type) in the first 1024 bytes the browser's
// decoder knows, else UTF-8. The bytes themselves are sent unchanged.
export function htmlCharset(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return "utf-8";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  const head = Buffer.from(bytes.subarray(0, 1024)).toString("latin1");
  const label = /<meta\b[^>]*?\bcharset\s*=\s*["']?\s*([A-Za-z0-9._:-]{1,40})/i.exec(head)?.[1];
  if (label)
    try {
      const encoding = new TextDecoder(label).encoding;
      // As browsers do: a page cannot claim UTF-16 from inside itself, and
      // the "replacement" encodings would show nothing.
      if (!/^utf-16|^replacement$/.test(encoding)) return encoding;
    } catch {
      // An unknown name: UTF-8.
    }
  return "utf-8";
}

export async function htmlPreviewResponse(
  req: Request,
  file: { id: string; name: string; mime: string; content_key?: string | null },
  // "Bei dieser Datei immer zulassen" (#425, html-scripts-trust.ts): only the
  // signed-in route passes it, asked on HEAD while scripts are allowed.
  // Without the header (shared links, published pages) the viewer offers no
  // box: guests decide per opening.
  remembered?: () => Promise<boolean>,
) {
  requireHtmlFile(file);
  return await readStored(file, htmlPreviewLimit(), async (handle, { size }) => {
    // HEAD (the viewer asks before it frames the page) reads only as much
    // as the character set needs.
    const head = req.method === "HEAD";
    const bytes = head ? (await handle.read(Buffer.alloc(1024), 0, 1024, 0)).buffer.subarray(0, Math.min(size, 1024)) : await handle.readFile();
    const allowed = htmlPreviewScriptsAllowed();
    // Scripts only inside the viewer's frame: opened as a page of its own
    // (a link, a new window, an app's main view) the file gets the
    // scriptless policy, ?scripts=1 or not. Browsers send Sec-Fetch-Dest
    // themselves; a request without it counts as not framed.
    const scripts = allowed && new URL(req.url).searchParams.get("scripts") === "1" && req.headers.get("sec-fetch-dest") === "iframe";
    const remember: Record<string, string> = allowed && head && remembered ? { [HTML_PREVIEW_REMEMBERED_HEADER]: (await remembered()) ? "yes" : "no" } : {};
    return new Response(head ? null : new Uint8Array(bytes), {
      headers: {
        "Content-Type": `text/html; charset=${htmlCharset(bytes)}`,
        "Content-Length": String(head ? size : bytes.length),
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "Content-Security-Policy": scripts ? HTML_PREVIEW_SCRIPTS_CSP : HTML_PREVIEW_CSP,
        [HTML_PREVIEW_SCRIPTS_HEADER]: allowed ? "allowed" : "off",
        ...remember,
        ...PREVIEW_HEADERS,
        "Cross-Origin-Resource-Policy": "same-origin",
        "Referrer-Policy": "no-referrer",
      },
    });
  });
}
