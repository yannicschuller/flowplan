// The addresses /book/<page> and /book/<page>/<type> (#1655): small letters,
// digits and single hyphens. Alone, so that proxy.ts loads nothing else.
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// /book/m/… is a visitor's own link; the others are kept free for later.
const RESERVED = new Set(["book", "team", "link", "embed", "api", "new"]);
export const reservedPageSlug = (s: string) => RESERVED.has(s);
export const validPageSlug = (s: string) => s.length >= 3 && s.length <= 60 && SLUG.test(s) && !reservedPageSlug(s);
export const validTypeSlug = (s: string) => s.length >= 1 && s.length <= 60 && SLUG.test(s);
