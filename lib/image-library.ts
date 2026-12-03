// "Bildbibliothek" in the cover dialog (#831): free photos from Pexels for
// page and record covers. Only the server talks to Pexels:
//
// - the API key is the administration's (Administration → Erweiterungen &
//   Domains, stored sealed like the AI keys, lib/ai/secrets.ts) or
//   PEXELS_API_KEY; it never reaches a browser. Without a key, or with the
//   switch off (instance setting imageLibrary), every route answers 404 and
//   the tab is hidden.
// - search, "Zufällig" and the thumbnails run through this server, so
//   readers' and editors' browsers never contact Pexels;
// - a chosen photo is downloaded in a cover size and stored as a file of
//   the page, like an upload (quota, the person's storage, type check by its
//   bytes, metadata stripped, placeholder), with its attribution
//   (file_credits: photographer, links to them and to the photo on Pexels –
//   shown small on the cover, lib/cover-credit.ts).
//
// Only two hosts are ever asked, each with fixed URL patterns: api.pexels.com
// (/v1/search, /v1/curated, /v1/photos/<id>) and images.pexels.com
// (/photos/<id>/<file>.<jpeg|jpg|png|webp> with our own size parameters).
// Every request goes through the SSRF-safe fetch (no internal addresses,
// pinned lookup) without redirects, with timeouts and size limits.
// Per person: limits for searches, thumbnails and imports.
import { z } from "zod";
import { HttpError } from "./auth";
import { allow } from "./action-limits";
import { keyHint, openSecret, sealSecret } from "./ai/secrets";
import { pexelsLink, type CoverCredit } from "./cover-credit";
import { audit, id as newId, one, run } from "./db";
import { requirePlaintext } from "./e2ee-server";
import { placeholderForUpload } from "./image-placeholders";
import { instanceSettings } from "./instance-settings";
import { storeUpload } from "./page-upload";
import { requireAdmin, requirePage } from "./permissions";
import { requireRow } from "./row-documents";
import { safeFetch } from "./safe-fetch";
import type { Identity, Page } from "./types";
import { sanitizeFileName, stripLocation, verifiedMime } from "./upload-safety";
import { maxUploadMbFor } from "./user-limits";

export const PEXELS_API = "https://api.pexels.com";
export const PEXELS_IMAGES = "https://images.pexels.com";
const API_HOST = "api.pexels.com",
  IMAGE_HOST = "images.pexels.com";
const KEY_SETTING = "imageLibraryKey";
const KEY_AAD = "pexels-key:instance";
const PER_PAGE = 24;
const MAX_RESULT_PAGE = 50;
// The stored cover: about as wide as Pexels' "large2x" (1880 px), enough for
// a full-width cover on a large screen.
const COVER_WIDTH = 1920;
const COVER_MAX_BYTES = 15 * 1024 * 1024;
const THUMB_MAX_BYTES = 1024 * 1024;

/* ---------- The fetch (replaceable in tests: tests/pexels-mock.ts) ---------- */

