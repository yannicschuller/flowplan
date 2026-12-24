// The kinds of pages that can be marked "Geschützt" (#950,
// modules/page-locks/protected-pages.ts): their content reaches the browser only through
// the server's lock checks. Journals have their own PIN. Client-safe.
export const PROTECTABLE_KINDS: readonly string[] = ["document", "database", "whiteboard", "notebook", "dashboard", "folder"];
