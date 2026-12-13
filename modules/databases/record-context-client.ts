// The record view's surroundings in one request (modules/databases/record-context.ts):
// the backlinks, unlinked mentions, related pages, linked issue and
// customer conversation of a record each take their part of one answer
// instead of asking their own endpoint. A part the answer lacks (it failed,
// or an older server) comes from the part's own endpoint as before.
import type { z } from "zod";
import { RECORD_CONTEXT_PARTS, type RecordContext, type RecordContextPart } from "./record-context";
import { appCache, onAppCacheClear } from "@/modules/shared/swr-cache";

// One answer per record for a short while: the parts mount together.
const FRESH_MS = 3_000;
type ContextResponse = RecordContext<z.util.JSONType>;
const answers = new Map<string, { at: number; answer: Promise<ContextResponse | null> }>();

const contextKey = (pageId: string, rowId: string) => JSON.stringify([appCache().owner(), pageId, rowId]);
onAppCacheClear(() => answers.clear());

function contextOf(pageId: string, rowId: string, load: (url: string) => Promise<Response>) {
  const key = contextKey(pageId, rowId);
  const now = Date.now();
  const hit = answers.get(key);
  if (hit && now - hit.at < FRESH_MS) return hit.answer;
  const answer: Promise<ContextResponse | null> = load(`/api/pages/${pageId}/rows/${rowId}/context`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => ({ failed: [...RECORD_CONTEXT_PARTS] }));
  answers.set(key, { at: now, answer });
  for (const [k, v] of answers) if (now - v.at > FRESH_MS) answers.delete(k);
  return answer;
}

export function recordPart<T>(
  pageId: string,
  rowId: string,
  part: RecordContextPart,
  own: () => Promise<T>,
  load?: (url: string) => Promise<Response>,
): Promise<T>;
export async function recordPart<T>(
  pageId: string,
  rowId: string,
  part: RecordContextPart,
  own: () => Promise<T>,
  load: (url: string) => Promise<Response> = (url) => fetch(url, { cache: "no-store" }),
) {
  const answer = await contextOf(pageId, rowId, load);
  if (answer && part in answer && !answer.failed?.includes(part)) return answer[part];
  return await own();
}
// After a change the next read asks again (linking a mention, a reply).
export function forgetRecordContext(pageId: string, rowId: string) {
  answers.delete(contextKey(pageId, rowId));
}
