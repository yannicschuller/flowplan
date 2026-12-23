// The display in a browser (docs/specs/displays.md): asks for the state,
// follows it and shows what is highest (scene.ts). Built for weeks without
// a reload on weak hardware: one timer for everything, one view at a time in
// the document, nothing kept that the playlist does not name any more.
import type { DisplayTexts } from "../texts";
import { failureOf, isText, report, request, setRequestLang, uuid, type Answer, type Failure } from "./api";
import { Call, setLiveVersion, Watch } from "./call";
import { hour, jumped, longDate, now, say, setLocale, setTexts, sync, time } from "./clock";
import { contentView } from "./content";
import { clear, h } from "./dom";
import { Events } from "./events";
import { forgetPictures, picture } from "./media";
import type { Content, Notes, PlaylistItem, State, View } from "./model";
import { deviceNames, Pairing } from "./pair";
import { Slides, type Move } from "./present";
import { joinable, roomKey, roomView, type PressBody, type RoomMode } from "./room";
import { nextChange, sceneOf, type Scene } from "./scene";
import { forget, keep, restore } from "./store";

const POLL_MS = 60_000,
  // With a working stream only as a safety net.
  SLOW_POLL_MS = 5 * 60_000,
  HEARTBEAT_MS = 60_000,
  LOST_MARK_MS = 2 * 60_000,
  LOST_ROOM_MS = 15 * 60_000,
  ASKED_MS = 60_000,
  OFFER_MS = 20_000,
  PAGE_MS = 8000,
  NOTES_PAGE_MS = 15_000,
  SHIFT_MS = 3 * 60_000,
  FADE_MS = 500;

const data: { version: string; lang: string; live: string; texts: DisplayTexts } = JSON.parse(document.getElementById("display-data")!.textContent || "{}");
setTexts(data.texts);
setRequestLang(data.lang);
setLiveVersion(data.live);
setLocale({ lang: data.lang, zone: "UTC", hour12: false });

const root = document.documentElement;
const mount = document.getElementById("display")!;
clear(mount);
const stage = h("div", "stage"),
  banner = h("div", "banner"),
  toast = h("div", "toast"),
  mark = h("div", "lost-mark"),
  name = h("div", "identify"),
  transcribed = h("div", "transcribed"),
  offer = h("button", "offer primary");
offer.type = "button";
offer.hidden = banner.hidden = toast.hidden = mark.hidden = name.hidden = transcribed.hidden = true;
transcribed.setAttribute("role", "status");
toast.setAttribute("role", "status");
mount.appendChild(stage);
for (const el of [banner, toast, mark, name, transcribed, offer]) mount.appendChild(el);

let state: State | null = null;
let textsLang = data.lang;
const contents = new Map<string, Content>();
const startedAt = performance.now();
// Contact with the server, on the monotonic clock.
let contact = -Infinity,
  stateTag: string | null = null,
  readAt = 0,
  reading = false,
  again = false,
  lastError: string | null = null,
  build: string | null = null,
  outdated = false;

/* ---------- The stage ---------- */

type Standing = { key: string; el: HTMLElement; view: View; pages: number; page: number; since: number; note: HTMLElement | null };
let standing: Standing | null = null;

function show(key: string, view: View, fade = true, head: HTMLElement | null = null) {
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.key : undefined;
  const el = h("div", `scene${fade ? " enter" : ""}`, head, view.el);
  // Whatever stands there goes – also one that is still fading out.
  while (stage.children.length > 1) stage.removeChild(stage.firstChild!);
  const old = stage.firstElementChild;
  stage.appendChild(el);
  if (old) {
    if (fade) {
      old.classList.add("leave");
      setTimeout(() => {
        if (old.parentNode) old.parentNode.removeChild(old);
      }, FADE_MS);
    } else stage.removeChild(old);
  }
  const pages = view.layout ? Math.max(1, view.layout()) : 1;
  const note = pages > 1 ? h("div", "page-note") : null;
  if (note) el.appendChild(note);
  standing = { key, el, view, pages, page: 0, since: performance.now(), note };
  numberPage();
  if (focused) focusKey(focused);
}
function numberPage() {
  if (standing && standing.note) standing.note.textContent = say("pageOf", standing.page + 1, standing.pages);
}
function turn(index: number) {
  if (!standing || index === standing.page || !standing.view.page) return;
  standing.page = index;
  standing.view.page(index);
  numberPage();
}

