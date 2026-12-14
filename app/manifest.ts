import type { MetadataRoute } from "next";
import { cookies, headers } from "next/headers";
import { LOCALE_COOKIE, pickLocale, translate } from "@/lib/i18n";
import { ensureCatalog } from "@/lib/i18n-catalogs-server";
import { brandFor, type Brand } from "@/lib/branding";
import { webManifest } from "@/lib/web-manifest";

// The web app manifest in the reader's language: name, description and the
// shortcuts of the installed app (long press on its icon). Name, short
// name, colour and icons follow the branding of the request's host
// (#1127, lib/branding.ts, lib/web-manifest.ts). The answer depends on the
// host: proxy.ts adds Vary: Host, and as a dynamic route it is not kept by
// shared caches; each host is its own origin for the browser and its
// service worker anyway.
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const head = await headers();
  const locale = pickLocale((await cookies()).get(LOCALE_COOKIE)?.value, head.get("accept-language"));
  await ensureCatalog(locale);
  let brand: Brand | null = null;
  try {
    brand = await brandFor(head.get("host"));
  } catch {}
  return webManifest(translate(locale), brand);
}
