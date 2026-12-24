// "Inhalt melden" (modules/publishing/content-reports.ts): a visitor's report of a public
// page or form, without an account. JSON from the report form
// (modules/publishing/ui/report-form.tsx) answers JSON; the plain form without
// JavaScript posts application/x-www-form-urlencoded and is sent on to the
// confirmation (303). No cookie is read or set, no address stored.
import { storedObject } from "@/modules/shared/stored-object";
import { httpRedirect } from "@/modules/platform/http-redirect";
import { z } from "zod";
import { checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { reportHref, submitReport } from "@/modules/publishing/content-reports";
import type { JsonValue } from "@/modules/shared/json-value";

const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
// The fields of the plain form, as the JSON form sends them.
function fromForm(text: string) {
  const form = new URLSearchParams(text);
  const value = (key: string) => form.get(key) || undefined;
  return {
    share: value("share"),
    page: value("page"),
    row: value("row"),
    form: value("form"),
    collect: value("collect"),
    reason: value("reason"),
    explanation: value("explanation"),
    name: value("name"),
    email: value("email"),
    goodFaith: form.get("goodFaith") === "on" || form.get("goodFaith") === "true",
    website: value("website"),
  };
}
const statusOf = (cause: unknown) => (cause instanceof z.ZodError || cause instanceof SyntaxError ? 400 : cause instanceof HttpError ? cause.status : serverError(cause));
const tokenLike = (v: JsonValue | undefined) =>
  z
    .string()
    .regex(/^[\w-]{1,80}$/)
    .safeParse(v).data;

export const POST = withRequestLocale(async (req: Request) => {
  const plain = (req.headers.get("content-type") || "").startsWith("application/x-www-form-urlencoded");
  let input: Record<string, JsonValue | undefined> = {};
  try {
    await checkOrigin(req);
    const text = await readTextLimited(req, 32_000, "Meldung zu groß.");
    input = plain ? fromForm(text) : (storedObject.parse(JSON.parse(text || "{}")));
    const result = await submitReport(input, req.headers);
    if (plain) return httpRedirect(new URL(`/report?done=${encodeURIComponent(result.reference)}${result.mailed ? "&mailed=1" : ""}`, req.url), { status: 303, headers });
    return Response.json(result, { headers });
  } catch (e) {
    const status = statusOf(e);
    if (status >= 500) console.error(e);
    if (plain && status !== 404 && status !== 403) {
      // Back to the form with a short code (its text is the page's).
      const back = reportHref({ share: tokenLike(input.share), page: tokenLike(input.page), row: tokenLike(input.row), form: tokenLike(input.form), collect: tokenLike(input.collect) });
      return httpRedirect(new URL(`${back}&error=${status === 429 ? "limit" : "invalid"}`, req.url), { status: 303, headers });
    }
    if (e instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe.", details: e.issues.map((i) => i.message) }, { status: 400, headers });
    return Response.json({ error: e instanceof HttpError ? e.message : status === 400 ? "Ungültige Eingabe." : "Die Meldung konnte nicht gesendet werden." }, { status, headers });
  }
});
