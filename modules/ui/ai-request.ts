// What a browser file asks of the AI over HTTP without knowing the ai module: the error of a
// refused request, the JSON POST helper and the handwriting recognition (POST /api/ai/handwriting,
// modules/ai/handwriting.ts). Cut verbatim out of modules/ai/client.ts (which re-exports
// AiRequestError and recognizeHandwritingAi) so that the pen tools of notebooks need nothing
// of the ai module.
import { z } from "zod";
import { serverMessage } from "@/modules/i18n/server-message";

export class AiRequestError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function postJson<T>(answer: z.ZodType<T>, url: string, body: z.core.$loose["in"], signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new AiRequestError(serverMessage(data?.error || "Die KI-Anfrage ist fehlgeschlagen."), response.status);
  return answer.parse(data);
}

// ---- Handwriting → text (POST /api/ai/handwriting, modules/ai/handwriting.ts) ----

// The plain text of handwriting in a PNG (base64) of a lasso selection.
export async function recognizeHandwritingAi(body: { pageId: string; image: string }, signal?: AbortSignal) {
  return (await postJson(z.object({ text: z.string().optional() }), "/api/ai/handwriting", body, signal)).text || "";
}
