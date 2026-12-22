// The longest state vector an editor sends with its live channel (in the
// address, modules/screens/ui/editor.tsx; read by modules/document-model/document-catch-up.ts). It
// names one entry per client that wrote the document: far more than most
// documents have.
export const MAX_VECTOR_CHARS = 4000;
