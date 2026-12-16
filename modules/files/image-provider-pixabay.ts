// Pixabay for the image library (#1128, modules/files/image-library.ts), with an
// administrator's API key (sealed like the Pexels key, or PIXABAY_API_KEY).
// Pixabay's API terms, as followed here:
// - no hotlinking: pictures are downloaded by this server – thumbnails
//   through GET /api/image-library/thumb, a chosen picture stored as a file
//   of the page; browsers never load anything from Pixabay;
// - answers are cached for 24 hours (search pages and single pictures, the
//   same for everyone);
// - Pixabay is named as the source: the credit on the cover ("Bild von X
//   auf Pixabay", modules/ui/cover-credit.ts) and the note in the dialog.
// Hosts and URL patterns: pixabay.com/api/ (the API; the key travels in
// its query, as Pixabay's API requires – it is never logged and never
// leaves the server), pixabay.com/get/<token>.<jpg|png> (the
// webformatURL and largeImageURL the API hands out) and
// cdn.pixabay.com/photo/<yyyy>/<mm>/<dd>/<hh>/<mm>/<name>.<jpg|png>
// (previewURL). Nothing else, no redirects.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { pixabayLink, type CoverCredit } from "@/modules/ui/cover-credit";
import { clip, httpsUrl, noAnswer, parseJson, size, type ImageProvider, type ProviderContext, type ProviderPhoto } from "./image-provider";

export const PIXABAY_API = "https://pixabay.com/api/";
const API_HOST = "pixabay.com",
  CDN_HOST = "cdn.pixabay.com";
const PER_PAGE = 24;

// A picture's address the API hands out, when it is one we take.
export function pixabayPicture(raw: z.JSONType | undefined) {
  const text = z.string().max(1000).safeParse(raw);
  const url = text.success ? httpsUrl(text.data) : null;
  if (!url || url.search || url.hash) return null;
  if (url.hostname === API_HOST && /^\/get\/[A-Za-z0-9_-]{1,300}\.(jpe?g|png)$/i.test(url.pathname)) return url.href;
  if (url.hostname === CDN_HOST && /^\/photo\/\d{4}\/\d{2}\/\d{2}\/\d{2}\/\d{2}\/[A-Za-z0-9][A-Za-z0-9_-]{0,200}\.(jpe?g|png)$/i.test(url.pathname)) return url.href;
  return null;
}
export function allowedPixabayUrl(raw: string) {
  const url = httpsUrl(raw);
  if (!url) return false;
  if (url.hostname === API_HOST && url.pathname === "/api/") return true;
  return !!pixabayPicture(raw);
}

const hitSchema = z.object({
  id: z.number().int().positive(),
  pageURL: z.string().max(500).nullish(),
  tags: z.string().max(1000).nullish(),
  previewURL: z.string().max(1000).nullish(),
  webformatURL: z.string().max(1000).nullish(),
  largeImageURL: z.string().max(1000).nullish(),
  imageWidth: z.number().nullish(),
  imageHeight: z.number().nullish(),
  user: z.string().max(200).nullish(),
  user_id: z.number().int().nonnegative().nullish(),
});
type Hit = z.infer<typeof hitSchema>;
function creditFor(hit: Hit): CoverCredit {
  const user = clip(hit.user, 200);
  return {
    provider: "pixabay",
    author: user || "Pixabay",
    // The uploader's profile: pixabay.com/users/<name>-<id>/.
    authorUrl: user && hit.user_id ? pixabayLink(`https://pixabay.com/users/${encodeURIComponent(user)}-${hit.user_id}/`) : "",
    sourceUrl: pixabayLink(hit.pageURL),
  };
}
function known(hit: Hit): ProviderPhoto | null {
  // The thumbnail: the 640 px "webformat" (the 150 px preview as fallback);
  // the cover: the 1280 px "large" picture, else the webformat.
  const web = pixabayPicture(hit.webformatURL),
    large = pixabayPicture(hit.largeImageURL),
    preview = pixabayPicture(hit.previewURL);
  const src = web || preview;
  const downloads = [large, web].filter((u): u is string => !!u);
  if (!src || !downloads.length) return null;
  return { id: hit.id, width: size(hit.imageWidth), height: size(hit.imageHeight), alt: clip(hit.tags, 300), color: "", src, downloads, credit: creditFor(hit) };
}
function hits(data: z.JSONType) {
  const body = z.object({ totalHits: z.number().nullish(), hits: z.array(z.unknown()) }).safeParse(data);
  if (!body.success) throw noAnswer(API_HOST);
  const found = body.data.hits.flatMap((raw) => {
    const hit = hitSchema.safeParse(raw);
    return hit.success ? [hit.data] : [];
  });
  return { found, total: body.data.totalHits || 0 };
}

export const pixabay: ImageProvider = {
  id: "pixabay",
  label: "Pixabay",
  apiHost: API_HOST,
  // Pixabay serves at most 500 results of a search.
  maxPage: Math.floor(500 / PER_PAGE),
  listCacheMs: 24 * 3_600_000,
  photoCacheMs: 24 * 3_600_000,
  allowedUrl: allowedPixabayUrl,
  // Search, or – without a query – Pixabay's "Editor's Choice" photos.
  async list(ctx: ProviderContext, query: string, page: number) {
    const params = new URLSearchParams({ key: ctx.key, image_type: "photo", safesearch: "true", per_page: String(PER_PAGE), page: String(page) });
    if (query) {
      params.set("q", query);
      params.set("orientation", "horizontal");
    } else params.set("editors_choice", "true");
    const { found, total } = hits(parseJson(await ctx.get(`${PIXABAY_API}?${params}`, { maxBytes: 2_000_000, timeout: 8000, accept: "application/json" })));
    return { photos: found.flatMap((hit) => known(hit) ?? []), more: page * PER_PAGE < total && page < pixabay.maxPage };
  },
  photoId: z.coerce.number().int().positive().max(999_999_999_999),
  async photo(ctx: ProviderContext, id: number | string) {
    const params = new URLSearchParams({ key: ctx.key, id: String(Number(id)) });
    const { found } = hits(parseJson(await ctx.get(`${PIXABAY_API}?${params}`, { maxBytes: 200_000, timeout: 8000, accept: "application/json" })));
    const hit = found.find((h) => h.id === Number(id));
    if (!hit) throw new HttpError(404, "Dieses Foto gibt es nicht (mehr).");
    return known(hit);
  },
  // A result's `src` is the picture's full address on Pixabay.
  thumbnailUrl: (src: string) => pixabayPicture(src),
  // Pixabay answers a wrong key with 400 "[ERROR 400] Invalid or missing API key".
  keyRefused: (answer) => answer.status === 401 || answer.status === 403 || (answer.status === 400 && /api key/i.test(answer.data.toString("utf8").slice(0, 500))),
};
