// /display/texts/<language>: the display page's texts in the language the
// administration chose for the display (modules/displays/web/texts.ts).
import { displayTexts } from "@/modules/displays/web/texts";
import { ensureCatalog } from "@/modules/i18n/i18n-catalogs-server";
import { isLocale } from "@/modules/i18n/i18n";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) return new Response("Not found", { status: 404 });
  await ensureCatalog(locale);
  return Response.json(displayTexts(locale), { headers: { "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" } });
}
