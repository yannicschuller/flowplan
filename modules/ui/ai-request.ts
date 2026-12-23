// What a browser file asks of the AI over HTTP without knowing the ai module: the error of a
// refused request, the JSON POST helper, the handwriting recognition (POST /api/ai/handwriting,
// modules/ai/handwriting.ts) and questions about a picture (POST /api/ai/picture,
// modules/ai/picture.ts). Cut verbatim out of modules/ai/client.ts (which re-exports
// AiRequestError and recognizeHandwritingAi) so that the pen tools of notebooks need nothing
// of the ai module.
import { z } from "zod";
import { serverMessage } from "@/modules/i18n/server-message";
import type { PictureAnswer, PictureMode, PicturePlace } from "@/modules/shared/picture-shared";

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

// ---- Pictures (#1536, POST /api/ai/picture, modules/ai/picture.ts) ----

const pictureAnswer = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), text: z.string() }),
  z.object({ kind: z.literal("diagram"), source: z.string() }),
]) satisfies z.ZodType<PictureAnswer>;

// The text in a picture (PNG or JPEG, base64), or the answer to a prompt about it.
export async function askPictureAi(body: { pageId: string; rowId?: string; image: string; mode: PictureMode; prompt?: string; place: PicturePlace }, signal?: AbortSignal): Promise<PictureAnswer> {
  return postJson(pictureAnswer, "/api/ai/picture", body, signal);
}
