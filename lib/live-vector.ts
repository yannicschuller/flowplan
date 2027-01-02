// The longest state vector an editor sends with its live channel (in the
// address, components/editor.tsx; read by lib/document-catch-up.ts) or its
// check (in the header below, components/document-check.ts). It
// names one entry per client that wrote the document: far more than most
// documents have.
export const MAX_VECTOR_CHARS = 4000;
export const VECTOR_HEADER = "x-flowplan-vector";
