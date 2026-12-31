// "Bildbibliothek" in the cover dialog (#831, #1128): free pictures for page
// and record covers from one provider at a time – Pexels, Pixabay or
// Openverse (lib/image-provider-*.ts, each with its hosts, URL patterns and
// licence rules in its header). Only the server talks to the provider:
//
// - the provider: the administration's choice (instance setting
//   imageLibraryProvider). "auto", the default, is Pexels while a Pexels key
//   is set – nothing changes for instances that had one – else Openverse,
//   which needs no key, so the library works out of the box. The switch
//   (instance setting imageLibrary) still turns it off: then, or when the
//   chosen provider lacks its key, every route answers 404 and the tab is
//   hidden.
// - the keys: Pexels' and Pixabay's are the administration's (Administration
//   → Erweiterungen & Domains, stored sealed like the AI keys,
//   lib/ai/secrets.ts) or PEXELS_API_KEY / PIXABAY_API_KEY; Openverse's
//   optional client credentials come from OPENVERSE_CLIENT_ID and
//   OPENVERSE_CLIENT_SECRET. None of them ever reaches a browser.
// - search, "Zufällig" and the thumbnails run through this server, so
//   readers' and editors' browsers never contact a provider; answers are
//   cached per provider, query and page (Pixabay asks for 24 hours).
// - a chosen picture is downloaded and stored as a file of the page, like
//   an upload (quota, the person's storage, type check by its bytes,
//   metadata stripped, placeholder), with its attribution (file_credits:
//   author, links, and for Openverse title and licence – shown small on the
//   cover, lib/cover-credit.ts).
//
// Every request is checked against the active provider's allow-list of
// hosts and URL patterns before it is made, and goes through the SSRF-safe
// fetch (no internal addresses, pinned lookup) without redirects, with
// timeouts and size limits. Per person: limits for searches, thumbnails and
// imports.
import { z } from "zod";
import { HttpError } from "./auth";
import { allow } from "./action-limits";
import { keyHint, openSecret, sealSecret } from "./ai/secrets";
import type { CoverCredit } from "./cover-credit";
import { audit, id as newId, one, run } from "./db";
import { requirePlaintext } from "./e2ee-server";
import { placeholderForUpload } from "./image-placeholders";
import type { ImageProvider, LibraryAnswer, LibraryFetch, ProviderContext, ProviderId, ProviderPhoto } from "./image-provider";
import { openverse, openverseCredentials } from "./image-provider-openverse";
import { pexels } from "./image-provider-pexels";
import { pixabay } from "./image-provider-pixabay";
import { instanceSettings, type InstanceSettings } from "./instance-settings";
import { storeUpload } from "./page-upload";
import { requireAdmin, requirePage } from "./permissions";
import { requireRow } from "./row-documents";
import { safeFetch } from "./safe-fetch";
import type { Identity, Page } from "./types";
import { sanitizeFileName, stripLocation, verifiedMime } from "./upload-safety";
import { maxUploadMbFor } from "./user-limits";

export { allowedPexelsUrl, PEXELS_API, PEXELS_IMAGES, photoPath, pictureUrl } from "./image-provider-pexels";
export type { ProviderId } from "./image-provider";
const providers: Record<ProviderId, ImageProvider> = { pexels, pixabay, openverse };
export const providerOf = (id: ProviderId) => providers[id];

const COVER_MAX_BYTES = 15 * 1024 * 1024;
const THUMB_MAX_BYTES = 1024 * 1024;
// What a picture request accepts. "Anything" as the last choice is needed:
// Openverse's API offers JSON and HTML only and answers a header with
// nothing but picture types with 406, for its thumbnails too (#1960). What
// comes is checked by its bytes all the same (pictureType).
const PICTURE_ACCEPT = "image/webp,image/jpeg,image/png,*/*;q=0.1";
const COVER_ACCEPT = "image/jpeg,image/png,image/webp,*/*;q=0.1";

/* ---------- The fetch (replaceable in tests: tests/pexels-mock.ts, tests/image-providers-mock.ts) ---------- */

export type PexelsAnswer = LibraryAnswer;
export type PexelsFetch = LibraryFetch;
export type { LibraryAnswer, LibraryFetch } from "./image-provider";
const viaSafeFetch: LibraryFetch = async (url, options) => {
  // Own headers: safeFetch follows no redirect, the answer is the host's own.
  const answer = await safeFetch(url, { ...options, headers: { "user-agent": "Flowplan-ImageLibrary/1.0", ...options.headers } });
  return { status: answer.status, type: answer.type, data: answer.data };
};
const state = globalThis as unknown as { flowplanPexelsFetch?: LibraryFetch | null };
// Tests only: answers in place of the providers (null: the real fetch again).
export function setImageLibraryFetch(fetcher: LibraryFetch | null) {
  state.flowplanPexelsFetch = fetcher;
}
export const setPexelsFetch = setImageLibraryFetch;

