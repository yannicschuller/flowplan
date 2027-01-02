// The address of a small version of an uploaded picture (drawn by the
// server, lib/small-pictures.ts): `?small=<edge>` on the address of the
// file, in the app and behind a share link. Tiles, table cells, covers and
// list icons ask for it instead of a phone's original of several megabytes;
// viewers, downloads and editors keep the original. Pure, for the server,
// the browser and the service worker's mirror (public/sw.js).

// A small version fills a square of this edge, in pixels: list icons; tiles,
// thumbnails of a table and pictures of a message; covers of gallery cards.
// Only these, so nobody can fill the disk with sizes.
export const SMALL_EDGES = [96, 480, 960] as const;
export type SmallEdge = (typeof SMALL_EDGES)[number];

export function smallEdge(params: URLSearchParams): SmallEdge | null {
  const wanted = params.get("small");
  return SMALL_EDGES.find((edge) => String(edge) === wanted) ?? null;
}

const OWN_PICTURE = /^(\/api\/(?:share\/[^/?#]+\/)?files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(#.*)?$/i;
// Formats without a small version, where the name tells: an animation would
// stand still, a drawing is small and sharp as it is.
const AS_IT_IS = /\.(gif|svg)$/i;

// The same address for anything else: pictures of the web, encrypted ones
// (blob:), earlier versions and cut pictures (they have a query).
export function smallPictureUrl<T extends string | null | undefined>(src: T, edge: SmallEdge, name?: string | null): T {
  const own = src && !(name && AS_IT_IS.test(name)) ? OWN_PICTURE.exec(src) : null;
  return own ? (`${own[1]}?small=${edge}${own[2] ?? ""}` as T) : src;
}

// The picture itself behind such an address, as an <img> of the page has it.
export const wholePictureUrl = (src: string) =>
  src.replace(/^(\/api\/(?:share\/[^/?#]+\/)?files\/[^/?#]+)\?small=\d+(?:&([^#]+))?(?=#|$)/, (_, file, rest) => (rest ? `${file}?${rest}` : file));
