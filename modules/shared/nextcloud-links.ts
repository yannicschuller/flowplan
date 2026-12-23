import { z } from "zod";
// Nextcloud share links (#1274, #1095): which addresses are public share
// links of a Nextcloud server the administrators listed (Settings →
// Instance → Extensions & domains, instance setting nextcloudServers), and
// the one form a document stores them in. Runs in the browser (recognising
// a pasted link, the card) and on the server (the document cleaning, the
// fetch in modules/nextcloud/nextcloud.ts); no Node modules here.
//
// A server is an HTTPS origin, optionally with the path of an install under
// a subpath: "https://cloud.example.org" or "https://example.org/nextcloud".
// A share link on it is <server>/s/<token> or <server>/index.php/s/<token>,
// also with /download, and with ?path=<folder>&files=<name> (or ?dir=…) for
// one file inside a shared folder.

export const MAX_NEXTCLOUD_SERVERS = 20;
// A share token: Nextcloud's are 15 letters and digits; custom tokens
// (Nextcloud 31) may be longer and carry "-" or "_".
const TOKEN = /^[A-Za-z0-9_-]{4,64}$/;
const HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
// Path segments of a subpath install: plain characters only.
const PREFIX_SEGMENT = /^[A-Za-z0-9._~-]{1,64}$/;

// encodeURIComponent, with ! ' ( ) * encoded too: a stored address has only
// letters, digits, . _ ~ - and %XX after its path.
const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

// A server as the administrators may list it, normalised ("https://host[:port][/prefix]"),
// or null. Only the shape: modules/nextcloud/nextcloud.ts adds the check of internal addresses.
export function nextcloudServerOf(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
  const host = url.hostname.toLowerCase();
  // Host names and IPv4 addresses; no IPv6 literals.
  if (host.startsWith("[") || !HOST.test(host)) return null;
  const segments = url.pathname.split("/").filter(Boolean);
  // Pasted with the address of a page: only the install's path stays.
  const at = segments.findIndex((s) => s === "index.php" || s === "s" || s === "apps" || s === "remote.php" || s === "public.php");
  const prefix = at === -1 ? segments : segments.slice(0, at);
  if (prefix.length > 4 || !prefix.every((s) => PREFIX_SEGMENT.test(s) && s !== "." && s !== "..")) return null;
  return `${url.origin}${prefix.length ? `/${prefix.join("/")}` : ""}`;
}

// The listed servers, normalised, without repeats; entries that are not
// servers are dropped (read leniently: a stored list never voids the rest).
const serverText = z.string();
export function nextcloudServersOf(value: Parameters<typeof serverText.safeParse>[0]): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const entry of value) {
    const text = serverText.safeParse(entry);
    const server = text.success ? nextcloudServerOf(text.data) : null;
    if (server && !out.includes(server)) out.push(server);
    if (out.length >= MAX_NEXTCLOUD_SERVERS) break;
  }
  return out;
}

export type NextcloudShare = {
  // The stored address: <server>[/index.php]/s/<token>[?path=…&files=…].
  url: string;
  server: string;
  token: string;
  // The folder inside a shared folder ("/" or "/a/b") and the file in it;
  // both "" for the shared file or folder itself.
  path: string;
  file: string;
};

// A folder inside the share: "/", "/a/b"; never "." or "..".
function folderOf(raw: string | null) {
  const parts = (raw || "").split("/").filter(Boolean);
  if (parts.some((p) => p === "." || p === ".." || p.length > 255 || /[\0\\]/.test(p))) return null;
  return `/${parts.join("/")}`;
}
// One file name (not a list: Nextcloud's "files" may be a JSON array).
function fileOf(raw: string | null) {
  const name = (raw || "").trim();
  if (!name || name.length > 255 || name === "." || name === ".." || /[/\\\0]/.test(name) || /^\[.*\]$/.test(name)) return null;
  return name;
}

function canonical(server: string, index: boolean, token: string, path: string, file: string) {
  return `${server}${index ? "/index.php" : ""}/s/${token}${file ? `?path=${encode(path)}&files=${encode(file)}` : ""}`;
}

// A pasted or stored address as a share link of one of `servers`, or null.
export function nextcloudShareOf(raw: string, servers: readonly string[]): NextcloudShare | null {
  if (!servers.length) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  for (const server of servers) {
    const base = new URL(server);
    if (url.origin !== base.origin) continue;
    const prefix = base.pathname.replace(/\/$/, "");
    if (prefix && !url.pathname.startsWith(`${prefix}/`)) continue;
    const m = /^\/(index\.php\/)?s\/([^/]+)(\/download)?\/?$/.exec(url.pathname.slice(prefix.length));
    if (!m || !TOKEN.test(m[2])) continue;
    const files = url.searchParams.getAll("files");
    let path = "",
      file = "";
    if (files.length) {
      const name = files.length === 1 ? fileOf(files[0]) : null;
      const folder = folderOf(url.searchParams.get("path") ?? url.searchParams.get("dir"));
      if (!name || folder === null) return null;
      path = folder;
      file = name;
    }
    const share = { server, token: m[2], path, file };
    return { ...share, url: canonical(server, !!m[1], m[2], path, file) };
  }
  return null;
}

// Whether an address has the shape of a stored share link, whatever the
// listed servers are (the document cleaning keeps such cards; whether one
// loads is decided when someone clicks Load).
const STORED = /^https:\/\/[a-z0-9.-]{1,253}(?::\d{1,5})?(?:\/[A-Za-z0-9._~-]{1,64}){0,4}\/(?:index\.php\/)?s\/[A-Za-z0-9_-]{4,64}(?:\?path=[A-Za-z0-9._~%-]{0,2000}&files=[A-Za-z0-9._~%-]{1,800})?$/;
export function storedNextcloudShare(src: string): NextcloudShare | null {
  if (!STORED.test(src)) return null;
  // The server: the address up to "/index.php" or "/s/".
  const server = nextcloudServerOf(src.split("?")[0]);
  // Exactly the canonical form: parsed again and written back the same.
  const share = server ? nextcloudShareOf(src, [server]) : null;
  return share && share.url === src ? share : null;
}

// The name a card shows before anything is loaded.
export const nextcloudShownName = (share: Pick<NextcloudShare, "file">) => share.file || "";

// How Flowplan shows a loaded file: in the PDF viewer, as a picture, in the
// Office viewer, as text, or not at all (only "Open in Nextcloud").
export type NextcloudView = "pdf" | "image" | "office" | "text" | "other";
const OFFICE = /\.(pptx|odp|docx|odt)$/i;
const TEXT = /\.(txt|md|markdown|csv|tsv|log|json|ya?ml|xml|ini|conf|cfg|toml|sql|sh|py|js|ts|css|html?)$/i;
export function nextcloudViewOf(name: string, mime: string): NextcloudView {
  if (mime === "application/pdf") return "pdf";
  if (/^image\/(png|jpeg|gif|webp)$/.test(mime)) return "image";
  if (mime === "application/zip" && OFFICE.test(name)) return "office";
  if (mime === "text/plain" && TEXT.test(name)) return "text";
  return "other";
}