export type PexelsAnswer = { status: number; type: string; data: Buffer };
export type PexelsFetch = (url: string, options: { headers: Record<string, string>; maxBytes: number; timeout: number; accept: string }) => Promise<PexelsAnswer>;
const viaSafeFetch: PexelsFetch = async (url, options) => {
  // Own headers: safeFetch follows no redirect, the answer is the host's own.
  const answer = await safeFetch(url, { ...options, headers: { "user-agent": "Flowplan-ImageLibrary/1.0", ...options.headers } });
  return { status: answer.status, type: answer.type, data: answer.data };
};
const state = globalThis as unknown as { flowplanPexelsFetch?: PexelsFetch | null };
// Tests only: answers in place of Pexels (null: the real fetch again).
export function setPexelsFetch(fetcher: PexelsFetch | null) {
  state.flowplanPexelsFetch = fetcher;
}
// Every outgoing request passes here: only the two hosts, only https.
export function allowedPexelsUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  if (url.hostname === API_HOST) return /^\/v1\/(search|curated|photos\/\d{1,12})$/.test(url.pathname);
  if (url.hostname === IMAGE_HOST) return !!photoPath(url.pathname);
  return false;
}
async function pexels(url: string, options: { key?: string; maxBytes: number; timeout: number; accept: string }) {
  if (!allowedPexelsUrl(url)) throw new HttpError(400, "Diese Adresse ist für die Bildbibliothek nicht erlaubt.");
  const host = new URL(url).hostname;
  const fetcher = state.flowplanPexelsFetch || viaSafeFetch;
  let answer: PexelsAnswer;
  try {
    answer = await fetcher(url, { headers: options.key ? { authorization: options.key } : {}, maxBytes: options.maxBytes, timeout: options.timeout, accept: options.accept });
  } catch (error) {
    if (error instanceof HttpError && error.status < 500) throw error;
    throw new HttpError(502, "Die Bildbibliothek hat nicht geantwortet.", { service: "image-library", host });
  }
  if (answer.status === 401 || answer.status === 403)
    throw new HttpError(502, "Pexels hat den API-Schlüssel abgelehnt. Bitte in der Administration prüfen.", { service: "image-library", host });
  if (answer.status === 429) throw new HttpError(503, "Die Bildbibliothek ist gerade ausgelastet. Bitte später erneut versuchen.", { service: "image-library", host });
  if (answer.status === 404) throw new HttpError(404, "Dieses Foto gibt es nicht (mehr).");
  if (answer.status < 200 || answer.status >= 300) throw new HttpError(502, "Die Bildbibliothek hat nicht geantwortet.", { service: "image-library", host });
  return answer;
}

/* ---------- Key and switch ---------- */

type StoredKey = { cipher: string; hint: string };
async function storedKey(): Promise<StoredKey | null> {
  const row = await one<{ value: string }>("SELECT value FROM instance_settings WHERE key=?", KEY_SETTING);
  try {
    const value = row ? (JSON.parse(row.value) as StoredKey) : null;
    return value && typeof value.cipher === "string" && value.cipher ? value : null;
  } catch {
    return null;
  }
}
const envKey = () => (process.env.PEXELS_API_KEY || "").trim();
// The key: one saved in the administration wins over PEXELS_API_KEY.
export async function libraryKey(): Promise<{ key: string; source: "stored" | "env" | null; hint: string; unreadable: boolean }> {
  const stored = await storedKey();
  if (stored) {
    try {
      return { key: openSecret(stored.cipher, KEY_AAD), source: "stored", hint: stored.hint, unreadable: false };
    } catch {
      // Sealed with another key (a restore elsewhere): entered again.
      return { key: "", source: "stored", hint: stored.hint, unreadable: true };
    }
  }
  const env = envKey();
  return env ? { key: env, source: "env", hint: keyHint(env), unreadable: false } : { key: "", source: null, hint: "", unreadable: false };
}
export async function imageLibraryEnabled() {
  return (await instanceSettings()).imageLibrary && !!(await libraryKey()).key;
}
// The key for a request, or 404 as if the routes did not exist.
async function requireLibrary() {
  if (!(await instanceSettings()).imageLibrary) throw new HttpError(404, "Die Bildbibliothek ist auf diesem Server nicht eingerichtet.");
  const { key } = await libraryKey();
  if (!key) throw new HttpError(404, "Die Bildbibliothek ist auf diesem Server nicht eingerichtet.");
  return key;
}
// For the administration: never the key, only where it comes from.
export async function imageLibraryAdminView() {
  const { source, hint, unreadable } = await libraryKey();
  return { enabled: (await instanceSettings()).imageLibrary, source, hint, unreadable, envKey: !!envKey() };
}
// Pexels keys are letters and digits (56 today); a little room either way.
const keySchema = z.string().trim().min(20).max(200).regex(/^[A-Za-z0-9]+$/, "Ungültiger API-Schlüssel.");
export async function saveImageLibraryKey(user: Identity, raw: unknown) {
  requireAdmin(user);
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  const parsed = z.object({ apiKey: z.unknown() }).parse(raw ?? {});
  if (parsed.apiKey === null) {
    await run("DELETE FROM instance_settings WHERE key=?", KEY_SETTING);
    await audit(user.id, "admin.imageLibrary", "instance", "key removed");
    return await imageLibraryAdminView();
  }
  const key = keySchema.safeParse(parsed.apiKey);
  if (!key.success) throw new HttpError(400, "Bitte einen gültigen Pexels-API-Schlüssel eingeben.");
  const value: StoredKey = { cipher: sealSecret(key.data, KEY_AAD), hint: keyHint(key.data) };
  await run("INSERT INTO instance_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", KEY_SETTING, JSON.stringify(value));
  await audit(user.id, "admin.imageLibrary", "instance", "key replaced");
  return await imageLibraryAdminView();
}

