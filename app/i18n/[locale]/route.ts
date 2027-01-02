// /i18n/<code>?v=<version>: the catalogue of one language as a script that
// registers it in the page (lib/i18n-catalogs-server.ts). Public – the
// sign-in page needs it too – and cached for a year under its version.
// &part=public: only the texts of pages like it (lib/public-texts.ts).
import { catalogScript } from "@/lib/i18n-catalogs-server";
export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ locale: string }> }) {
  const query = new URL(req.url).searchParams;
  const script = await catalogScript((await params).locale, query.get("part") === "public");
  if (!script) return new Response("Not found", { status: 404 });
  const current = query.get("v") === script.version;
  return new Response(script.body, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": current ? "public, max-age=31536000, immutable" : "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