/* ---------- The playlist ---------- */

let item: PlaylistItem | null = null;
const loading = new Set<string>();
const usable = (i: PlaylistItem) => {
  const content = contents.get(i.id);
  return !!content && String(content.type) !== "unavailable" && !dead.has(`${i.id} ${content.rev}`);
};
// Items this page has no view for (an unknown type, an empty document).
const dead = new Set<string>();
const items = () => (state ? state.playlist.items : []);

async function load(i: PlaylistItem) {
  const known = contents.get(i.id);
  if ((known && known.rev === i.rev) || loading.has(i.id)) return;
  loading.add(i.id);
  try {
    const answer = await request("GET", `content/${encodeURIComponent(i.id)}`);
    reached(answer);
    // The revision the state named: it asks again when that changes.
    contents.set(i.id, { ...answer.data, rev: i.rev });
    if (item && item.id === i.id && standing && standing.key.startsWith("item ")) showItem(i, false);
    if (state) keep(state, Array.from(contents.values()));
  } catch (error) {
    const failure = failureOf(error);
    if (failure.status === 403) contents.delete(i.id);
    trouble(failure);
  } finally {
    loading.delete(i.id);
  }
}
function showItem(i: PlaylistItem, fade = true): boolean {
  const content = contents.get(i.id);
  const view = content && contentView(content);
  if (!view) {
    if (content) dead.add(`${i.id} ${content.rev}`);
    return false;
  }
  const page = standing && item && item.id === i.id ? standing.page : 0,
    since = standing && item && item.id === i.id ? standing.since : performance.now();
  item = i;
  const plain = i.type === "welcome" || i.type === "picture";
  show(`item ${i.id}`, view, fade, plain ? null : header(i.title));
  if (!fade && standing) {
    standing.since = since;
    turn(Math.min(page, standing.pages - 1));
  }
  return true;
}
function neighbour(step: 1 | -1): PlaylistItem | null {
  const list = items();
  const at = item ? list.findIndex((i) => i.id === item!.id) : -1;
  for (let n = 1; n <= list.length; n++) {
    const next = list[(((at < 0 && step < 0 ? 0 : at) + step * n) % list.length + list.length) % list.length];
    if (usable(next)) return next;
  }
  return null;
}
// To the next item there is a view for; false when that is the same one.
function onward(step: 1 | -1): boolean {
  for (let n = items().length; n > 0; n--) {
    const next = neighbour(step);
    if (!next || (item && next.id === item.id)) return false;
    if (showItem(next)) return true;
  }
  return false;
}
function rotate() {
  const list = items();
  const current = item && list.find((i) => i.id === item!.id);
  if (!current || !standing || !standing.key.startsWith("item ") || !usable(current)) {
    // Each candidate at most once: one without a view is marked as such.
    for (let n = 0; n < list.length; n++) {
      const next = current && usable(current) ? current : neighbour(1);
      if (!next || showItem(next)) return;
    }
    return;
  }
  const seconds = Math.max(5, current.seconds || state!.playlist.rotateSeconds || 30) * 1000;
  // Every page is readable, whatever the time given to the item.
  const each = Math.max(PAGE_MS, seconds / standing.pages);
  const elapsed = performance.now() - standing.since;
  const next = neighbour(1);
  const only = !next || next.id === current.id;
  if (elapsed >= each * standing.pages) {
    if (!only) {
      onward(1);
      return;
    }
    standing.since = performance.now();
    return turn(0);
  }
  turn(Math.min(standing.pages - 1, Math.floor(elapsed / each)));
}

/* ---------- Presenting and live notes ---------- */

