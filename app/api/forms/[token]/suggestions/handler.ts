// Earlier answers for a form's text question while typing (#374,
// modules/forms/form-suggestions.ts). Internal to the form page, outside the token API.
import { serverError } from "@/modules/platform/request-context";
import { activeUserFromRequest } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { formSuggestions, SUGGESTION_MAX_LENGTH } from "@/modules/forms/form-suggestions";

async function handleGET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const headers = { "cache-control": "no-store" };
  try {
    const { token } = await params;
    const url = new URL(req.url);
    const field = (url.searchParams.get("field") || "").slice(0, 100);
    const query = (url.searchParams.get("q") || "").slice(0, SUGGESTION_MAX_LENGTH);
    const user = await activeUserFromRequest(req);
    return Response.json({ suggestions: await formSuggestions(token, user, field, query) }, { headers });
  } catch (e) {
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Vorschläge konnten nicht geladen werden." },
      { status: e instanceof HttpError ? e.status : serverError(e), headers },
    );
  }
}
export const GET = withRequestLocale(handleGET);
