// The HTML of a document on a shared or published page – the page itself,
// a record's page and each entry of a database's Feed view (#899) – through
// one pipeline: published links and files, linked databases, block
// extensions the owners allow on published pages, short links on a custom
// domain, and pictures of handwriting.
import { cleanHtml } from "./document-server";
import { withInkPictures } from "./ink-export";
import { withFlowletFigures } from "./flowlet-snapshots";
import { flowletIdsIn } from "./flowlet-copy";
import { withPictureRoom } from "./published-pictures";
import { publishedLibraryBlocks } from "./page-blocks-server";
import { publishedHtml } from "./publication";
import { withPublicEmbeds } from "./public-embeds";
import { withReadMemo } from "./read-memo";
import type { ClockHours } from "./clock-pref";
import { contentLocale, withContentLocale } from "./content-locale";
import { ensureCatalog } from "./i18n-catalogs-server";
import type { Locale } from "./i18n";
import type { Page } from "./types";

// Blocks of block extensions their owners did not allow on published pages
// keep only their text.
export function withPublicPlugins(value: string, shown: Set<string>) {
  if (!value.includes("data-plugin")) return value;
  return cleanHtml(value, (tagName, attribs) => {
    if (!attribs["data-plugin"] || shown.has(attribs["data-plugin"])) return { tagName, attribs };
    const attrs = { ...attribs };
    for (const key of ["data-plugin", "data-plugin-type", "data-plugin-data", "data-plugin-bindings", "data-plugin-version"]) delete attrs[key];
    return { tagName, attribs: attrs };
  });
}
// Links inside the documents use the short addresses on a custom domain.
export function shortShareLinks(value: string, token: string, customHost: boolean) {
  return customHost ? value.replaceAll(`"/share/${token}/`, '"/').replaceAll(`"/share/${token}"`, '"/"') : value;
}

type PublicDocumentOptions = {
  token: string;
  pages: Page[];
  page: Page;
  // The record whose content this is (its page, or an entry of a feed).
  row?: string;
  plugins: Set<string>;
  customHost: boolean;
  // The reader's clock for embedded tables' dates (#1276).
  hours?: ClockHours;
  // The reader's language, for the words Flowplan itself adds (#1318).
  locale?: Locale;
};
export async function publicDocumentHtml(html: string, options: PublicDocumentOptions) {
  const locale = options.locale ?? contentLocale();
  await ensureCatalog(locale);
  return await withContentLocale(locale, () => withReadMemo(() => documentHtml(html, options)));
}
async function documentHtml(html: string, options: PublicDocumentOptions) {
  const { token, pages, page, row } = options;
  const embedded = await withPublicEmbeds(await publishedHtml(publishedLibraryBlocks(html, page.id, pages), token, pages), html, token, pages, row ? { database: page.id, row } : undefined, options.hours, contentLocale());
  const shown = new Set([...options.plugins, ...(await flowletIdsIn(embedded))]);
  const drawn = await withInkPictures(shortShareLinks(withPublicPlugins(embedded, shown), token, options.customHost), page, row ? { row } : {});
  // Flowlets as their still pictures, last: nothing cleans or rewrites them.
  return await withFlowletFigures(await withPictureRoom(drawn, token), { page, rowId: row });
}
