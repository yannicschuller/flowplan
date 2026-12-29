// Enter while an input method is still composing (Korean, Japanese,
// Chinese) ends the syllable or picks the characters: it is no Enter for
// the field yet. Browsers send it all the same, with isComposing, and many
// fields that save, add or send on Enter would take a half-written word –
// twice in Korean, where the same press comes again after the composition
// (#1919). Kept away from every one-line and multi-line field here, before
// any handler sees it; the browser still ends the composition. Editors
// (contenteditable) look after their own compositions.
//
// Safari ends the composition first and then sends an ordinary Enter: the
// word is complete by then, so nothing is lost.
export function stopComposingEnter(event: Pick<KeyboardEvent, "key" | "isComposing" | "target" | "stopImmediatePropagation">) {
  if (event.key !== "Enter" || !event.isComposing) return;
  if ((event.target as Element | null)?.matches?.("input, textarea")) event.stopImmediatePropagation();
}

export function installComposingEnter(target: Window = window): () => void {
  target.addEventListener("keydown", stopComposingEnter, true);
  return () => target.removeEventListener("keydown", stopComposingEnter, true);
}