// Every outgoing request passes here: only the provider's hosts and patterns.
export function allowedLibraryUrl(provider: ProviderId, raw: string) {
  return providers[provider].allowedUrl(raw);
}
const refusedKey: Record<ProviderId, string> = {
  pexels: "Pexels hat den API-Schlüssel abgelehnt. Bitte in der Administration prüfen.",
  pixabay: "Pixabay hat den API-Schlüssel abgelehnt. Bitte in der Administration prüfen.",
  openverse: "Openverse hat die Zugangsdaten abgelehnt. Bitte OPENVERSE_CLIENT_ID und OPENVERSE_CLIENT_SECRET prüfen.",
};
function contextFor(provider: ImageProvider, key: string): ProviderContext {
  return {
    key,
    async get(url, options) {
      if (!provider.allowedUrl(url)) throw new HttpError(400, "Diese Adresse ist für die Bildbibliothek nicht erlaubt.");
      const host = new URL(url).hostname;
      const fetcher = state.flowplanPexelsFetch || viaSafeFetch;
      let answer: LibraryAnswer;
      try {
        answer = await fetcher(url, { headers: options.headers || {}, maxBytes: options.maxBytes, timeout: options.timeout, accept: options.accept, ...(options.method ? { method: options.method, body: options.body } : {}) });
      } catch (error) {
        if (error instanceof HttpError && error.status < 500) throw error;
        // Never the error's text: an address may carry a key (Pixabay).
        throw new HttpError(502, "Die Bildbibliothek hat nicht geantwortet.", { service: "image-library", host });
      }
      if (provider.keyRefused(answer)) throw new HttpError(502, refusedKey[provider.id], { service: "image-library", host });
      if (answer.status === 429) throw new HttpError(503, "Die Bildbibliothek ist gerade ausgelastet. Bitte später erneut versuchen.", { service: "image-library", host });
      if (answer.status === 404) throw new HttpError(404, "Dieses Foto gibt es nicht (mehr).");
      if (answer.status < 200 || answer.status >= 300) throw new HttpError(502, "Die Bildbibliothek hat nicht geantwortet.", { service: "image-library", host });
      return answer;
    },
  };
}

/* ---------- Keys, provider and switch ---------- */

type KeyedProvider = "pexels" | "pixabay";
const keyStore: Record<KeyedProvider, { setting: string; aad: string; env: string }> = {
  pexels: { setting: "imageLibraryKey", aad: "pexels-key:instance", env: "PEXELS_API_KEY" },
  pixabay: { setting: "imageLibraryPixabayKey", aad: "pixabay-key:instance", env: "PIXABAY_API_KEY" },
};
type StoredKey = { cipher: string; hint: string };
async function storedKey(provider: KeyedProvider): Promise<StoredKey | null> {
  const row = await one<{ value: string }>("SELECT value FROM instance_settings WHERE key=?", keyStore[provider].setting);
  try {
    const value = row ? (JSON.parse(row.value) as StoredKey) : null;
    return value && typeof value.cipher === "string" && value.cipher ? value : null;
  } catch {
    return null;
  }
}
const envKey = (provider: KeyedProvider) => (process.env[keyStore[provider].env] || "").trim();
type KeyState = { key: string; source: "stored" | "env" | null; hint: string; unreadable: boolean };
// A provider's key: one saved in the administration wins over the environment's.
export async function providerKey(provider: KeyedProvider): Promise<KeyState> {
  const stored = await storedKey(provider);
  if (stored) {
    try {
      return { key: openSecret(stored.cipher, keyStore[provider].aad), source: "stored", hint: stored.hint, unreadable: false };
    } catch {
      // Sealed with another key (a restore elsewhere): entered again.
      return { key: "", source: "stored", hint: stored.hint, unreadable: true };
    }
  }
  const env = envKey(provider);
  return env ? { key: env, source: "env", hint: keyHint(env), unreadable: false } : { key: "", source: null, hint: "", unreadable: false };
}
// The Pexels key (#831).
export const libraryKey = () => providerKey("pexels");

