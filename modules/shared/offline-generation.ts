// A record made offline: its document is created on the server with the
// record's id as its generation (row.create documentGeneration), so the
// editor opened offline goes on with the same store once it is there.
export const offlineRowGeneration = (rowId: string) => rowId;
