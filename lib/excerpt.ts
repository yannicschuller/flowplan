// How long the excerpt of a link preview may be (#531): about what
// messengers and social networks show under the title.
export const PREVIEW_EXCERPT_CHARS = 200;

// The start of a text, cut at a word and ended with "…" when longer.
export function excerpt(text: string, max = PREVIEW_EXCERPT_CHARS) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.\-–—]+$/, "")}…`;
}
