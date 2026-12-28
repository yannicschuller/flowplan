// "Bildbibliothek" in the cover dialog (#831, #1128): free pictures for page
// and record covers from one provider at a time – Pexels, Pixabay or
// Openverse (modules/files/image-provider-*.ts, each with its hosts, URL patterns and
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
//   modules/platform/secrets.ts) or PEXELS_API_KEY / PIXABAY_API_KEY; Openverse's
//   optional client credentials come from OPENVERSE_CLIENT_ID and
//   OPENVERSE_CLIENT_SECRET. None of them ever reaches a browser.
// - search, "Zufällig" and the thumbnails run through this server, so
//   readers' and editors' browsers never contact a provider; answers are
//   cached per provider, query and page (Pixabay asks for 24 hours).
// - a chosen picture is downloaded and stored as a file of the page, like
//   an upload (quota, the person's storage, type check by its bytes,
//   metadata stripped, placeholder), with its attribution (file_credits:
//   author, links, and for Openverse title and licence – shown small on the
//   cover, modules/ui/cover-credit.ts).
//
// Every request is checked against the active provider's allow-list of
// hosts and URL patterns before it is made, and goes through the SSRF-safe
// fetch (no internal addresses, pinned lookup) without redirects, with
// timeouts and size limits. Per person: limits for searches, thumbnails and
// imports.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import type { CoverCredit } from "@/modules/ui/cover-credit";
import { id as newId } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { fileCreditsTable } from "./db-schema/file-credits";
import { activeProvider } from "./image-library-key";
import { cached, forgetCached } from "./image-library-cache";
import { requirePlaintext } from "@/modules/auth/e2ee-server";
import { placeholderForUpload } from "./image-placeholders";
import type { ImageProvider, LibraryAnswer, LibraryFetch, ProviderContext, ProviderId, ProviderPhoto } from "./image-provider";
import { openverse } from "./image-provider-openverse";
import { pexels } from "./image-provider-pexels";
import { pixabay } from "./image-provider-pixabay";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { storeUpload } from "./page-upload";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireRow } from "@/modules/record-access/require-row";
import { safeFetch } from "@/modules/platform/safe-fetch";
import type { Identity, Page } from "@/modules/shared/types";
import { sanitizeFileName, stripLocation, verifiedMime } from "./upload-safety";
import { maxUploadMbFor } from "@/modules/admin/user-limits";

export { allowedPexelsUrl, PEXELS_API, PEXELS_IMAGES, photoPath, pictureUrl } from "./image-provider-pexels";
export type { ProviderId } from "./image-provider";
export { activeProvider, imageLibraryAdminView, libraryKey, providerKey, saveImageLibraryKey } from "./image-library-key";
export { clearImageLibraryCache } from "./image-library-cache";
const providers = { pexels, pixabay, openverse } satisfies Record<ProviderId, ImageProvider>;
export const providerOf = (id: ProviderId) => providers[id];

const COVER_MAX_BYTES = 15 * 1024 * 1024;
const THUMB_MAX_BYTES = 1024 * 1024;

/* ---------- The fetch (replaceable in tests: tests/pexels.test-utils.ts, tests/image-providers.test-utils.ts) ---------- */

export type PexelsAnswer = LibraryAnswer;
export type PexelsFetch = LibraryFetch;
export type { LibraryAnswer, LibraryFetch } from "./image-provider";
const viaSafeFetch: LibraryFetch = async (url, options) => {
  // Own headers: safeFetch follows no redirect, the answer is the host's own.
  const answer = await safeFetch(url, { ...options, headers: { "user-agent": "Flowplan-ImageLibrary/1.0", ...options.headers } });
  return { status: answer.status, type: answer.type, data: answer.data };
};
const state: typeof globalThis & { flowplanPexelsFetch?: LibraryFetch | null } = globalThis;
// Tests only: answers in place of the providers (null: the real fetch again).
export function setImageLibraryFetch(fetcher: LibraryFetch | null) {
  state.flowplanPexelsFetch = fetcher;
}
export const setPexelsFetch = setImageLibraryFetch;