/* ---------- Photos ---------- */

// The path of a picture on images.pexels.com: /photos/<id>/<file name>.
export function photoPath(path: string) {
  const match = /^\/photos\/(\d{1,12})\/([A-Za-z0-9][A-Za-z0-9._-]{0,200})\.(jpe?g|png|webp)$/i.exec(path);
  return match && !match[2].includes("..") ? { id: match[1], path } : null;
}
// A picture of the photo in one of our sizes (fixed parameters).
const sizes = {
  thumb: "auto=compress&cs=tinysrgb&fit=crop&h=240&w=360",
  cover: `auto=compress&cs=tinysrgb&w=${COVER_WIDTH}`,
} as const;
export const pictureUrl = (path: string, size: keyof typeof sizes) => `${PEXELS_IMAGES}${path}?${sizes[size]}`;

const photoSchema = z.object({
  id: z.number().int().positive(),
  width: z.number().nullish(),
  height: z.number().nullish(),
  url: z.string().max(500).nullish(),
  photographer: z.string().max(500).nullish(),
  photographer_url: z.string().max(500).nullish(),
  avg_color: z.string().max(20).nullish(),
  alt: z.string().max(1000).nullish(),
  src: z.object({ original: z.string().max(1000) }),
});
type PexelsPhoto = z.infer<typeof photoSchema>;
export type LibraryPhoto = {
  id: number;
  width: number;
  height: number;
  alt: string;
  color: string;
  // This server's address of the thumbnail (GET /api/image-library/thumb).
  thumbnail: string;
  credit: CoverCredit;
};
// The original's path on images.pexels.com, when it is one we take.
function originalPath(photo: PexelsPhoto) {
  try {
    const url = new URL(photo.src.original);
    const found = url.protocol === "https:" && url.hostname === IMAGE_HOST && !url.port ? photoPath(url.pathname) : null;
    return found && found.id === String(photo.id) ? found.path : null;
  } catch {
    return null;
  }
}
function creditFor(photo: PexelsPhoto): CoverCredit {
  return {
    provider: "pexels",
    author: (photo.photographer || "").trim().slice(0, 200) || "Pexels",
    authorUrl: pexelsLink(photo.photographer_url),
    sourceUrl: pexelsLink(photo.url),
  };
}
function shown(photo: PexelsPhoto, pageId: string): LibraryPhoto | null {
  const path = originalPath(photo);
  if (!path) return null;
  return {
    id: photo.id,
    width: Math.max(0, Math.round(photo.width || 0)),
    height: Math.max(0, Math.round(photo.height || 0)),
    alt: (photo.alt || "").slice(0, 300),
    color: /^#[0-9a-f]{6}$/i.test(photo.avg_color || "") ? photo.avg_color!.toLowerCase() : "",
    thumbnail: `/api/image-library/thumb?${new URLSearchParams({ pageId, src: path })}`,
    credit: creditFor(photo),
  };
}
function parseJson(answer: PexelsAnswer) {
  try {
    return JSON.parse(answer.data.toString("utf8")) as unknown;
  } catch {
    throw new HttpError(502, "Die Bildbibliothek hat nicht geantwortet.", { service: "image-library", host: API_HOST });
  }
}
// One page of photos (search, or curated without a query); each entry is
// checked on its own, an odd one does not cost the rest.
async function photoList(key: string, query: string, page: number) {
  const params = new URLSearchParams({ per_page: String(PER_PAGE), page: String(page) });
  if (query) {
    params.set("query", query);
    params.set("orientation", "landscape");
  }
  const cacheKey = `${query}\n${page}`;
  const cached = listCache.get(cacheKey);
  if (cached && cached.until > Date.now()) return cached.value;
  const answer = await pexels(`${PEXELS_API}/v1/${query ? "search" : "curated"}?${params}`, { key, maxBytes: 2_000_000, timeout: 8000, accept: "application/json" });
  const body = z.object({ photos: z.array(z.unknown()), next_page: z.string().nullish(), total_results: z.number().nullish() }).safeParse(parseJson(answer));
  if (!body.success) throw new HttpError(502, "Die Bildbibliothek hat nicht geantwortet.", { service: "image-library", host: API_HOST });
  const photos = body.data.photos.flatMap((raw) => {
    const photo = photoSchema.safeParse(raw);
    return photo.success ? [photo.data] : [];
  });
  const value = { photos, more: !!body.data.next_page && page < MAX_RESULT_PAGE };
  // Answers are the same for everyone: kept a few minutes (Pexels' hourly
  // limit is per key, i.e. per instance).
  listCache.set(cacheKey, { until: Date.now() + 10 * 60_000, value });
  if (listCache.size > 200) for (const [k, v] of listCache) if (v.until <= Date.now() || listCache.size > 200) listCache.delete(k);
  return value;
}
const listCache = new Map<string, { until: number; value: { photos: PexelsPhoto[]; more: boolean } }>();
export function clearImageLibraryCache() {
  listCache.clear();
}

