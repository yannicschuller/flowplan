export type Screen =
  | "home"
  | "page"
  | "trash"
  | "inbox"
  | "tasks"
  | "graph"
  | "media"
  | "settings"
  // Pages by tag (#70, modules/documents/ui/tag-view.tsx): #tags, #tags/<id>.
  | "tags"
  // A collection's results (#86, modules/search/ui/collection-view.tsx): #collection/<id>.
  | "collection"
  // A space as a library (#329, modules/documents/ui/library-view.tsx):
  // #library/<space>, a book's contents #library/<space>/<book>; all
  // shelves with the library search (modules/documents/ui/library-home.tsx): #library.
  | "library"
  // Flashcards of all decks (modules/study/ui/screen.tsx): #study.
  | "study"
  // A sub-space's overview page (#818, modules/documents/ui/subspace-overview.tsx): #space/<id>.
  | "subspace"
  // The chat (#951, modules/chat/ui/): #chat, #chat/<conversation>[/<message>].
  | "chat"
  // Scheduled meetings (#953, modules/scheduling/ui/): #meetings, #meeting/<id>.
  | "meetings"
  // The mail client (docs/specs/mail.md, modules/mail/ui/): #mail, #mail/<account>/<folder>[/<uid>].
  | "mail"
  // All calendars of the workspace in one (#1738, modules/screens/ui/all-calendars.tsx): #calendars.
  | "calendars"
  // An office file in K-Note's own editor (modules/office/ui/): #office/<file>.
  | "office"
  // Every page a level at a time (modules/app-shell/ui/browse/browse-screen.tsx):
  // #browse, #browse/<tab>, #browse/all/<space>.
  | "browse";
