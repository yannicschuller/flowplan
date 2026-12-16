// A local stand-in for Pexels (#831, modules/files/image-library.ts): answers the
// image library's requests in place of api.pexels.com and images.pexels.com
// (setPexelsFetch), records every request and never touches the network.
import type { JsonValue } from "../modules/shared/json-value";
import type { PexelsFetch } from "../modules/files/image-library";

// A 1×1 PNG with an eXIf chunk (metadata the upload path strips).
const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64");
export const EXIF_MARK = "GPS-SECRET-LOCATION";
export function pngWithExif() {
  const exif = Buffer.from(EXIF_MARK, "latin1");
  const chunk = Buffer.alloc(12 + exif.length);
  chunk.writeUInt32BE(exif.length, 0);
  chunk.write("eXIf", 4, "latin1");
  exif.copy(chunk, 8);
  // IHDR is 8 (signature) + 25 bytes long; the eXIf chunk goes right after it.
  return Buffer.concat([PNG_1X1.subarray(0, 33), chunk, PNG_1X1.subarray(33)]);
}

export type MockPhoto = { id: number; photographer?: string; photographer_url?: string; url?: string; alt?: string; original?: string };
export const photo = (id: number, extra: Partial<MockPhoto> = {}) => ({
  id,
  width: 4000,
  height: 3000,
  url: extra.url ?? `https://www.pexels.com/photo/test-${id}/`,
  photographer: extra.photographer ?? `Photographer ${id}`,
  photographer_url: extra.photographer_url ?? `https://www.pexels.com/@photographer-${id}`,
  avg_color: "#AABBCC",
  alt: extra.alt ?? `Photo ${id}`,
  src: { original: extra.original ?? `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg`, large2x: "unused" },
});

export function pexelsMock(options: { photos?: ReturnType<typeof photo>[]; curated?: ReturnType<typeof photo>[]; status?: number } = {}) {
  const calls: { url: string; headers: Record<string, string>; maxBytes: number }[] = [];
  const state = { photos: options.photos ?? [photo(101), photo(102), photo(103)], curated: options.curated ?? [photo(201), photo(202)], status: options.status ?? 200, image: pngWithExif() };
  const json = (value: JsonValue) => ({ status: state.status, type: "application/json", data: Buffer.from(JSON.stringify(value)) });
  const fetch: PexelsFetch = async (raw, request) => {
    calls.push({ url: raw, headers: request.headers, maxBytes: request.maxBytes });
    const url = new URL(raw);
    if (url.hostname === "images.pexels.com") {
      if (state.image.length > request.maxBytes) throw new Error("Antwort zu groß.");
      return { status: state.status, type: "image/png", data: state.image };
    }
    if (url.hostname !== "api.pexels.com") throw new Error(`unexpected host ${url.hostname}`);
    if (url.pathname === "/v1/search") {
      const q = url.searchParams.get("query") || "";
      const found = q === "nothing" ? [] : state.photos;
      return json({ page: Number(url.searchParams.get("page")), per_page: 24, total_results: found.length, photos: found, next_page: found.length && url.searchParams.get("page") === "1" ? "https://api.pexels.com/v1/search?page=2" : undefined });
    }
    if (url.pathname === "/v1/curated") return json({ page: 1, per_page: 24, photos: state.curated, next_page: null });
    const one = /^\/v1\/photos\/(\d+)$/.exec(url.pathname);
    if (one) {
      const found = [...state.photos, ...state.curated].find((p) => p.id === Number(one[1]));
      return found ? json(found) : { status: 404, type: "application/json", data: Buffer.from("{}") };
    }
    return { status: 404, type: "text/plain", data: Buffer.from("not found") };
  };
  return { fetch, calls, state };
}
