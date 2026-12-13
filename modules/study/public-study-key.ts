// Where the practice of a public link keeps its state in the browser
// (modules/study/public-study-progress.ts): small, for the page that only browses.
export const progressKey = (token: string) => `flowplan-study:${token}`;
export function hasProgress(token: string, storage: Pick<Storage, "getItem"> | null) {
  try {
    const value: { decks?: Record<string, { base?: object; reviews?: unknown[] } | null> } | null = JSON.parse(storage?.getItem(progressKey(token)) || "null");
    return Object.values(value?.decks || {}).some((d) => (d?.reviews?.length || 0) > 0 || Object.keys(d?.base || {}).length > 0);
  } catch {
    return false;
  }
}