const slides = new Slides(
  () => paint(),
  (failure) => {
    // Over, or not reachable: the state says which.
    if (failure.status === 410 || failure.status === 404) read().catch(report);
    else trouble(failure);
  },
);
function moved(move: Move) {
  const present = state && state.present;
  if (!present || move.id !== present.id) {
    read().catch(report);
    return;
  }
  slides.move = move;
  if (move.index !== present.index) {
    present.index = move.index;
    slides.want(present);
    paint();
  } else slides.place();
}
// The remote control of the screen moves on as well.
async function step(by: 1 | -1) {
  const present = state && state.present;
  if (!present) return;
  const index = Math.max(0, Math.min(present.count - 1, present.index + by));
  if (index === present.index) return;
  try {
    reached(await request("POST", `present/${encodeURIComponent(present.id)}`, { body: { index } }));
    moved({ id: present.id, index });
  } catch (error) {
    const failure = failureOf(error);
    if (failure.status === 410) read().catch(report);
    else trouble(failure);
  }
}
let notes: Notes | null = null,
  notesTag: string | null = null;
async function readNotes() {
  if (!state || !state.features.notes) {
    notes = notesTag = null;
    return paint();
  }
  try {
    const answer = await request("GET", "notes", { etag: notesTag });
    if (answer.status !== 304) {
      notes = answer.data;
      notesTag = answer.etag;
    }
  } catch (error) {
    // Kept while the server cannot be reached: a recording may go on.
    const failure = failureOf(error);
    if (failure.status === 404) notes = notesTag = null;
    else trouble(failure);
  }
  paint();
}

/* ---------- Scenes ---------- */

const mode: RoomMode = { busy: false, sure: false, lost: false };
let asked = 0,
  sure = 0;

function header(title: string) {
  return h("div", "head", h("div", "head-title", title), h("div", "head-clock", time(now())));
}
function paint() {
  if (!state) return;
  const at = now(),
    clock = performance.now();
  mode.lost = clock - contact > LOST_ROOM_MS;
  if (sure && clock > sure) sure = 0;
  mode.sure = sure > 0;
  const scene: Scene = sceneOf(state, at, items().some(usable), asked > clock, call.phase !== "none");
  mount.classList.toggle("off", scene.kind === "off");
  if (scene.kind !== "playlist" && standing && standing.key.startsWith("item ")) item = null;
  switch (scene.kind) {
    case "message":
      if (key() !== `message ${scene.message.id}`) {
        const el = h("div", "urgent", h("div", "text", scene.message.text));
        el.setAttribute("role", "alert");
        show(`message ${scene.message.id}`, { el });
      }
      break;
    case "call":
      if (key() !== call.key) show(call.key, call.view(), !key().startsWith("call "), header(call.title || (state.room ? state.room.name : "")));
      break;
    case "present": {
      const next = slides.key(scene.present);
      if (next && key() !== next) show(next, slides.view(scene.present), !key().startsWith("present "));
      // Until the first slide is there: what comes, and from whom.
      else if (!next && !key().startsWith("present ")) show("present", { el: h("div", "idle", h("div", "head-title", scene.present.title), h("div", "date", scene.present.by)) });
      break;
    }
    case "share":
      if (key() !== watch.key) show(watch.key, watch.view(state.share!.active!.name));
      break;
    case "off":
      if (key() !== "off") show("off", { el: h("div", "black") }, false);
      break;
    case "room": {
      const next = `room ${notes ? notes.rev : ""} ${roomKey(state, mode, at)}`;
      if (key() !== next) show(next, roomView(state, mode, at, press, askEnd, (booking) => {
        call.join(booking).catch(report);
      }, notes), !key().startsWith("room "), h("div", "head", brand(), h("div", "head-clock", time(at))));
      // Long notes turn their pages by the clock, so a new line does not
      // start them over.
      if (standing && standing.pages > 1) turn(Math.floor(clock / NOTES_PAGE_MS) % standing.pages);
      break;
    }
    case "playlist":
      rotate();
      break;
    case "welcome":
      if (key() !== `welcome ${state.brand.name}`) show(`welcome ${state.brand.name}`, idle());
  }
  const info = state.message;
  const visible = !!info && info.level !== "urgent" && (!info.until || info.until > at) && scene.kind !== "off";
  if (visible) banner.textContent = info!.text;
  if (banner.hidden === visible) {
    // It takes its room from the stage: what stands there is laid out anew.
    banner.hidden = !visible;
    mount.classList.toggle("with-banner", visible);
    standing = null;
  }
  // Whatever is on the screen, also none: the people in the room know.
  const heard = !!(notes && notes.transcribing);
  if (heard) transcribed.textContent = say("transcribing");
  if (transcribed.hidden === heard) {
    // Room of its own as well, so that it covers nothing.
    transcribed.hidden = !heard;
    mount.classList.toggle("with-notice", heard);
    standing = null;
  }
  offerCall(scene, at);
  mark.hidden = clock - contact <= LOST_MARK_MS || scene.kind === "off";
  if (!mark.hidden) mark.textContent = contact < 0 ? say("noConnection") : say("noConnectionSince", time(at - (clock - contact)));
  const shown = standing && standing.el.querySelector(".head-clock");
  if (shown && shown.textContent !== time(at)) shown.textContent = time(at);
  if (standing && standing.view.tick) standing.view.tick(at);
}
// A presentation or a laptop's screen covers the room: when its meeting's call
// starts, "Join" stands in the corner for a moment, and after every key or
// touch.
let offered = "",
  offerUntil = 0;