/* ---------- Who may ---------- */

const querySchema = z.string().trim().max(100);
// Editors of the page (and, for a record's cover, of the record); never in
// end-to-end encrypted spaces, never in the demo.
async function requireEditor(user: Identity, pageId: string, rowId?: string | null): Promise<Page> {
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  const id = z.uuid().parse(pageId);
  const page = rowId ? (await requireRow(user, id, z.uuid().parse(rowId), true)).page : await requirePage(user, id, true);
  if (page.locked) throw new HttpError(409, "Seite ist gesperrt");
  await requirePlaintext(page);
  return page;
}
const tooMany = () => new HttpError(429, "Zu viele Anfragen an die Bildbibliothek. Bitte warte einen Moment.");
function limitSearch(user: Identity) {
  if (!allow(`image-library:${user.id}`, 30, 60_000) || !allow(`image-library-hour:${user.id}`, 300, 3_600_000)) throw tooMany();
}
function limitThumbs(user: Identity) {
  if (!allow(`image-library-thumb:${user.id}`, 400, 10 * 60_000)) throw tooMany();
}
function limitImports(user: Identity) {
  if (!allow(`image-library-import:${user.id}`, 20, 10 * 60_000)) throw tooMany();
}

/* ---------- The routes' work ---------- */

export async function libraryStatus(user: Identity) {
  return { enabled: !user.demo && (await imageLibraryEnabled()) };
}

// Search (or, without a query, Pexels' curated photos), one page of them.
export async function searchLibrary(user: Identity, input: { pageId: string; q?: string | null; resultPage?: string | number | null }) {
  const key = await requireLibrary();
  const page = await requireEditor(user, input.pageId);
  limitSearch(user);
  const query = querySchema.parse(input.q ?? "");
  const resultPage = z.coerce.number().int().min(1).max(MAX_RESULT_PAGE).parse(input.resultPage ?? 1);
  const list = await photoList(key, query, resultPage);
  return { photos: list.photos.flatMap((p) => shown(p, page.id) ?? []), page: resultPage, more: list.more };
}

// "Zufällig": one photo matching the title (a random one of the first
// results), else – no title, nothing found – a random curated one.
export async function randomPhoto(user: Identity, input: { pageId: string; q?: string | null }, random = Math.random) {
  const key = await requireLibrary();
  const page = await requireEditor(user, input.pageId);
  limitSearch(user);
  const query = querySchema.parse(input.q ?? "").replace(/\s+/g, " ");
  const pick = (photos: PexelsPhoto[]) => {
    const usable = photos.map((p) => shown(p, page.id)).filter((p): p is LibraryPhoto => !!p);
    return usable.length ? usable[Math.floor(random() * usable.length)] : null;
  };
  if (query.length >= 2) {
    const found = pick((await photoList(key, query, 1)).photos);
    if (found) return { photo: found, matched: true };
  }
  const curated = pick((await photoList(key, "", 1 + Math.floor(random() * 10))).photos) || pick((await photoList(key, "", 1)).photos);
  if (!curated) throw new HttpError(404, "Die Bildbibliothek hat gerade kein Foto gefunden.");
  return { photo: curated, matched: false };
}

