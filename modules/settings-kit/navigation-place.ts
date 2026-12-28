import { parsePageLocation, pageLocationHash } from "@/modules/ui/page-location";
import { parseSettingsHash, settingsHash } from "./settings-sections";
import { browseHash, parseBrowseHash } from "@/modules/ui/browse-location";
import { mailHash, parseMailHash } from "@/modules/shared/mail-app-route";

// The address of the settings' "Übersicht" (modules/settings-kit/settings-back.ts):
// phones show the search and the list first, the cards are a page of their own.
// Here, not in settings-back.ts, which reads the history's steps: stepOf needs it.
export const SETTINGS_OVERVIEW = "settings/overview";
export const isSettingsOverview = (hash: string) => hash.replace(/^#/, "") === SETTINGS_OVERVIEW;

const TOP_SCREENS = ["home", "inbox", "tasks", "graph", "trash", "media", "study", "calendars"];

// The place a fragment stands for in the list of places visited: a page
// (records and threads belong to it), the settings (with the instance's
// sections, #532) or a screen. null for what is no place (quick actions such as #search).
export function locationKey(fragment: string): string | null {
  const hash = fragment.replace(/^#/, "");
  if (!hash) return "home";
  if (hash.startsWith("page=")) {
    const target = parsePageLocation(hash);
    return target ? `page=${target.pageId}` : null;
  }
  const settings = parseSettingsHash(hash);
  if (settings) return "settings";
  // An office file in its editor (modules/files/office-edit.ts).
  if (/^office\/[0-9a-f-]{36}$/i.test(hash)) return hash.toLowerCase();
  return TOP_SCREENS.includes(hash) ? hash : null;
}

const SCREENS = [...TOP_SCREENS, "tags", "library"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The place an address stands for, as a hash without "#" – or null when it
// is no place to return to (#search, #new, a broken link). A page keeps its
// record (and whether the record fills the page, #231); threads, blocks and
// whiteboard elements are parts of it.
export function stepOf(fragment: string): string | null {
  const hash = fragment.replace(/^#/, "");
  if (!hash) return "home";
  if (hash.startsWith("page=")) {
    const target = parsePageLocation(hash);
    return target ? pageLocationHash({ pageId: target.pageId, rowId: target.rowId, full: target.full, edit: target.edit }).slice(1) : null;
  }
  if (isSettingsOverview(hash)) return hash;
  const settings = parseSettingsHash(hash);
  if (settings) return settingsHash(settings).slice(1);
  if (SCREENS.includes(hash)) return hash;
  // The page browser: a tab, all pages of one space.
  const browse = parseBrowseHash(hash);
  if (browse) return browseHash(browse).slice(1);
  const [base, id, ...rest] = hash.split("/");
  if ((base === "tags" || base === "collection" || base === "space") && id && UUID.test(id) && !rest.length) return `${base}/${id.toLowerCase()}`;
  // A library, a book's and a chapter's overview (#329, modules/document-model/library.ts).
  if (base === "library" && id && UUID.test(id) && rest.length <= 2 && rest.every((r) => UUID.test(r))) return [base, id, ...rest].join("/").toLowerCase();
  if (base === "office" && UUID.test(id) && !rest.length) return `office/${id.toLowerCase()}`;
  // The chat (#951, modules/chat/chat-client.ts chatHash): the overview and a
  // conversation – a message's link (#chat/<conversation>/<message>) is a
  // part of its conversation, like a block of a page.
  if (base === "chat" && !id) return "chat";
  if (base === "chat" && UUID.test(id) && rest.length <= 1 && rest.every((r) => UUID.test(r))) return `chat/${id.toLowerCase()}`;
  // Meetings (#953, modules/shared/meeting-rules.ts meetingHash):
  // the list and a meeting (#meeting/<id>, also written #meetings/<id>).
  if ((base === "meetings" || base === "meeting") && !id) return "meetings";
  if ((base === "meetings" || base === "meeting") && UUID.test(id) && !rest.length) return `meeting/${id.toLowerCase()}`;
  // The mail client (docs/specs/mail.md, modules/shared/mail-app-route.ts): a folder or a message.
  if (base === "mail") {
    const place = parseMailHash(hash);
    return place ? mailHash(place) : null;
  }
  return null;
}