// The provider in use and its key, or null when the chosen one has no key.
// "auto": Pexels while its key is usable, else Openverse.
export async function activeProvider(settings?: InstanceSettings): Promise<{ provider: ProviderId; key: string } | null> {
  const choice = (settings ?? (await instanceSettings())).imageLibraryProvider;
  if (choice === "openverse") return { provider: "openverse", key: "" };
  if (choice === "pexels" || choice === "pixabay") {
    const { key } = await providerKey(choice);
    return key ? { provider: choice, key } : null;
  }
  const { key } = await providerKey("pexels");
  return key ? { provider: "pexels", key } : { provider: "openverse", key: "" };
}
export async function imageLibraryEnabled() {
  const settings = await instanceSettings();
  return settings.imageLibrary && !!(await activeProvider(settings));
}
// The provider for a request, or 404 as if the routes did not exist.
async function requireLibrary() {
  const settings = await instanceSettings();
  const active = settings.imageLibrary ? await activeProvider(settings) : null;
  if (!active) throw new HttpError(404, "Die Bildbibliothek ist auf diesem Server nicht eingerichtet.");
  const provider = providers[active.provider];
  return { provider, ctx: contextFor(provider, active.key) };
}
// For the administration: never a key, only where it comes from.
export async function imageLibraryAdminView() {
  const settings = await instanceSettings();
  const view = async (provider: KeyedProvider) => {
    const { source, hint, unreadable } = await providerKey(provider);
    return { source, hint, unreadable, envKey: !!envKey(provider) };
  };
  return {
    enabled: settings.imageLibrary,
    choice: settings.imageLibraryProvider,
    // The provider in use (null: the chosen one has no key).
    provider: (await activeProvider(settings))?.provider ?? null,
    keys: { pexels: await view("pexels"), pixabay: await view("pixabay") },
    openverseCredentials: openverseCredentials(),
  };
}
// Pexels keys are letters and digits (56 today), Pixabay's digits, a dash
// and hex digits (about 34); a little room either way.
const keySchemas: Record<KeyedProvider, z.ZodString> = {
  pexels: z.string().trim().min(20).max(200).regex(/^[A-Za-z0-9]+$/),
  pixabay: z.string().trim().min(10).max(200).regex(/^[A-Za-z0-9-]+$/),
};
const invalidKey: Record<KeyedProvider, string> = {
  pexels: "Bitte einen gültigen Pexels-API-Schlüssel eingeben.",
  pixabay: "Bitte einen gültigen Pixabay-API-Schlüssel eingeben.",
};
// { apiKey, keyFor?: "pexels" | "pixabay" } – null removes the key.
export async function saveImageLibraryKey(user: Identity, raw: unknown) {
  requireAdmin(user);
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  const parsed = z.object({ apiKey: z.unknown(), keyFor: z.enum(["pexels", "pixabay"]).default("pexels") }).parse(raw ?? {});
  const store = keyStore[parsed.keyFor];
  if (parsed.apiKey === null) {
    await run("DELETE FROM instance_settings WHERE key=?", store.setting);
    await audit(user.id, "admin.imageLibrary", "instance", `${parsed.keyFor} key removed`);
    clearImageLibraryCache();
    return await imageLibraryAdminView();
  }
  const key = keySchemas[parsed.keyFor].safeParse(parsed.apiKey);
  if (!key.success) throw new HttpError(400, invalidKey[parsed.keyFor]);
  const value: StoredKey = { cipher: sealSecret(key.data, store.aad), hint: keyHint(key.data) };
  await run("INSERT INTO instance_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", store.setting, JSON.stringify(value));
  await audit(user.id, "admin.imageLibrary", "instance", `${parsed.keyFor} key replaced`);
  clearImageLibraryCache();
  return await imageLibraryAdminView();
}

/* ---------- Answers, cached ---------- */

export type LibraryPhoto = {
  id: number | string;
  width: number;
  height: number;
  alt: string;
  color: string;
  // This server's address of the thumbnail (GET /api/image-library/thumb).
  thumbnail: string;
  credit: CoverCredit;
};
// Answers are the same for everyone: kept per provider, query and page for
// the provider's time (Pexels 10 minutes, Openverse an hour, Pixabay the 24
// hours its terms ask for), at most 500 of them.
const cache = new Map<string, { until: number; value: unknown }>();
const CACHE_ENTRIES = 500;
async function cached<T>(key: string, ms: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value as T;
  const value = await load();
  if (ms > 0) {
    cache.delete(key);
    cache.set(key, { until: Date.now() + ms, value });
    // The expired first, then the oldest.
    if (cache.size > CACHE_ENTRIES) for (const [k, v] of cache) if (v.until <= Date.now() || cache.size > CACHE_ENTRIES) cache.delete(k);
  }
  return value;
}
export function clearImageLibraryCache() {
  cache.clear();
}
const photoList = (provider: ImageProvider, ctx: ProviderContext, query: string, page: number) =>
  cached(`list\n${provider.id}\n${query}\n${page}`, provider.listCacheMs, () => provider.list(ctx, query, page));