// A thumbnail of a result, through this server (browsers never contact
// Pexels). Only a path of images.pexels.com, in our thumbnail size.
export async function libraryThumbnail(user: Identity, input: { pageId: string; src: string | null }) {
  await requireLibrary();
  await requireEditor(user, input.pageId);
  limitThumbs(user);
  const found = photoPath(z.string().max(300).parse(input.src ?? ""));
  if (!found) throw new HttpError(400, "Ungültiges Vorschaubild.");
  const answer = await pexels(pictureUrl(found.path, "thumb"), { maxBytes: THUMB_MAX_BYTES, timeout: 8000, accept: "image/webp,image/jpeg,image/png" });
  const type = pictureType(answer);
  return { type, data: answer.data };
}
const pictureTypes = ["image/jpeg", "image/png", "image/webp"];
// The type the picture's bytes show (not just what the answer claims).
function pictureType(answer: PexelsAnswer) {
  const claimed = answer.type.split(";")[0].trim().toLowerCase();
  const type = verifiedMime(claimed, answer.data);
  if (!pictureTypes.includes(type)) throw new HttpError(502, "Die Bildbibliothek hat kein Bild geliefert.", { service: "image-library", host: IMAGE_HOST });
  return type;
}

// Takes a photo into the page as a file (like an uploaded cover) with its
// attribution. The photo's data (picture, photographer) come from Pexels by
// its id – nothing the browser sends ends up in a request or the credit.
export async function importPhoto(user: Identity, raw: unknown) {
  const key = await requireLibrary();
  const input = z.object({ pageId: z.uuid(), rowId: z.uuid().nullish(), photoId: z.coerce.number().int().positive().max(999_999_999_999) }).parse(raw);
  const page = await requireEditor(user, input.pageId, input.rowId);
  limitImports(user);
  const answer = await pexels(`${PEXELS_API}/v1/photos/${input.photoId}`, { key, maxBytes: 200_000, timeout: 8000, accept: "application/json" });
  const photo = photoSchema.safeParse(parseJson(answer));
  if (!photo.success || photo.data.id !== input.photoId) throw new HttpError(502, "Die Bildbibliothek hat nicht geantwortet.", { service: "image-library", host: API_HOST });
  const path = originalPath(photo.data);
  if (!path) throw new HttpError(502, "Die Bildbibliothek hat kein Bild geliefert.", { service: "image-library", host: API_HOST });
  const maxBytes = Math.min((await maxUploadMbFor(user)) * 1024 * 1024, COVER_MAX_BYTES);
  let picture: PexelsAnswer;
  try {
    picture = await pexels(pictureUrl(path, "cover"), { maxBytes, timeout: 20_000, accept: "image/jpeg,image/png,image/webp" });
  } catch (error) {
    // Larger than the person may upload: said as for an upload.
    if (error instanceof HttpError && error.status === 502 && maxBytes < COVER_MAX_BYTES)
      throw new HttpError(413, `Das Foto ist größer als deine Grenze für Uploads (${Math.round(maxBytes / 1024 / 1024)} MB).`);
    throw error;
  }
  const mime = pictureType(picture);
  // Metadata as with uploads: photos lose their location.
  const content = stripLocation(picture.data, mime);
  const credit = creditFor(photo.data);
  const fid = newId();
  const ext = mime === "image/jpeg" ? "jpg" : mime.split("/")[1];
  const name = sanitizeFileName(`Pexels ${photo.data.id} – ${credit.author}.${ext}`, `pexels-${photo.data.id}.${ext}`);
  const pageId = await storeUpload(user, page, { id: fid, name, mime, content });
  await run(
    "INSERT INTO file_credits(file_id,provider,author,author_url,source_url,created_at) VALUES(?,?,?,?,?,?)",
    fid,
    credit.provider,
    credit.author,
    credit.authorUrl,
    credit.sourceUrl,
    Date.now(),
  );
  const placeholder = await placeholderForUpload(fid, mime, pageId, content);
  return { id: fid, url: `/api/files/${fid}`, name, mime, credit, ...(placeholder ? { placeholder } : {}) };
}
