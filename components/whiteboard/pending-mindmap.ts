// "Neue Seite → Mindmap" (docs/specs/mind-maps.md §3.1): the page is an
// ordinary whiteboard; the board starts the map when it first opens, with
// the central topic in the viewer's language, selected and in edit mode with
// its text selected. Kept apart from the board so the dialog does not load
// the whiteboard code (as components/notebook/pending-import.ts).
//
// The board (components/whiteboard/whiteboard.tsx) calls takeMindMapOnOpen
// once its document has loaded; true only the first time for a page just
// made with the dialog on this device.
const pending = new Set<string>();
export const queueMindMapOnOpen = (pageId: string) => void pending.add(pageId);
export const mindMapOnOpenQueued = (pageId: string) => pending.has(pageId);
export const takeMindMapOnOpen = (pageId: string) => pending.delete(pageId);
