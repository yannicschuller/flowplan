// What the record view shows around a record, in one request
// (GET /api/pages/:id/rows/:rowId/context): its backlinks, unlinked
// mentions, related pages, linked issue, customer conversation and the
// whiteboards with a card of it ("Auf Whiteboards", #1072). Each
// part is what its own endpoint answers; a part that fails is left out
// (`failed`) and the view asks its own endpoint for it, as before.
export const RECORD_CONTEXT_PARTS = ["backlinks", "unlinked", "related", "issue", "ticketThread", "whiteboards"] as const;
export type RecordContextPart = (typeof RECORD_CONTEXT_PARTS)[number];
export type RecordContext<PartValue = unknown> = Partial<Record<RecordContextPart, PartValue>> & { failed: RecordContextPart[] };
