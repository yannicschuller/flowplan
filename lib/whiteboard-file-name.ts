// Whether a file's name is a drawing the board import reads (Excalidraw,
// draw.io). On its own so the document editor can ask without pulling the
// importers (lib/whiteboard-import.ts) and through them the shape library
// and the connector logic into the document page's JavaScript.
export const boardFileName = (name: string) => /\.(excalidraw|drawio)(\.json|\.xml|\.svg)?$/i.test(name);
