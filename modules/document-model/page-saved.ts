// A document was saved from this window (modules/screens/ui/editor.tsx): views of
// its content elsewhere in the window – page cards on whiteboards (#549,
// modules/whiteboards/ui/card-preview.tsx) – fetch it anew. The detail is
// the page's id.
export const PAGE_SAVED_EVENT = "flowplan:page-saved";
export function announcePageSaved(pageId: string) {
  globalThis.window?.dispatchEvent(new CustomEvent<string>(PAGE_SAVED_EVENT, { detail: pageId }));
}
