// The browser tab's title while the workspace app is open (#1083):
// "<what is open> · <workspace>", or "<what is open> · Flowplan" for someone
// with only one workspace. The desktop app's window takes the same title
// (it reads document.title).
//
// Pages of end-to-end encrypted spaces deliberately show only the space's
// name: browsers keep tab titles in their history and session restore, out
// of reach of the space's key. Everything else shows what the app already
// shows – no extra requests.

export type TabPlace =
  // A page, database, whiteboard, journal day or record: its title.
  | { kind: "page"; title: string; encrypted?: false }
  // Anything of an end-to-end encrypted space: only the space's name.
  | { kind: "page"; encrypted: true; spaceName: string }
  // A screen of the app (inbox, settings, chat …): its short name.
  | { kind: "view"; name: string };

export type TabTitleOptions = {
  workspaceName: string;
  // More than one workspace: the workspace's name tells tabs apart.
  multipleWorkspaces: boolean;
  // The localised "Ohne Titel" / "Untitled".
  untitled: string;
  // The localised "Verschlüsselter Bereich" / "Encrypted space", for an
  // encrypted space without a name.
  encryptedSpace: string;
};

export const TAB_TITLE_MAX = 80;
const WORKSPACE_MAX = 30;
const SEPARATOR = " · ";

// One line, without surrounding blanks (titles may hold line breaks).
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

// Shortened to `max` characters (code points, not halves of an emoji) with "…".
export function clip(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max) return text;
  return `${chars.slice(0, Math.max(1, max - 1)).join("").trimEnd()}…`;
}

// The tab's title for what is open, or null for the default title.
export function tabTitle(place: TabPlace | null, options: TabTitleOptions): string | null {
  if (!place) return null;
  const main =
    place.kind === "view"
      ? oneLine(place.name)
      : place.encrypted
        ? oneLine(place.spaceName) || options.encryptedSpace
        : oneLine(place.title) || options.untitled;
  if (!main) return null;
  const workspace = options.multipleWorkspaces ? clip(oneLine(options.workspaceName), WORKSPACE_MAX) : "";
  const suffix = workspace || "Flowplan";
  const room = TAB_TITLE_MAX - [...SEPARATOR].length - [...suffix].length;
  return `${clip(main, room)}${SEPARATOR}${suffix}`;
}
