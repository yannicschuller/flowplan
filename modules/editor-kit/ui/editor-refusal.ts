import { z } from "zod";
import { tr } from "@/modules/i18n/locale-tag";
import { serverMessage } from "@/modules/i18n/server-message";

const refusal = z.object({ error: z.string().trim().min(1).max(500) });

class EditorRefusal extends Error {}

export async function checkEditorResponse(response: Response) {
  if (response.ok) return;
  if (response.status >= 400 && response.status < 500) {
    const body = refusal.safeParse(await response.json());
    if (body.success && !/https?:\/\//i.test(body.data.error)) throw new EditorRefusal(serverMessage(body.data.error));
  }
  throw new Error(`HTTP ${response.status}`);
}

export function editorFailure(cause: unknown, fallback = tr("Das hat nicht geklappt.", "That didn't work.")) {
  return cause instanceof EditorRefusal ? cause.message : fallback;
}