// Every outgoing request passes here: only the provider's hosts and patterns.
export function allowedLibraryUrl(provider: ProviderId, raw: string) {
  return providers[provider].allowedUrl(raw);
}
const refusedKey = {
  pexels: "Pexels hat den API-Schlüssel abgelehnt. Bitte in der Administration prüfen.",
  pixabay: "Pixabay hat den API-Schlüssel abgelehnt. Bitte in der Administration prüfen.",
  openverse: "Openverse hat die Zugangsdaten abgelehnt. Bitte OPENVERSE_CLIENT_ID und OPENVERSE_CLIENT_SECRET prüfen.",
} satisfies Record<ProviderId, string>;
function contextFor(provider: ImageProvider, key: string): ProviderContext {
  return {
    key,
    async get(url, options) {
      if (!provider.allowedUrl(url)) throw new HttpError(400, "Diese Adresse ist für die Bildbibliothek nicht erlaubt.");
      const host = new URL(url).hostname;
      const fetcher = state.flowplanPexelsFetch || viaSafeFetch;
      let answer: LibraryAnswer;
      try {
        answer = await fetcher(url, { headers: options.headers || {}, maxBytes: options.maxBytes, timeout: options.timeout, accept: options.accept, ...(!!options.method && { method: options.method, body: options.body }) });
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

// The keys and the provider in use (providerKey, activeProvider,
// imageLibraryAdminView, saveImageLibraryKey) are in
// modules/files/image-library-key.ts, re-exported above.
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
// Answers are kept per provider, query and page for the provider's time
// (modules/files/image-library-cache.ts).
const photoList = (provider: ImageProvider, ctx: ProviderContext, query: string, page: number) =>
  cached(`list\n${provider.id}\n${query}\n${page}`, provider.listCacheMs, (value) => value !== null && "photos" in value, () => provider.list(ctx, query, page));
const onePhoto = (provider: ImageProvider, ctx: ProviderContext, id: number | string, fresh = false) => {
  const key = `photo\n${provider.id}\n${id}`;
  if (fresh) forgetCached(key);
  return cached(key, provider.photoCacheMs, (value): value is ProviderPhoto | null => value === null || "downloads" in value, () => provider.photo(ctx, id));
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
  const answer = await ctx.get(url, { headers, maxBytes: THUMB_MAX_BYTES, timeout: 8000, accept: "image/webp,image/jpeg,image/png" });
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
  let failure: unknown;
  let failed = false;
  for (const url of photo.downloads) {
    try {
      const headers = provider.pictureHeaders ? await provider.pictureHeaders(ctx, url) : {};
      const answer = await ctx.get(url, { headers, maxBytes, timeout: 20_000, accept: "image/jpeg,image/png,image/webp" });
      return { answer, mime: pictureType(answer, url) };
    } catch (error) {
      failure = error;
      failed = true;
      if (error instanceof HttpError && (error.status === 429 || error.status === 400)) break;
    }
  }
  throw failed ? failure : new HttpError(502, "Die Bildbibliothek hat kein Bild geliefert.", { service: "image-library", host: provider.apiHost });
}

// Takes a picture into the page as a file (like an uploaded cover) with its
// attribution. The picture's data (addresses, author, licence) come from the
// provider by its id – nothing the browser sends ends up in a request or the
// credit.
const importSchema = z.object({ pageId: z.uuid(), rowId: z.uuid().nullish(), photoId: z.union([z.number(), z.string().max(100)]) });
export async function importPhoto(user: Identity, raw: z.input<typeof importSchema>) {
  const { provider, ctx } = await requireLibrary();
  const input = importSchema.parse(raw);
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
  await orm.insert(fileCreditsTable).values({
    file_id: fid,
    provider: credit.provider,
    author: credit.author,
    author_url: credit.authorUrl,
    source_url: credit.sourceUrl,
    title: credit.title || "",
    license: credit.license || "",
    license_url: credit.licenseUrl || "",
    created_at: Date.now(),
  });
  const placeholder = await placeholderForUpload(fid, mime, pageId, content);
  return { id: fid, url: `/api/files/${fid}`, name, mime, credit, ...(!!placeholder && { placeholder }) };
}