const onePhoto = (provider: ImageProvider, ctx: ProviderContext, id: number | string, fresh = false) => {
  const key = `photo\n${provider.id}\n${id}`;
  if (fresh) cache.delete(key);
  return cached(key, provider.photoCacheMs, () => provider.photo(ctx, id));
};
function shown(photo: ProviderPhoto, pageId: string): LibraryPhoto {
  return {
    id: photo.id,
    width: photo.width,
    height: photo.height,
    alt: photo.alt,
    color: photo.color,
    thumbnail: `/api/image-library/thumb?${new URLSearchParams({ pageId, src: photo.src })}`,
    credit: photo.credit,
  };
}

/* ---------- Who may ---------- */

const querySchema = z.string().trim().max(100);
// Editors of the page (and, for a record's cover, of the record); never in
// end-to-end encrypted spaces, never in the demo.
async function requireEditor(user: Identity, pageId: string, rowId?: string | null): Promise<Page> {
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  const id = z.uuid().parse(pageId);
  const page = rowId ? (await requireRow(user, id, z.uuid().parse(rowId), true)).page : await requirePage(user, id, true);
  if (page.locked) throw new HttpError(409, "Seite ist schreibgeschützt");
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
  if (user.demo) return { enabled: false };
  const settings = await instanceSettings();
  const active = settings.imageLibrary ? await activeProvider(settings) : null;
  return active ? { enabled: true, provider: active.provider } : { enabled: false };
}

// Search (or, without a query, the provider's selection), one page of it.
export async function searchLibrary(user: Identity, input: { pageId: string; q?: string | null; resultPage?: string | number | null }) {
  const { provider, ctx } = await requireLibrary();
  const page = await requireEditor(user, input.pageId);
  limitSearch(user);
  const query = querySchema.parse(input.q ?? "");
  const resultPage = z.coerce.number().int().min(1).max(50).parse(input.resultPage ?? 1);
  if (resultPage > provider.maxPage) return { provider: provider.id, photos: [], page: resultPage, more: false };
  const list = await photoList(provider, ctx, query, resultPage);
  return { provider: provider.id, photos: list.photos.map((p) => shown(p, page.id)), page: resultPage, more: list.more };
}

// "Zufällig": one picture matching the title (a random one of the first
// results), else – no title, nothing found – a random one of the
// provider's selection.
export async function randomPhoto(user: Identity, input: { pageId: string; q?: string | null }, random = Math.random) {
  const { provider, ctx } = await requireLibrary();
  const page = await requireEditor(user, input.pageId);
  limitSearch(user);
  const query = querySchema.parse(input.q ?? "").replace(/\s+/g, " ");
  const pick = (photos: ProviderPhoto[]) => (photos.length ? shown(photos[Math.floor(random() * photos.length)], page.id) : null);
  if (query.length >= 2) {
    const found = pick((await photoList(provider, ctx, query, 1)).photos);
    if (found) return { photo: found, matched: true };
  }
  const picks =
    pick((await photoList(provider, ctx, "", 1 + Math.floor(random() * Math.min(10, provider.maxPage)))).photos) || pick((await photoList(provider, ctx, "", 1)).photos);
  if (!picks) throw new HttpError(404, "Die Bildbibliothek hat gerade kein Foto gefunden.");
  return { photo: picks, matched: false };
}

// A thumbnail of a result, through this server (browsers never contact the
// provider). Only an address the provider's pattern allows for `src`.
export async function libraryThumbnail(user: Identity, input: { pageId: string; src: string | null }) {
  const { provider, ctx } = await requireLibrary();
  await requireEditor(user, input.pageId);
  limitThumbs(user);
  const url = provider.thumbnailUrl(z.string().max(1000).parse(input.src ?? ""));
  if (!url) throw new HttpError(400, "Ungültiges Vorschaubild.");
  const headers = provider.pictureHeaders ? await provider.pictureHeaders(ctx, url) : {};
  const answer = await ctx.get(url, { headers, maxBytes: THUMB_MAX_BYTES, timeout: 8000, accept: PICTURE_ACCEPT });
  return { type: pictureType(answer, url), data: answer.data };
}
const pictureTypes = ["image/jpeg", "image/png", "image/webp"];
// The type the picture's bytes show (not just what the answer claims).
function pictureType(answer: LibraryAnswer, url: string) {
  const claimed = answer.type.split(";")[0].trim().toLowerCase();
  const type = verifiedMime(claimed, answer.data);
  if (!pictureTypes.includes(type)) throw new HttpError(502, "Die Bildbibliothek hat kein Bild geliefert.", { service: "image-library", host: new URL(url).hostname });
  return type;
}