function offerCall(scene: Scene, at: number) {
  const booking = state!.call ? null : joinable(state!, at);
  if (booking !== offered) {
    offered = booking || "";
    if (booking) offerUntil = performance.now() + OFFER_MS;
  }
  const visible = !!booking && (scene.kind === "present" || scene.kind === "share") && performance.now() < offerUntil;
  if (visible) offer.textContent = say("join");
  if (offer.hidden === visible) offer.hidden = !visible;
}
offer.onclick = () => {
  if (offered) call.join(offered).catch(report);
};
const key = () => (standing ? standing.key : "");
function brand() {
  const logo = state!.brand.logoUrl ? picture(state!.brand.logoUrl, 480, "logo", state!.brand.name) : null;
  return logo || h("div", "head-title", state!.brand.name);
}
// Nothing to show: whose screen it is, and the time.
function idle(): View {
  const clock = h("div", "big-clock"),
    date = h("div", "date");
  const tick = (at: number) => {
    if (clock.textContent !== time(at)) clock.textContent = time(at);
    if (date.textContent !== longDate(at)) date.textContent = longDate(at);
  };
  tick(now());
  return { el: h("div", "idle", brand(), clock, date), tick };
}

/* ---------- Pressing ---------- */

let toastUntil = 0;
function tell(text: string) {
  toast.textContent = text;
  toast.hidden = false;
  toastUntil = performance.now() + 6000;
}
function askEnd() {
  sure = performance.now() + 5000;
  asked = Math.max(asked, performance.now() + ASKED_MS);
  paint();
}
async function press(action: string, body: PressBody) {
  if (mode.busy) return;
  mode.busy = true;
  sure = 0;
  asked = performance.now() + ASKED_MS;
  paint();
  // One key per press: a repeated request does it once.
  const once = uuid();
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        const answer = await request("POST", `room/${action}`, { body, key: once });
        reached(answer);
        if (answer.data && answer.data.state) apply(answer.data.state);
        break;
      } catch (error) {
        const failure = failureOf(error);
        if ((failure.status === 0 || failure.status >= 500) && failure.code !== "calendar_unreachable" && attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          continue;
        }
        trouble(failure);
        if (failure.data && failure.data.state) apply(failure.data.state);
        tell(failure.message || say("failed"));
        break;
      }
    }
  } finally {
    mode.busy = false;
    paint();
  }
}

/* ---------- Calls and shared screens (§8) ---------- */

