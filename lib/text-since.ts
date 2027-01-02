// The text of a document for an app that may have it already (`rows` with
// `textSince` of GET /api/pages/{id}): a page opened again, or reloaded after
// a comment, comes with everything around the text – who reads it, comments,
// links to it –, but the text itself, up to a megabyte of HTML and editor
// state, only when it is another one. components/page-rows.ts puts it back.
import { createHash } from "node:crypto";

export function withTextTag<T extends object>(data: T, since?: string | null): T {
  const { html, state } = data as { html?: unknown; state?: unknown };
  // Documents and journals: the others have no editor state. Nor one whose
  // text was left out for its editor (PageRowsOptions.haveText).
  if (typeof html !== "string" || !("state" in data) || "locked" in data || "encrypted" in data || "textLeftOut" in data) return data;
  const textTag = createHash("sha256").update(typeof state === "string" ? state : "").update("\n").update(html).digest("base64url").slice(0, 22);
  if (since !== textTag) return { ...data, textTag };
  const { html: _html, state: _state, ...rest } = data as T & { html: string; state: unknown };
  return { ...rest, textTag } as unknown as T;
}
