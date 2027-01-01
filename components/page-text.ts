// The refresh of an open document without its text. The editor has the text
// already – saves and the live channel keep it up to date – yet every saved
// change made the next refresh of the page load all of it again: about 1 MB
// for 1,000 paragraphs, parsed and written to the tab's storage while one
// writes. The app names the generation whose text it has (`&text=`,
// lib/api.ts haveText); the answer then comes without, and the page keeps the
// text it opened with.
//
// Now and then the text comes along all the same: the copies kept for the
// next visit and for offline use (lib/swr-cache.ts, public/sw.js) never lag
// far behind. A short document always comes whole.
type Text = { page: { id: string; kind?: string }; state?: string | null; html?: string; generation?: string; textTag?: string; textLeftOut?: true };
export const LONG_TEXT = 50_000;
export const TEXT_EVERY_MS = 5 * 60_000;

// The document refreshed last, and when its text came.
let had = { key: "", at: 0 };
export function textParam(pageId: string, data: Text | null | undefined, now = Date.now()): string {
  if (!data?.state || !data.generation || data.page.id !== pageId || data.page.kind !== "document") return "";
  if (data.state.length + (data.html?.length ?? 0) < LONG_TEXT) return "";
  const key = `${pageId}\n${data.generation}`;
  if (had.key !== key) had = { key, at: now };
  else if (now - had.at >= TEXT_EVERY_MS) {
    had.at = now;
    return "";
  }
  return `&text=${encodeURIComponent(data.generation)}`;
}

// The page with the text it had. The same answer (304) gives the same object,
// so nothing is drawn again.
const whole = new WeakMap<object, Text>();
const kept = new WeakSet<object>();
export function withPageText<T extends Text>(answer: T, previous: Text | null | undefined): T {
  if (!answer.textLeftOut) return answer;
  // Another page or generation meanwhile (or none): that one stays – a page
  // without its text is never shown.
  if (!previous?.state || previous.page.id !== answer.page.id || previous.generation !== answer.generation) return previous as T;
  const before = whole.get(answer);
  if (before && before.state === previous.state && before.html === previous.html) return before as T;
  const { textLeftOut: _, ...head } = answer;
  // With the tag of the text it has (lib/text-since.ts), not of the newer one.
  const page = { ...head, state: previous.state, html: previous.html, ...(previous.textTag ? { textTag: previous.textTag } : {}) } as T;
  whole.set(answer, page);
  kept.add(page);
  return page;
}
// Only what stands around the text is new in this state of the page.
export const textUnchanged = (data: object) => kept.has(data);