const page = { changed: () => paint(), tell, trouble: (failure: Failure) => trouble(failure), share: () => (state && state.features.screenShare ? state.share : null) };
const call = new Call(page);
const watch = new Watch(page, () => {
  // The token to watch with is no change of the state (its ETag).
  stateTag = null;
  read().catch(report);
});
window.addEventListener("pagehide", () => call.gone());

/* ---------- Reading ---------- */

function reached(answer: Answer) {
  contact = performance.now();
  // Another version of the server runs: loaded anew at a quiet moment.
  const running = answer.headers.get("X-Flowplan-Build");
  if (running) {
    if (build && running !== build) outdated = true;
    build = build || running;
  }
}
function trouble(failure: Failure) {
  lastError = failure.code || String(failure.status);
  if (failure.status === 401) unpaired();
  else if (failure.code === "displays_off") switchedOff();
  // Started without a connection and without a copy.
  else if (!state && !pairingShown() && !off) note(say("noConnection"));
}
function note(text: string) {
  if (key() !== `note ${text}`) show(`note ${text}`, { el: h("div", "idle", h("div", "date", text)) }, false);
}
async function read() {
  if (reading) {
    again = true;
    return;
  }
  reading = true;
  readAt = performance.now();
  try {
    const answer = await request("GET", "state", { etag: stateTag });
    reached(answer);
    lastError = null;
    if (answer.status === 304) {
      const date = Date.parse(answer.headers.get("Date") || "");
      if (date && Math.abs(date - now()) > 3000) sync(date);
      // What could not be loaded before; the notes have no revision in it.
      loadAll();
      if (state && state.features.notes) readNotes().catch(report);
    } else {
      stateTag = answer.etag;
      apply(answer.data);
    }
    if (!paired) begin();
  } catch (error) {
    trouble(failureOf(error));
  } finally {
    reading = false;
    if (again) {
      again = false;
      read().catch(report);
    }
  }
}
// One after the other: a television has little to spare.
const loadAll = () => {
  items().reduce((before, i) => before.then(() => load(i)), Promise.resolve()).then(paint).catch(report);
};
function apply(next: State) {
  sync(next.at);
  state = next;
  setLocale(next);
  setRequestLang(next.lang);
  if (textsLang !== next.lang) loadTexts(next.lang).catch(report);
  dress(next);
  const ids = new Set(next.playlist.items.map((i) => i.id));
  for (const id of Array.from(contents.keys())) if (!ids.has(id)) contents.delete(id);
  if (dead.size > 100) dead.clear();
  watch.follow(next.share);
  call.follow(next.sent || null);
  loadAll();
  if (next.present) {
    if (slides.move && (slides.move.id !== next.present.id || slides.move.index !== next.present.index)) slides.move = null;
    slides.want(next.present);
  } else slides.forget();
  if (next.features.notes || notes) readNotes().catch(report);
  keep(next, Array.from(contents.values()));
  paint();
}
async function loadTexts(lang: string) {
  textsLang = lang;
  try {
    const response = await fetch(`/display/texts/${encodeURIComponent(lang)}`, { credentials: "same-origin" });
    if (!response.ok) throw new Error();
    const texts: DisplayTexts = await response.json();
    setTexts(texts);
    root.lang = lang;
    standing = null;
    paint();
  } catch {
    // The page's own language stays; asked for again with the next state.
    textsLang = "";
  }
}
// Light or dark, and the house's colour.
const light = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;
function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : Math.pow((c / 255 + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function dress(next: State) {
  root.dataset.theme = next.appearance === "light" || (next.appearance === "auto" && light && light.matches) ? "light" : "dark";
  if (/^#[0-9a-f]{6}$/i.test(next.brand.accent)) {
    const accent = [1, 3, 5].map((at) => parseInt(next.brand.accent.slice(at, at + 2), 16));
    root.style.setProperty("--accent", next.brand.accent);
    // The better readable of white and black on it.
    root.style.setProperty("--on-accent", luminance(accent) > 0.179 ? "#000000" : "#ffffff");
    // Charts and bars: as far towards the text's colour as it takes to stand
    // out from the tile (3:1).
    const dark = root.dataset.theme === "dark";
    const surface = luminance(dark ? [38, 38, 38] : [246, 245, 244]);
    let mark = accent;
    for (let share = 0; share <= 1; share += 0.1) {
      mark = accent.map((c) => Math.round(c + ((dark ? 255 : 0) - c) * share));
      const own = luminance(mark);
      if ((Math.max(own, surface) + 0.05) / (Math.min(own, surface) + 0.05) >= 3) break;
    }
    root.style.setProperty("--accent-mark", `rgb(${mark.join(", ")})`);
  }
  document.title = next.display.name || next.brand.name;
}

/* ---------- Paired or not ---------- */

let paired = false;
const events = new Events(
  (event, value) => {
    contact = performance.now();
    if (event === "state") read().catch(report);
    else if (event === "content") {
      const found = items().find((i) => i.id === value.id);
      if (found && isText(value.rev)) {
        found.rev = value.rev;
        load(found).then(paint).catch(report);
      }
    } else if (event === "identify" && state) {
      name.textContent = state.display.name;
      name.hidden = false;
      nameUntil = performance.now() + 10_000;
    } else if (event === "call") call.event(value);
    else if (event === "reload") {
      forget();
      setTimeout(() => location.reload(), 500);
    }
    else if (event === "present") moved(value);
    else if (event === "notes") readNotes().catch(report);
  },
  () => {
    read().catch(report);
  },
);
let nameUntil = 0;
const pairing = new Pairing(
  data.version,
  data.lang,
  (el) => {
    if (!paired) show("pair", { el }, false);
  },
  () => {
    read().catch(report);
  },
);
function begin() {
  paired = true;
  off = false;
  pairing.stop();
  events.start();
  beatAt = 0;
}
// The token ended: nothing of the last one stays on the device.
function unpaired() {
  if (pairedOnce()) forget();
  leave();
  pairing.start();
}
// An administrator switched displays off: nothing of the old content stays,
// but the token does. Asked again every minute.
let off = false;
function switchedOff() {
  if (!off) {
    if (pairedOnce()) forget();
    leave();
    pairing.stop();
  }
  off = true;
  note(say("pairOff"));
}
function leave() {
  paired = off = false;
  call.drop();
  watch.drop();
  state = null;
  stateTag = null;
  item = null;
  asked = 0;
  contents.clear();
  slides.forget();
  notes = notesTag = null;
  transcribed.hidden = true;
  forgetPictures();
  events.stop();
  mount.classList.remove("off", "with-banner", "with-notice");
  banner.hidden = mark.hidden = offer.hidden = true;
  offered = "";
}
const pairedOnce = () => paired || !!state;

let beatAt = 0;
async function beat() {
  const scene = key();
  const showing = scene.startsWith("item ") && item ? item.id : scene.startsWith("room ") ? "room" : scene === "off" ? "off" : scene.split(" ")[0] || "off";
  try {
    reached(await request("POST", "heartbeat", { body: { appVersion: `web ${data.version}`, osVersion: deviceNames().osVersion, showing, uptime: Math.round((performance.now() - startedAt) / 1000), error: lastError } }));
  } catch (error) {
    trouble(failureOf(error));
  }
}

/* ---------- Weeks without anybody ---------- */

// Every picture element, every pixel wears: the whole stage moves by a few
// pixels every three minutes, too slowly to be noticed.
const SHIFTS = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];
let shifted = 0;
function shift() {
  const at = Math.floor((performance.now() - startedAt) / SHIFT_MS) % SHIFTS.length;
  if (at === shifted) return;
  shifted = at;
  const by = Math.max(2, Math.round(window.innerWidth * 0.003));
  stage.style.transform = `translate(${SHIFTS[at][0] * by}px, ${SHIFTS[at][1] * by}px)`;
}
// Once a night, and after an update of the server: loaded anew while nothing
// is needed – and only while the server answers, never into an error page.
const RELOADED = "flowplan-display-reloaded";
let checking = false;
async function renew() {
  if (checking || !state || mode.busy) return;
  const up = performance.now() - startedAt;
  const quiet = !state.present && call.phase === "none" && !(state.share && state.share.active) && (key() === "off" || (!asked && !(state.room && state.room.current)));
  const night = up > 20 * 3_600_000 && hour() >= 2 && hour() < 5;
  if (!quiet || !(night || (outdated && up > 60_000))) return;
  checking = true;
  try {
    let last = 0;
    try {
      last = Number(localStorage.getItem(RELOADED)) || 0;
    } catch {}
    // While an update rolls out, two versions may answer in turn.
    if (Math.abs(Date.now() - last) < 30 * 60_000) return;
    const answer = await fetch("/display", { credentials: "same-origin", cache: "no-store" });
    if (!answer.ok || performance.now() - contact > POLL_MS * 2) return;
    try {
      localStorage.setItem(RELOADED, String(Date.now()));
    } catch {}
    location.reload();
  } catch {
    // Not now.
  } finally {
    setTimeout(() => (checking = false), 60_000);
  }
}
// The screen stays on (where the browser can; a television does anyway).
let lock: WakeLockSentinel | null = null,
  locking = false;
async function stayAwake() {
  const wake = navigator.wakeLock;
  if (!wake || lock || locking || document.visibilityState !== "visible") return;
  locking = true;
  try {
    lock = await wake.request("screen");
    lock.addEventListener("release", () => (lock = null));
  } catch {
    // Refused (battery saver): asked again a minute later.
  } finally {
    setTimeout(() => (locking = false), 60_000);
  }
}

/* ---------- Keys and touch ---------- */

// Of the scene that stands, not of one that is still fading out.
const buttons = () => Array.from(standing ? standing.el.querySelectorAll("button") : []).concat(offer.hidden ? [] : [offer]).filter((b) => !b.disabled && b.offsetParent);
function focusKey(wanted: string) {
  const found = buttons().find((b) => b.dataset.key === wanted);
  if (found) found.focus();
}
function move(dx: number, dy: number): boolean {
  const all = buttons();
  if (!all.length) return false;
  const current = all.find((b) => b === document.activeElement);
  if (!current) {
    all[0].focus();
    return true;
  }
  const from = current.getBoundingClientRect();
  const middle = (r: ClientRect) => [r.left + r.width / 2, r.top + r.height / 2];
  const [x, y] = middle(from);
  let best: HTMLElement | null = null,
    least = Infinity;
  for (const other of all) {
    if (other === current) continue;
    const [ox, oy] = middle(other.getBoundingClientRect());
    const along = (ox - x) * dx + (oy - y) * dy,
      aside = Math.abs((ox - x) * dy) + Math.abs((oy - y) * dx);
    if (along > 1 && along + aside * 3 < least) [best, least] = [other, along + aside * 3];
  }
  if (best) best.focus();
  return true;
}
function askRoom() {
  if (!state || !state.room || key().startsWith("message ") || !state.power.on) return;
  asked = performance.now() + ASKED_MS;
  paint();
}
function offerAgain() {
  if (!offered || !(key().startsWith("present") || key().startsWith("share"))) return;
  offerUntil = performance.now() + OFFER_MS;
  paint();
}
type Way = -1 | 0 | 1;
const ARROWS = new Map<string, readonly [Way, Way]>([
  ["ArrowLeft", [-1, 0]],
  ["ArrowRight", [1, 0]],
  ["ArrowUp", [0, -1]],
  ["ArrowDown", [0, 1]],
]);
document.addEventListener("keydown", (event) => {
  root.classList.add("keys");
  // Remote controls: 10009 (Samsung) and 461 (LG) are "Back".
  const back = event.key === "Escape" || event.key === "GoBack" || event.keyCode === 10009 || event.keyCode === 461;
  const arrow = ARROWS.get(event.key);
  if (back) {
    sure = asked = 0;
    event.preventDefault();
    return paint();
  }
  if (arrow) {
    event.preventDefault();
    offerAgain();
    // Left and right are the slides', down is "Join", up goes back to them.
    if (key().startsWith("present") && arrow[1] && !offer.hidden) return arrow[1] > 0 ? offer.focus() : offer.blur();
    if (key().startsWith("present")) {
      step(arrow[0] > 0 || arrow[1] > 0 ? 1 : -1).catch(report);
      return;
    }
    if (move(arrow[0], arrow[1])) {
      if (asked) asked = performance.now() + ASKED_MS;
      return;
    }
    if (key().startsWith("item ") && arrow[0]) onward(arrow[0]);
    return;
  }
  if (event.key === "Enter" && key().startsWith("present") && document.activeElement !== offer) {
    step(1).catch(report);
    return;
  }
  if (event.key === "Enter" && !(document.activeElement instanceof HTMLButtonElement)) askRoom();
});
document.addEventListener("click", (event) => {
  root.classList.remove("keys");
  offerAgain();
  if (!(event.target instanceof Element && event.target.closest("button"))) askRoom();
});

/* ---------- Every second ---------- */

function measure() {
  // One unit is a hundredth of a 16:9 screen's width: everything is
  // measured in it and as readable on a small screen as on a large one.
  const w = window.innerWidth,
    height = window.innerHeight;
  root.style.setProperty("--u", `${(w >= height ? Math.min(w / 100, height / 56.25) : Math.min(w / 56.25, height / 100)).toFixed(3)}px`);
  root.classList.toggle("portrait", w < height);
}
let resized = 0;
window.addEventListener("resize", () => {
  measure();
  resized = performance.now();
});
// The page's typeface arrives after the first picture: what is measured into
// pages is laid out again, everything else flows by itself.
let typeface = false;
if (document.fonts)
  document.fonts.addEventListener("loadingdone", () => {
    typeface = true;
  });
if (light && light.addListener) light.addListener(() => state && dress(state));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && paired) read().catch(report);
});

