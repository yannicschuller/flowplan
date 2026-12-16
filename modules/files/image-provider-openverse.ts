// Openverse for the image library (#1128, modules/files/image-library.ts): openly
// licensed works, without a key. Anonymous requests are rate-limited by
// Openverse; with OPENVERSE_CLIENT_ID and OPENVERSE_CLIENT_SECRET (an app
// registered at POST /v1/auth_tokens/register/, confirmed by e-mail) the
// server takes a token (client credentials, POST /v1/auth_tokens/token/) for
// Openverse's higher limits. The credentials stay on the server; without
// them, or when no token comes, the requests go anonymously.
//
// Licences: only works that may be reused, also commercially and in a
// cover's crop – CC0, the Public Domain Mark, CC BY and CC BY-SA (asked for
// with `license=` and checked again for every result); never NC or ND, never
// works marked mature. What the licences require is stored and shown with
// the cover (modules/ui/cover-credit.ts): title, creator, the source's page and the
// licence's name with a link to its deed.
//
// Hosts. Openverse indexes works on many sites, and a result's `url` points
// at any of them. The server asks only:
// - api.openverse.org: /v1/images/ (search), /v1/images/<id>/ (one work),
//   /v1/images/<id>/thumb/ (Openverse's own thumbnail of a work, made by
//   Openverse from the original – the previews always come from here, so a
//   search never makes the server contact the works' sites),
//   /v1/auth_tokens/token/ (only with credentials);
// - for the picture taken as a cover, the work's `url` only when it lies on
//   a host of this documented allow-list with its URL pattern:
//   live.staticflickr.com (/<server>/<id>_<secret>[_<size>].<jpg|png>) and
//   upload.wikimedia.org (/wikipedia/commons/<x>/<xy>/<file>.<jpg|png|
//   webp>) – together the largest share of Openverse's images, both plain
//   static file hosts. Any other `url` is not followed: the cover is then
//   Openverse's thumbnail of it in full size (`full_size=true`), else its
//   normal thumbnail. The same happens when the original is larger than the
//   limit or does not answer. So no address an indexed site chose is ever
//   asked, except on the two hosts above.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { licenseLink, webLink, type CoverCredit } from "@/modules/ui/cover-credit";
import { clip, httpsUrl, noAnswer, parseJson, size, type ImageProvider, type ProviderContext, type ProviderPhoto } from "./image-provider";

export const OPENVERSE_API = "https://api.openverse.org";
const API_HOST = "api.openverse.org";
// Anonymous requests may ask for at most 20 results per page.
const PER_PAGE = 20;
// Without a query: landscapes, a fitting selection for covers.
const PICKS_QUERY = "landscape";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const LICENSES = ["cc0", "pdm", "by", "by-sa"] as const;
type License = (typeof LICENSES)[number];

