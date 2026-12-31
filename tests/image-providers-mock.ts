// Local stand-ins for Openverse and Pixabay (#1128, lib/image-provider-*.ts):
// answer the image library's requests in place of api.openverse.org, the
// works' hosts (live.staticflickr.com, upload.wikimedia.org), pixabay.com
// and cdn.pixabay.com (setImageLibraryFetch), record every request and never
// touch the network.
import type { LibraryFetch } from "../lib/image-library";
import { pngWithExif } from "./pexels-mock";

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const work = (n: number, extra: Record<string, unknown> = {}) => ({
  id: uuid(n),
  title: `Work ${n}`,
  indexed_on: "2024-01-01T00:00:00Z",
  foreign_landing_url: `https://www.flickr.com/photos/someone/${n}`,
  url: `https://live.staticflickr.com/65535/${1000 + n}_abcdef12_b.jpg`,
  creator: `Creator ${n}`,
  creator_url: `https://www.flickr.com/photos/someone`,
  license: "by",
  license_version: "2.0",
  license_url: "https://creativecommons.org/licenses/by/2.0/",
  provider: "flickr",
  source: "flickr",
  attribution: "ignored",
  mature: false,
  thumbnail: `https://api.openverse.org/v1/images/${uuid(n)}/thumb/`,
  width: 4000,
  height: 3000,
  ...extra,
});
export const hit = (n: number, extra: Record<string, unknown> = {}) => ({
  id: n,
  pageURL: `https://pixabay.com/photos/flower-${n}/`,
  type: "photo",
  tags: `flower, nature ${n}`,
  previewURL: `https://cdn.pixabay.com/photo/2013/10/15/09/12/flower-${n}_150.jpg`,
  webformatURL: `https://pixabay.com/get/g${n}abc_640.jpg`,
  largeImageURL: `https://pixabay.com/get/g${n}abc_1280.jpg`,
  imageWidth: 4000,
  imageHeight: 3000,
  user: `user${n}`,
  user_id: 4000 + n,
  ...extra,
});

type Call = { url: string; headers: Record<string, string>; maxBytes: number; accept: string; method?: string; body?: string };
export function providersMock(options: { works?: ReturnType<typeof work>[]; hits?: ReturnType<typeof hit>[] } = {}) {
  const calls: Call[] = [];
  const state = {
    works: options.works ?? [work(1), work(2), work(3)],
    hits: options.hits ?? [hit(11), hit(12)],
    image: pngWithExif(),
    // Per host, or host and path prefix ("pixabay.com/get/"): a status to answer instead (e.g. 404, 500).
    failHost: {} as Record<string, number>,
    pixabayKey: "",
    openverseStatus: 200,
    tokenStatus: 200,
  };
  const json = (value: unknown, status = 200) => ({ status, type: "application/json", data: Buffer.from(JSON.stringify(value)) });
  const picture = () => ({ status: 200, type: "image/png", data: state.image });
  const fetch: LibraryFetch = async (raw, request) => {
    calls.push({ url: raw, headers: request.headers, maxBytes: request.maxBytes, accept: request.accept, method: request.method, body: request.body });
    const url = new URL(raw);
    const failing = Object.entries(state.failHost).find(([prefix]) => `${url.hostname}${url.pathname}`.startsWith(prefix));
    if (failing) return { status: failing[1], type: "text/plain", data: Buffer.from("no") };
    if (url.hostname === "api.openverse.org") {
      // As the real API (Django REST framework with a JSON and an HTML
      // renderer): 406 unless the Accept header takes one of these, for
      // thumbnails too, although they are pictures (#1960).
      if (!request.accept.split(",").some((type) => ["*/*", "application/*", "application/json", "text/*", "text/html"].includes(type.split(";")[0].trim())))
        return json({ detail: "Could not satisfy the request Accept header." }, 406);
      if (url.pathname === "/v1/auth_tokens/token/") return state.tokenStatus === 200 ? json({ access_token: "ovtoken-1234567890", scope: "read write", expires_in: 36000, token_type: "Bearer" }) : json({}, state.tokenStatus);
      if (state.openverseStatus !== 200) return json({}, state.openverseStatus);
      if (url.pathname === "/v1/images/") {
        const q = url.searchParams.get("q") || "";
        const found = q === "nothing" ? [] : state.works;
        return json({ result_count: found.length, page_count: found.length ? 3 : 0, page_size: 20, page: Number(url.searchParams.get("page")), results: found });
      }
      const thumb = /^\/v1\/images\/([0-9a-f-]{36})\/thumb\/$/.exec(url.pathname);
      if (thumb) return picture();
      const one = /^\/v1\/images\/([0-9a-f-]{36})\/$/.exec(url.pathname);
      if (one) {
        const found = state.works.find((w) => w.id === one[1]);
        return found ? json(found) : json({ detail: "Not found." }, 404);
      }
      return json({}, 404);
    }
    if (url.hostname === "live.staticflickr.com" || url.hostname === "upload.wikimedia.org" || url.hostname === "cdn.pixabay.com") {
      if (state.image.length > request.maxBytes) throw new Error("Antwort zu groß.");
      return picture();
    }
    if (url.hostname === "pixabay.com") {
      if (url.pathname.startsWith("/get/")) {
        if (state.image.length > request.maxBytes) throw new Error("Antwort zu groß.");
        return picture();
      }
      if (url.pathname !== "/api/") return json({}, 404);
      if (url.searchParams.get("key") !== state.pixabayKey) return { status: 400, type: "text/html", data: Buffer.from("[ERROR 400] Invalid or missing API key (https://pixabay.com/api/docs/).") };
      const id = url.searchParams.get("id");
      if (id) {
        const found = state.hits.filter((h) => h.id === Number(id));
        return found.length ? json({ total: 1, totalHits: 1, hits: found }) : { status: 400, type: "text/html", data: Buffer.from("[ERROR 400] Invalid id") };
      }
      const q = url.searchParams.get("q") || "";
      const found = q === "nothing" ? [] : state.hits;
      return json({ total: found.length, totalHits: q ? 100 : found.length, hits: found });
    }
    throw new Error(`unexpected host ${url.hostname}`);
  };
  return { fetch, calls, state };
}