// Downloads the picture: its addresses in order (Openverse: the original on
// an allowed host, then Openverse's thumbnails), the first that answers
// with a picture within the limit.
async function download(provider: ImageProvider, ctx: ProviderContext, photo: ProviderPhoto, maxBytes: number) {
  let failure: unknown = new HttpError(502, "Die Bildbibliothek hat kein Bild geliefert.", { service: "image-library", host: provider.apiHost });
  for (const url of photo.downloads) {
    try {
      const headers = provider.pictureHeaders ? await provider.pictureHeaders(ctx, url) : {};
      const answer = await ctx.get(url, { headers, maxBytes, timeout: 20_000, accept: COVER_ACCEPT });
      return { answer, mime: pictureType(answer, url) };
    } catch (error) {
      failure = error;
      if (error instanceof HttpError && (error.status === 429 || error.status === 400)) break;
    }
  }
  throw failure;
}

// Takes a picture into the page as a file (like an uploaded cover) with its
// attribution. The picture's data (addresses, author, licence) come from the
// provider by its id – nothing the browser sends ends up in a request or the
// credit.
export async function importPhoto(user: Identity, raw: unknown) {
  const { provider, ctx } = await requireLibrary();
  const input = z.object({ pageId: z.uuid(), rowId: z.uuid().nullish(), photoId: z.union([z.number(), z.string().max(100)]) }).parse(raw);
  const photoId = provider.photoId.parse(input.photoId);
  const page = await requireEditor(user, input.pageId, input.rowId);
  limitImports(user);
  const maxBytes = Math.min((await maxUploadMbFor(user)) * 1024 * 1024, COVER_MAX_BYTES);
  let photo = await onePhoto(provider, ctx, photoId);
  if (!photo) throw new HttpError(502, "Die Bildbibliothek hat kein Bild geliefert.", { service: "image-library", host: provider.apiHost });
  let picture: Awaited<ReturnType<typeof download>>;
  try {
    try {
      picture = await download(provider, ctx, photo, maxBytes);
    } catch (error) {
      // A kept answer whose picture addresses expired (Pixabay's are
      // temporary): asked once more, fresh.
      if (!(error instanceof HttpError && error.status === 404 && provider.photoCacheMs > 0)) throw error;
      photo = await onePhoto(provider, ctx, photoId, true);
      if (!photo) throw error;
      picture = await download(provider, ctx, photo, maxBytes);
    }
  } catch (error) {
    // Larger than the person may upload: said as for an upload.
    if (error instanceof HttpError && error.status === 502 && maxBytes < COVER_MAX_BYTES)
      throw new HttpError(413, `Das Foto ist größer als deine Grenze für Uploads (${Math.round(maxBytes / 1024 / 1024)} MB).`);
    throw error;
  }
  const { mime } = picture;
  // Metadata as with uploads: photos lose their location.
  const content = stripLocation(picture.answer.data, mime);
  const credit = photo.credit;
  const fid = newId();
  const ext = mime === "image/jpeg" ? "jpg" : mime.split("/")[1];
  const what = provider.id === "openverse" ? credit.title || credit.author || "" : `${photo.id}${credit.author ? ` – ${credit.author}` : ""}`;
  const name = sanitizeFileName(`${provider.label}${what ? ` ${what}` : ""}`.slice(0, 150) + `.${ext}`, `${provider.id}-${photo.id}.${ext}`);
  const pageId = await storeUpload(user, page, { id: fid, name, mime, content });
  await run(
    "INSERT INTO file_credits(file_id,provider,author,author_url,source_url,title,license,license_url,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
    fid,
    credit.provider,
    credit.author,
    credit.authorUrl,
    credit.sourceUrl,
    credit.title || "",
    credit.license || "",
    credit.licenseUrl || "",
    Date.now(),
  );
  const placeholder = await placeholderForUpload(fid, mime, pageId, content);
  return { id: fid, url: `/api/files/${fid}`, name, mime, credit, ...(placeholder ? { placeholder } : {}) };
}
