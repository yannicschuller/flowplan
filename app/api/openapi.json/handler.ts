import { identityFromRequest } from "@/modules/auth/auth";
import { pickLocale } from "@/modules/i18n/i18n";
import { ensureCatalog } from "@/modules/i18n/i18n-catalogs-server";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { apiDocsAllowed, publicApiDocs } from "@/modules/admin/instance-disclosure";
import { openApiDocument } from "@/modules/api/openapi";

// The OpenAPI description of the API (modules/api/openapi.ts): for signed-in people
// and API tokens, so tools and the SDK generators fetch it with a token.
// Instances that want it public set FLOWPLAN_PUBLIC_API_DOCS=true; visitors
// then see the major version only (modules/admin/instance-disclosure.ts).
export async function GET(request: Request) {
  const identity = await identityFromRequest(request);
  if (!apiDocsAllowed(identity)) {
    const locale = pickLocale(null, request.headers.get("accept-language"));
    await ensureCatalog(locale);
    return Response.json(
      { error: localizedMessage("Bitte melde dich an.", locale) },
      { status: 401, headers: { "Cache-Control": "no-store", "WWW-Authenticate": "Bearer" } },
    );
  }
  const signedIn = !!identity && !identity.twoFactorSetup;
  const open = publicApiDocs();
  return new Response(JSON.stringify(openApiDocument({ exactVersion: signedIn }), null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      // The exact version depends on the signed-in session.
      "Cache-Control": "private, no-store",
      ...(open ? { "Access-Control-Allow-Origin": "*" } : {}),
    },
  });
}