// The hosts a work's own picture is taken from, each with its pattern.
export const OPENVERSE_IMAGE_HOSTS = {
  "live.staticflickr.com": /^\/\d{1,6}\/\d{1,15}_[0-9a-f]{4,20}(?:_[a-z0-9]{1,2})?\.(?:jpe?g|png)$/i,
  "upload.wikimedia.org": /^\/wikipedia\/commons\/[0-9a-f]\/[0-9a-f]{2}\/[A-Za-z0-9%._(),!~'*+-]{1,300}\.(?:jpe?g|png|webp)$/i,
};
const isOpenverseImageHost = (host: string): host is keyof typeof OPENVERSE_IMAGE_HOSTS => Object.hasOwn(OPENVERSE_IMAGE_HOSTS, host);
export function openversePicture(raw: z.JSONType | undefined) {
  const text = z.string().max(1000).safeParse(raw);
  const url = text.success ? httpsUrl(text.data) : null;
  if (!url || url.search || url.hash) return null;
  const pattern = isOpenverseImageHost(url.hostname) ? OPENVERSE_IMAGE_HOSTS[url.hostname] : null;
  return pattern && pattern.test(url.pathname) && !url.pathname.includes("..") ? url.href : null;
}
export function allowedOpenverseUrl(raw: string) {
  const url = httpsUrl(raw);
  if (!url) return false;
  if (url.hostname === API_HOST) return new RegExp(`^/v1/(images/|images/${UUID}/|images/${UUID}/thumb/|auth_tokens/token/)$`).test(url.pathname);
  return !!openversePicture(raw);
}
const thumbUrl = (id: string, full = false) => `${OPENVERSE_API}/v1/images/${id}/thumb/${full ? "?full_size=true" : ""}`;

/* ---------- Credentials (optional) ---------- */

const credentials = () => {
  const id = (process.env.OPENVERSE_CLIENT_ID || "").trim(),
    secret = (process.env.OPENVERSE_CLIENT_SECRET || "").trim();
  return id && secret ? { id, secret } : null;
};
export const openverseCredentials = () => !!credentials();
const tokens: typeof globalThis & { flowplanOpenverseToken?: { token: string; until: number; for: string } | null } = globalThis;
export function forgetOpenverseToken() {
  tokens.flowplanOpenverseToken = null;
}
// The Authorization header: a token while credentials are set, else none.
async function auth(ctx: ProviderContext): Promise<Record<string, string>> {
  const creds = credentials();
  if (!creds) return {};
  const held = tokens.flowplanOpenverseToken;
  if (held && held.for === creds.id && held.until > Date.now()) return { authorization: `Bearer ${held.token}` };
  try {
    const body = new URLSearchParams({ grant_type: "client_credentials", client_id: creds.id, client_secret: creds.secret }).toString();
    const answer = await ctx.get(`${OPENVERSE_API}/v1/auth_tokens/token/`, {
      method: "POST",
      body,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      maxBytes: 20_000,
      timeout: 8000,
      accept: "application/json",
    });
    const token = z.object({ access_token: z.string().min(8).max(500).regex(/^[\x21-\x7e]+$/), expires_in: z.number().positive() }).safeParse(parseJson(answer));
    if (!token.success) return {};
    // Renewed a minute early.
    tokens.flowplanOpenverseToken = { token: token.data.access_token, until: Date.now() + Math.max(0, token.data.expires_in - 60) * 1000, for: creds.id };
    return { authorization: `Bearer ${token.data.access_token}` };
  } catch {
    // Refused or unreachable: this request goes anonymously.
    return {};
  }
}

/* ---------- Works ---------- */

const imageSchema = z.object({
  id: z.string().regex(new RegExp(`^${UUID}$`)),
  title: z.string().max(2000).nullish(),
  foreign_landing_url: z.string().max(2000).nullish(),
  url: z.string().max(2000).nullish(),
  creator: z.string().max(2000).nullish(),
  creator_url: z.string().max(2000).nullish(),
  license: z.string().max(40),
  license_version: z.string().max(20).nullish(),
  license_url: z.string().max(500).nullish(),
  width: z.number().nullish(),
  height: z.number().nullish(),
  mature: z.boolean().nullish(),
});
type Work = z.infer<typeof imageSchema>;
const isLicense = (value: string): value is License => (LICENSES as readonly string[]).includes(value);
// The licence's name and deed ("CC BY 2.0", creativecommons.org/licenses/by/2.0/).
export function licenseOf(license: string, version: string | null | undefined, url: string | null | undefined) {
  if (!isLicense(license)) return null;
  const v = /^\d\.\d$/.test(version || "") ? version! : license === "cc0" || license === "pdm" ? "1.0" : "";
  const name = license === "cc0" ? `CC0 ${v}` : license === "pdm" ? `Public Domain Mark ${v}` : `CC ${license.toUpperCase()} ${v}`;
  const deed =
    licenseLink(url) ||
    (license === "cc0"
      ? "https://creativecommons.org/publicdomain/zero/1.0/"
      : license === "pdm"
        ? "https://creativecommons.org/publicdomain/mark/1.0/"
        : v
          ? `https://creativecommons.org/licenses/${license}/${v}/`
          : `https://creativecommons.org/licenses/${license}/4.0/`);
  return { name: name.trim(), url: deed };
}
function known(work: Work): ProviderPhoto | null {
  if (work.mature) return null;
  const license = licenseOf(work.license, work.license_version, work.license_url);
  if (!license) return null;
  const id = work.id.toLowerCase();
  const credit: CoverCredit = {
    provider: "openverse",
    author: clip(work.creator, 200),
    authorUrl: webLink(work.creator_url),
    sourceUrl: webLink(work.foreign_landing_url),
    title: clip(work.title, 200),
    license: license.name,
    licenseUrl: license.url,
  };
  const original = openversePicture(work.url);
  return {
    id,
    width: size(work.width),
    height: size(work.height),
    alt: clip(work.title, 300),
    color: "",
    src: id,
    downloads: [...(original ? [original] : []), thumbUrl(id, true), thumbUrl(id)],
    credit,
  };
}

export const openverse: ImageProvider = {
  id: "openverse",
  label: "Openverse",
  apiHost: API_HOST,
  // Anonymous requests reach only the first 240 results.
  maxPage: Math.floor(240 / PER_PAGE),
  // Kept an hour: the anonymous limits are per instance.
  listCacheMs: 3_600_000,
  photoCacheMs: 3_600_000,
  allowedUrl: allowedOpenverseUrl,
  async list(ctx: ProviderContext, query: string, page: number) {
    const params = new URLSearchParams({ q: query || PICKS_QUERY, page: String(page), page_size: String(PER_PAGE), license: LICENSES.join(","), aspect_ratio: "wide" });
    const answer = await ctx.get(`${OPENVERSE_API}/v1/images/?${params}`, { headers: await auth(ctx), maxBytes: 2_000_000, timeout: 10_000, accept: "application/json" });
    const body = z.object({ results: z.array(z.unknown()), page_count: z.number().nullish() }).safeParse(parseJson(answer));
    if (!body.success) throw noAnswer(API_HOST);
    const photos = body.data.results.flatMap((raw) => {
      const work = imageSchema.safeParse(raw);
      return work.success ? (known(work.data) ?? []) : [];
    });
    return { photos, more: page < (body.data.page_count || 0) && page < openverse.maxPage };
  },
  photoId: z.string().trim().toLowerCase().regex(new RegExp(`^${UUID}$`)),
  async photo(ctx: ProviderContext, id: number | string) {
    const answer = await ctx.get(`${OPENVERSE_API}/v1/images/${String(id)}/`, { headers: await auth(ctx), maxBytes: 200_000, timeout: 8000, accept: "application/json" });
    const work = imageSchema.safeParse(parseJson(answer));
    if (!work.success || work.data.id.toLowerCase() !== String(id)) throw noAnswer(API_HOST);
    const found = known(work.data);
    // A work whose licence we don't take is as good as gone.
    if (!found) throw new HttpError(404, "Dieses Foto gibt es nicht (mehr).");
    return found;
  },
  // A result's `src` is the work's id; the thumbnail is Openverse's own.
  thumbnailUrl: (src: string) => (new RegExp(`^${UUID}$`).test(src) ? thumbUrl(src) : null),
  // The token goes along to Openverse's own thumbnails, never to the works' hosts.
  pictureHeaders: async (ctx: ProviderContext, url: string) => (httpsUrl(url)?.hostname === API_HOST ? await auth(ctx) : {}),
  keyRefused: (answer) => answer.status === 401 || answer.status === 403,
};
