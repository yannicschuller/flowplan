// The pages people open without the app (sign-in, booking, form, shared
// page), often once: of a language beyond German and English they load only
// the texts such pages show before the first paint (locales/generated/
// public-texts.json, `npm run i18n` lists their files), a tenth of the
// catalogue. The rest follows when it is needed (lib/i18n-whole.ts).
// proxy.ts tells the layout with this header; without it a page gets the
// whole catalogue.
export const PUBLIC_TEXTS_HEADER = "x-flowplan-public-texts";
const PAGES = /^\/(?:login|register|reset|(?:book|forms|ticket|collect|share)\/.+)$/;
// "/" with a session is the app (cookieName in lib/auth.ts), else the sign-in.
const SESSION = /(?:^|;\s*)flowplan_session=[^;\s]/;

export function markPublicTexts(headers: Headers, path: string) {
  headers.delete(PUBLIC_TEXTS_HEADER);
  if (PAGES.test(path) || (path === "/" && !SESSION.test(headers.get("cookie") ?? ""))) headers.set(PUBLIC_TEXTS_HEADER, "1");
}
