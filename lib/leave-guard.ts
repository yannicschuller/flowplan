// Leaving a place that holds unsaved input – a section of the settings with
// its "Unsaved changes" bar, the page of one webhook – asks first. The
// workspace is one page with hash routes: a place is left by its address (a
// link, back and forward), heard here before anybody else, or by the
// workspace itself, which shows the next place before it writes the address
// and asks mayLeave() (components/workspace-app.tsx, frame-tabs.tsx). A
// reload or a closed tab: the browser's own question.
import { navigationApi } from "./history-entry";
import { SECTION_TABS, tabOfAnchor } from "./settings-tabs";

// `ask` resolves true when what was entered may go. `exact`: only this very
// address is the place, not the section of the settings (or its tab). `at`:
// the place reads addresses itself, the same answer is the same place.
// `over`: a record shown over its address (one of a linked database, or
// opened from another page): closing it changes no address, so whoever
// closes it asks mayLeaveOver().
export type HeldPlace = { ask: () => Promise<boolean>; exact?: boolean; at?: (hash: string) => string; over?: boolean };

const held = new Map<HeldPlace, string>();
// The held place's address and its entry in the tab's history.
let here = { url: "", key: "" };
let asking: Promise<boolean> | null = null;
let moving = false;

// What only passes through the address leaves nothing (a search or a setup
// link with what it carries, too).
const PASSING = /^#(search|new|capture|setup|main-content)(?:$|[=?])/;
function placeOf(hash: string, { exact, at }: HeldPlace) {
  if (at) return at(hash);
  const [, instance, section, anchor] = (!exact && /^#settings\/(instance\/)?([^/]+)(?:\/([^/]+))?/.exec(hash)) || [];
  if (!section) return hash;
  const tabs = Object.values(SECTION_TABS).find((def) => def.section === section && (def.area === "admin") === !!instance);
  return [instance, section, tabs && tabOfAnchor(tabs, anchor)].join("/");
}
function left(address: string) {
  const hash = address.startsWith("#") ? address : `#${address}`;
  if (PASSING.test(hash)) return null;
  for (const [place, at] of held) if (placeOf(hash, place) !== at) return place;
  return null;
}

// Whether going to this address needs the question.
export const leavesUnsaved = (hash: string) => !!left(hash);

// Asks where something is unsaved; true: go on.
export function mayLeave(hash: string): Promise<boolean> {
  const place = left(hash);
  if (!place) return Promise.resolve(true);
  asking ??= place.ask().then((leave) => {
    asking = null;
    if (leave) leaveFreely();
    return leave;
  });
  return asking;
}

const over = () => [...held.keys()].filter((place) => place.over);
export const holdsOver = () => over().length > 0;
export function mayLeaveOver(): Promise<boolean> {
  asking ??= (async () => {
    for (const place of over()) {
      if (!(await place.ask())) return false;
      held.delete(place);
    }
    unwatch();
    return true;
  })().finally(() => (asking = null));
  return asking;
}

const note = () => {
  if (!PASSING.test(location.hash)) here = { url: location.href, key: navigationApi()?.currentEntry?.key ?? "" };
};
const warn = (event: BeforeUnloadEvent) => event.preventDefault();
export function holdPlace(place: HeldPlace): () => void {
  if (!held.size) {
    here = { url: location.href, key: "" };
    note();
    window.addEventListener("beforeunload", warn);
  }
  held.set(place, placeOf(location.hash, place));
  return () => {
    held.delete(place);
    unwatch();
  };
}
// Saved, or given up: the next step asks nothing.
export function leaveFreely() {
  held.clear();
  unwatch();
}
function unwatch() {
  if (!held.size) window.removeEventListener("beforeunload", warn);
}

// The address has changed already: nobody else hears of it until the answer.
async function moved(event: Event) {
  if (!moving && !held.size) return;
  if (!moving && !leavesUnsaved(location.hash)) return note();
  event.stopImmediatePropagation();
  if (moving) return;
  moving = true;
  const leave = await mayLeave(location.hash);
  moving = false;
  if (!leave) {
    // Back to the held place's own entry, or – it was replaced, or the
    // browser does not tell – its address in this one.
    const nav = navigationApi();
    const own = nav?.entries().find((entry) => entry.key === here.key);
    const by = own && nav?.currentEntry ? own.index - nav.currentEntry.index : 0;
    if (by) return history.go(by);
    history.replaceState(history.state, "", here.url);
  }
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
// With this module, before the workspace adds its own in effects: an event of
// the window itself reaches its listeners in the order they were added, the
// capturing ones too. Added once something was unsaved, it came last: the next
// place showed already, and what was typed was gone without a question.
if (typeof window !== "undefined") window.addEventListener("hashchange", moved, true);
