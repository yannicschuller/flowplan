// The display in a browser (#1474): lib/displays/web/page.ts. Public – who
// opens it gets a pairing code and nothing else; its files are static
// (public/display).
import { DEFAULT_APP_NAME, requestBrand } from "@/lib/branding";
import { mediaServerOrigins } from "@/lib/calls/media-config";
import { localeOfRequest } from "@/lib/content-locale";
import { displayPage, displayPolicy } from "@/lib/displays/web/page";
import { ensureCatalog } from "@/lib/i18n-catalogs-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const locale = localeOfRequest(req);
  await ensureCatalog(locale);
  const name = (await requestBrand())?.appName || DEFAULT_APP_NAME;
  return new Response(displayPage(locale, name, process.env.FLOWPLAN_VERSION || ""), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "Content-Security-Policy": displayPolicy(mediaServerOrigins()), Vary: "Accept-Language, Cookie" },
  });
}
