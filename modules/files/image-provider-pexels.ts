// Pexels for the image library (#831, modules/files/image-library.ts). Two hosts,
// each with fixed URL patterns: api.pexels.com (/v1/search, /v1/curated,
// /v1/photos/<id>) and images.pexels.com (/photos/<id>/<file>.<jpeg|jpg|
// png|webp> with our own size parameters). The key goes only to
// api.pexels.com, in the Authorization header. Pexels' guidelines: credit
// the photographer and Pexels with links (modules/ui/cover-credit.ts).
import { z } from "zod";
import { pexelsLink, type CoverCredit } from "@/modules/ui/cover-credit";
import { clip, httpsUrl, noAnswer, parseJson, size, type ImageProvider, type ProviderContext, type ProviderPhoto } from "./image-provider";

export const PEXELS_API = "https://api.pexels.com";
export const PEXELS_IMAGES = "https://images.pexels.com";
const API_HOST = "api.pexels.com",
  IMAGE_HOST = "images.pexels.com";
const PER_PAGE = 24;
// The stored cover: about as wide as Pexels' "large2x" (1880 px), enough for
// a full-width cover on a large screen.
const COVER_WIDTH = 1920;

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
export const pictureUrl = (path: string, kind: keyof typeof sizes) => `${PEXELS_IMAGES}${path}?${sizes[kind]}`;

export function allowedPexelsUrl(raw: string) {
  const url = httpsUrl(raw);
  if (!url) return false;
  if (url.hostname === API_HOST) return /^\/v1\/(search|curated|photos\/\d{1,12})$/.test(url.pathname);
  if (url.hostname === IMAGE_HOST) return !!photoPath(url.pathname);
  return false;
}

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
// The original's path on images.pexels.com, when it is one we take.
function originalPath(photo: PexelsPhoto) {
  const url = httpsUrl(photo.src.original);
  const found = url && url.hostname === IMAGE_HOST ? photoPath(url.pathname) : null;
  return found && found.id === String(photo.id) ? found.path : null;
}
function creditFor(photo: PexelsPhoto): CoverCredit {
  return {
    provider: "pexels",
    author: clip(photo.photographer, 200) || "Pexels",
    authorUrl: pexelsLink(photo.photographer_url),
    sourceUrl: pexelsLink(photo.url),
  };
}
// Only photos whose picture lives on images.pexels.com under their own id.
function known(photo: PexelsPhoto): ProviderPhoto | null {
  const path = originalPath(photo);
  if (!path) return null;
  return {
    id: photo.id,
    width: size(photo.width),
    height: size(photo.height),
    alt: clip(photo.alt, 300),
    color: /^#[0-9a-f]{6}$/i.test(photo.avg_color || "") ? photo.avg_color!.toLowerCase() : "",
    src: path,
    downloads: [pictureUrl(path, "cover")],
    credit: creditFor(photo),
  };
}

export const pexels: ImageProvider = {
  id: "pexels",
  label: "Pexels",
  apiHost: API_HOST,
  maxPage: 50,
  // Pexels' hourly limit is per key, i.e. per instance.
  listCacheMs: 10 * 60_000,
  photoCacheMs: 0,
  allowedUrl: allowedPexelsUrl,
  // Search, or Pexels' curated photos without a query; each entry is
  // checked on its own, an odd one does not cost the rest.
  async list(ctx: ProviderContext, query: string, page: number) {
    const params = new URLSearchParams({ per_page: String(PER_PAGE), page: String(page) });
    if (query) {
      params.set("query", query);
      params.set("orientation", "landscape");
    }
    const answer = await ctx.get(`${PEXELS_API}/v1/${query ? "search" : "curated"}?${params}`, { headers: { authorization: ctx.key }, maxBytes: 2_000_000, timeout: 8000, accept: "application/json" });
    const body = z.object({ photos: z.array(z.unknown()), next_page: z.string().nullish() }).safeParse(parseJson(answer));
    if (!body.success) throw noAnswer(API_HOST);
    const photos = body.data.photos.flatMap((raw) => {
      const photo = photoSchema.safeParse(raw);
      return photo.success ? (known(photo.data) ?? []) : [];
    });
    return { photos, more: !!body.data.next_page && page < pexels.maxPage };
  },
  photoId: z.coerce.number().int().positive().max(999_999_999_999),
  async photo(ctx: ProviderContext, id: number | string) {
    const answer = await ctx.get(`${PEXELS_API}/v1/photos/${Number(id)}`, { headers: { authorization: ctx.key }, maxBytes: 200_000, timeout: 8000, accept: "application/json" });
    const photo = photoSchema.safeParse(parseJson(answer));
    if (!photo.success || photo.data.id !== Number(id)) throw noAnswer(API_HOST);
    return known(photo.data);
  },
  thumbnailUrl(src: string) {
    const found = photoPath(src);
    return found ? pictureUrl(found.path, "thumb") : null;
  },
  keyRefused: (answer) => answer.status === 401 || answer.status === 403,
};