function tick() {
  const clock = performance.now();
  if (resized && clock - resized > 400) {
    resized = 0;
    if (state) standing = null;
  }
  if (typeface) {
    typeface = false;
    if (state && standing && standing.view.layout) standing = null;
  }
  if (jumped()) {
    stateTag = null;
    readAt = -Infinity;
  }
  if (!toast.hidden && clock > toastUntil) toast.hidden = true;
  if (!name.hidden && clock > nameUntil) name.hidden = true;
  if (asked && clock > asked) asked = 0;
  pairing.tick();
  if (!paired) {
    // Started without a connection: the kept state shows meanwhile.
    if (!pairingShown() && clock - readAt > (off ? POLL_MS : 15_000)) read().catch(report);
    if (state) paint();
    return;
  }
  events.tick();
  if (state) {
    const due = clock - readAt > (events.connected ? SLOW_POLL_MS : POLL_MS) || (now() > nextChange(state) + 500 && clock - readAt > 5000);
    if (due) read().catch(report);
  }
  if (clock - beatAt > HEARTBEAT_MS) {
    beatAt = clock;
    beat().catch(report);
    renew().catch(report);
  }
  call.tick();
  if (state) call.follow(state.sent || null);
  watch.tick();
  shift();
  stayAwake().catch(report);
  paint();
}
const pairingShown = () => key() === "pair";

measure();
const kept = restore();
if (kept) {
  state = kept.state;
  setLocale(state);
  setRequestLang(state.lang);
  // The bookings of a state from before may be long over.
  contact = performance.now() - Math.max(0, Date.now() - state.at);
  sync(Math.max(state.at, Date.now()));
  for (const content of kept.contents) contents.set(content.id, content);
  if (textsLang !== state.lang) loadTexts(state.lang).catch(report);
  dress(state);
  paint();
}
read().catch(report);
setInterval(tick, 1000);
if (navigator.serviceWorker) navigator.serviceWorker.register("/display/sw.js", { scope: "/display" }).catch(report);
