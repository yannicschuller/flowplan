import { cookies, headers } from "@/modules/platform/http-context";
import { LOCALE_COOKIE, pickLocale, translate } from "@/modules/i18n/i18n";
import { ensureCatalog } from "@/modules/i18n/i18n-catalogs-server";
import { brandFor } from "@/modules/publishing/branding";
import { webManifest } from "@/modules/publishing/web-manifest";

// The web app manifest in the reader's language: name, description and the
// shortcuts of the installed app (long press on its icon). Name, short
// name, colour and icons follow the branding of the request's host
// (#1127, modules/publishing/branding.ts, modules/publishing/web-manifest.ts). The answer depends on the
// host: src/server/resources.ts adds Vary: Host, and as a dynamic route it is not kept by
// shared caches; each host is its own origin for the browser and its
// service worker anyway.
export default async function manifest() {
  const head = await headers();
  const locale = pickLocale((await cookies()).get(LOCALE_COOKIE)?.value, head.get("accept-language"));
  await ensureCatalog(locale);
  const brand = await brandFor(head.get("host")).catch((error: unknown) => {
    console.warn("Manifest: branding failed, using the default", error);
    return null;
  });
  return webManifest(translate(locale), brand);
}
