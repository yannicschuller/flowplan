// A CSV chosen in the import assistant (modules/import-export/ui/import-wizard.tsx) that
// is larger than one answer of the spreadsheet import: the assistant makes
// an empty database and the database view imports the file once the new
// page opens – with its mapping of the columns (new properties) and its
// import in batches with progress and cancel (modules/databases/import-batches.ts). Kept
// apart from the view so the assistant does not load the database code.
const pending = new Map<string, File>();
export const queueDatabaseImport = (pageId: string, file: File) => {
  pending.set(pageId, file);
};
export function takeDatabaseImport(pageId: string) {
  const file = pending.get(pageId);
  pending.delete(pageId);
  return file;
}
