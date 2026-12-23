// A display's server for the page /display (#1474): the state, contents and
// answers of docs/specs/displays.md, given by the test itself. The gallery's
// scenes and tests/browser/display-web.spec.ts share it, so neither needs a
// paired display – and nothing depends on today: the page takes the time from
// the state's `at`.
import type { Page, Route } from "@playwright/test";
import type { Block, Booking, DisplayBodies, DisplayItemType, Room } from "../../modules/displays/types";
import type { Notes, Present, Slide, State } from "../../modules/displays/web/client/model";
import type { JsonMembers } from "../../modules/shared/json-value";
import { diagramPng } from "../../tests/helpers/png";

// A Tuesday, 10:20 in Berlin.
export const AT = Date.parse("2027-03-09T09:20:00Z");
const MINUTE = 60_000;
const p = (text: string): Block => ({ type: "paragraph", spans: [{ text }] });

export const booking = (more: Partial<Booking> = {}): Booking => ({ id: "now", start: AT - 20 * MINUTE, end: AT + 25 * MINUTE, private: false, title: "Sprint planning", organizer: "Anna Berg", checkin: { required: true, done: true, by: AT - 10 * MINUTE }, join: null, canEnd: true, canExtend: [15, 30], ...more });
const later: Booking[] = [
  booking({ id: "b1", start: AT + 70 * MINUTE, end: AT + 100 * MINUTE, title: "Customer call ACME", organizer: "Ben Short", checkin: null }),
  booking({ id: "b2", start: AT + 160 * MINUTE, end: AT + 220 * MINUTE, private: true, title: undefined, organizer: undefined, checkin: null }),
];
export function room(current: Booking | null, more: Partial<Room> = {}): Room {
  return {
    id: "room",
    name: "Alster",
    capacity: 8,
    equipment: ["screen"],
    status: !current ? "free" : current.checkin && !current.checkin.done ? "checkin" : "busy",
    statusUntil: current ? current.end : later[0].start,
    current,
    next: later,
    book: { minutes: [15, 30, 60], maxMinutes: 60 },
    guestQr: [{ id: "wifi", title: "Guest Wi-Fi", text: "Network: Guest", qr: "WIFI:T:WPA;S:Guest;P:example;;" }],
    source: "flowplan",
    ...more,
  };
}

const COLUMNS: DisplayBodies["board"]["columns"] = [
  {
    id: "open",
    name: "Open",
    color: "gray",
    count: 12,
    cards: [
      { id: "1", title: "Offer for ACME", due: "2027-03-09", people: ["Anna"] },
      { id: "2", title: "Book the fair stand", due: "2027-03-05", overdue: true },
      { id: "3", title: "Check the price list", fields: [{ name: "Priority", text: "High", color: "red" }] },
    ],
  },
  { id: "doing", name: "In progress", color: "blue", count: 2, cards: [{ id: "4", title: "Release 2.4", people: ["Ben", "Cem"] }, { id: "5", title: "New start page" }] },
  { id: "done", name: "Done", color: "green", count: 31, cards: [{ id: "6", title: "Newsletter March" }] },
];
const EVENTS: DisplayBodies["calendar"]["events"] = [
  { id: "e1", day: "2027-03-09", endDay: "2027-03-09", start: AT + 40 * MINUTE, end: AT + 70 * MINUTE, title: "Sprint planning", color: "blue", location: "Alster" },
  { id: "e2", day: "2027-03-10", endDay: "2027-03-12", start: null, end: null, title: "Trade fair", color: "orange" },
];
export const BODIES = {
  dashboard: {
    title: "Sales",
    body: {
      tiles: [
        { id: "a", size: "small", title: "Revenue in March", type: "number", text: "€12,400", value: 12400, target: 20000, progress: 0.62, caption: "Target €20,000" },
        { id: "b", size: "small", title: "Open requests", type: "number", text: "17", value: 17 },
        { id: "c", size: "medium", title: "Requests per day", type: "chart", kind: "bar", unit: "", points: ["Mon", "Tue", "Wed", "Thu", "Fri"].map((label, i) => ({ label, value: [4, 9, 6, 12, 7][i], text: String([4, 9, 6, 12, 7][i]), color: null })) },
        { id: "d", size: "medium", title: "Sources", type: "chart", kind: "donut", unit: "%", points: [{ label: "Web", value: 52, text: "52%", color: "blue" }, { label: "Referral", value: 31, text: "31%", color: "green" }, { label: "Fair", value: 17, text: "17%", color: "orange" }] },
        { id: "e", size: "medium", title: "Next deals", type: "table", columns: [{ id: "1", name: "Company", align: "start" }, { id: "2", name: "Stage", align: "start" }, { id: "3", name: "Value", align: "end" }], rows: [["ACME", "Negotiation", "€8,000"], ["Novak Ltd", "Won", "€4,400"]].map(([name, stage, value], i) => ({ id: String(i), cells: [{ text: name }, { text: stage, color: i ? "green" : "yellow" }, { text: value }] })), more: 14 },
        { id: "f", size: "medium", title: "Visitors", type: "chart", kind: "line", unit: "", points: ["Oct", "Nov", "Dec", "Jan", "Feb", "Mar"].map((label, i) => ({ label, value: [20, 34, 28, 41, 39, 52][i], text: String([20, 34, 28, 41, 39, 52][i]), color: null })) },
        { id: "g", size: "medium", title: "By country", type: "chart", kind: "horizontal", unit: "", points: [["Germany", 48], ["Austria", 21], ["France", 12]].map(([label, value]) => ({ label: String(label), value: Number(value), text: String(value), color: null })) },
        { id: "h", size: "full", title: "Note", type: "text", blocks: [p("The warehouse closes at 2 pm on Friday.")] },
        { id: "i", size: "small", title: "", type: "unavailable" },
      ],
    },
  },
  board: { title: "Team board", body: { columns: COLUMNS } },
  calendar: { title: "This week", body: { from: "2027-03-09", days: 7, events: EVENTS } },
  announcements: {
    title: "News",
    body: {
      items: [
        { id: "n1", title: "Summer party on Thursday", at: AT - 180 * MINUTE, author: "Anna Berg", imageUrl: "/api/display/media/photo", blocks: [p("We meet at 5 pm in the foyer. Partners are welcome."), { type: "list", ordered: false, items: [{ spans: [{ text: "Buffet from 6 pm" }], depth: 0 }, { spans: [{ text: "Please answer by Wednesday", bold: true }], depth: 0 }] }] },
        { id: "n2", title: "New parking spaces", at: AT - 2880 * MINUTE, blocks: [p("There are twelve new spaces behind hall 3.")] },
      ],
    },
  },
  roomPlan: {
    title: "Rooms",
    body: {
      rooms: [
        { id: "1", name: "Alster", capacity: 8, status: "busy", statusUntil: AT + 25 * MINUTE },
        { id: "2", name: "Elbe", capacity: 14, status: "free", statusUntil: null },
        { id: "3", name: "Bille", capacity: 4, status: "checkin", statusUntil: AT + 6 * MINUTE },
      ],
    },
  },
  welcome: { title: "Welcome", body: { headline: "Welcome", guests: ["Ms. Novak, Novak Ltd", "Mr. Lind, ACME"], text: [p("Please check in at the reception.")], imageUrl: "/api/display/media/photo" } },
  qr: { title: "For guests", body: { items: [{ id: "1", title: "Guest Wi-Fi", text: "Network: Guest", qr: "WIFI:T:WPA;S:Guest;P:example;;" }, { id: "2", title: "Feedback", text: "How was the meeting?", qr: "https://flowplan.example/forms/feedback" }] } },
  page: {
    title: "House rules",
    body: {
      blocks: [
        { type: "heading", level: 1, spans: [{ text: "House rules" }] },
        p("Short and important."),
        { type: "callout", color: "yellow", icon: "💡", blocks: [p("The last one turns off the light.")] },
        { type: "list", ordered: true, start: 3, items: [{ spans: [{ text: "Third rule" }], depth: 0 }, { spans: [{ text: "a detail" }], depth: 1, ordered: false }, { spans: [{ text: "Fourth rule" }], depth: 0 }] },
        { type: "table", header: true, rows: [[[{ text: "Day" }], [{ text: "On duty" }]], [[{ text: "Monday" }], [{ text: "Anna" }]]] },
        { type: "unsupported", label: "Video" },
      ],
    },
  },
  picture: { title: "Whiteboard", body: { imageUrl: "/api/display/media/photo", width: 640, height: 400 } },
} satisfies { [T in DisplayItemType]: { title: string; body: DisplayBodies[T] } };
const item = (type: DisplayItemType, rev = "1") => ({ id: type, type, title: BODIES[type].title, rev, seconds: null });
export function state(more: Partial<State> = {}, items: DisplayItemType[] = []): State {
  return {
    version: 1,
    at: AT,
    zone: "Europe/Berlin",
    lang: "en",
    hour12: false,
    display: { id: "display", name: "Meeting room Alster", kind: "room" },
    brand: { name: "Example Ltd", accent: "#0069c4", logoUrl: null },
    appearance: "dark",
    power: { on: true, until: null },
    message: null,
    room: null,
    playlist: { rotateSeconds: 30, items: items.map((type) => item(type)), until: null },
    present: null,
    call: null,
    share: null,
    features: { book: true, checkin: true },
    ...more,
  };
}

// Somebody presents (§7), and the notes of the meeting that runs (§9).
export const PRESENT: Present = { id: "present", kind: "slides", title: "Quarterly review", by: "Anna", count: 3, index: 0 };
export const SLIDES: Slide[] = [
  { type: "slide", blocks: [{ type: "heading", level: 1, spans: [{ text: "Quarterly review" }] }, p("Where we stand, and what comes next.")] },
  { type: "slide", blocks: [{ type: "heading", level: 1, spans: [{ text: "Numbers" }] }, { type: "list", ordered: false, items: ["12 new customers", "€62,000 in open offers", "4.6 of 5 stars"].map((text) => ({ spans: [{ text }], depth: 0 })) }] },
  { type: "picture", imageUrl: "/api/display/media/photo", width: 640, height: 400 },
];
export const NOTES: Notes = {
  rev: "1",
  title: "Sprint planning",
  agenda: [{ type: "list", ordered: true, items: [{ spans: [{ text: "Offers of the week" }], depth: 0 }, { spans: [{ text: "Release 2.4" }], depth: 0 }] }, p("The trade fair needs two people on Thursday.")],
  tasks: [{ text: "Send the offer to ACME", person: "Ben", due: "2027-03-11", done: false }, { text: "Book the stand", person: "Anna", done: true }],
  decisions: [{ text: "Release 2.4 on Monday" }],
  transcribing: true,
  summary: [],
};

export type DisplayServer = {
  // null: not paired (401).
  state: State | null;
  bodies: Record<string, { title: string; body: unknown; type?: string }>;
  // Answers of a route instead of the usual one ("offline": no answer).
  answer: (path: string, body: any, route: Route) => { status: number; json: unknown } | "offline" | null;
  // Sent with the next event stream, once.
  events: { event: string; data?: unknown }[];
  slides: Slide[];
  notes: Notes | null;
  requests: { method: string; path: string; body: any; headers: Record<string, string> }[];
};
// The page must answer to the test alone: its service worker would fetch
// past the routes.
export async function routeDisplay(page: Page, first: State | null): Promise<DisplayServer> {
  const server: DisplayServer = { state: first, bodies: { ...BODIES }, answer: () => null, events: [], slides: SLIDES, notes: null, requests: [] };
  await page.addInitScript(`Object.defineProperty(Navigator.prototype, "serviceWorker", { configurable: true, get: () => undefined });`);
  await page.route(
    (url) => url.pathname.startsWith("/api/display/"),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice("/api/display/".length);
      const body = request.method() === "POST" ? request.postDataJSON() : null;
      server.requests.push({ method: request.method(), path, body, headers: request.headers() });
      const own = server.answer(path, body, route);
      if (own === "offline") return await route.abort("connectionrefused");
      if (own) return await route.fulfill({ status: own.status, json: own.json });
      if (path.startsWith("media/")) return await route.fulfill({ contentType: "image/png", body: diagramPng(640, 400) });
      if (path === "pair") return await route.fulfill({ status: 201, json: { pairId: "pair", secret: "s".repeat(43), code: "K7QM2WPD", url: "https://flowplan.example/#settings/displays/pair/K7QM2WPD", expiresAt: AT + 600_000, pollMs: 3000 } });
      if (path === "pair/poll") return await route.fulfill({ json: server.state ? { state: "paired", display: { id: "display", name: "Meeting room Alster" } } : { state: "waiting", pollMs: 3000 } });
      if (!server.state) return await route.fulfill({ status: 401, json: { error: "This display is not paired.", code: "unauthorized" } });
      if (path === "state") return await route.fulfill({ json: server.state });
      if (path === "events") {
        const text = server.events.splice(0).map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data ?? {})}\n\n`);
        return await route.fulfill({ contentType: "text/event-stream", body: `: connected\n\n${text.join("")}` });
      }
      if (path === "notes") return await route.fulfill(server.notes ? { json: server.notes, headers: { ETag: `"${server.notes.rev}"` } } : { status: 404, json: { error: "No notes.", code: "no_notes" } });
      const slide = /^present\/[^/]+\/slides\/(\d+)$/.exec(path);
      if (slide) return await route.fulfill(server.state.present && server.slides[Number(slide[1])] ? { json: { index: Number(slide[1]), ...server.slides[Number(slide[1])] }, headers: { ETag: `"s${slide[1]}"` } } : { status: 410, json: { error: "Over.", code: "ended" } });
      if (path.startsWith("content/")) {
        const id = path.slice("content/".length);
        const found = server.bodies[id];
        const rev = server.state.playlist.items.find((i) => i.id === id)?.rev ?? "1";
        return await route.fulfill(found ? { json: found.type === "unavailable" ? { id, type: "unavailable" } : { id, type: found.type ?? id, title: found.title, rev, updatedAt: 0, body: found.body } } : { status: 403, json: { error: "Not assigned.", code: "not_assigned" } });
      }
      return await route.fulfill({ json: { ok: true, ...(path.startsWith("room/") && { state: server.state }) } });
    },
  );
  return server;
}

/* ---------- A call and a shared screen without a media server (§8) ---------- */

// Instead of public/display/live.js: the people and screens a test names,
// with drawn pictures. window.__live says what the page asked of it.
export type Cast = { me: string; people?: string[]; cameras?: string[]; speaking?: string; screens?: { name: string; own?: boolean }[]; more?: number; noMicrophone?: boolean; quiet?: boolean };
type LiveEvents = { change(): void; lost(): void };
type LiveState = { mic: boolean; cam: boolean; may: boolean; silent: boolean; closed: number; connects: string[]; on: LiveEvents | null; cast: Cast };
function fakeLive(cast: Cast) {
  const drawn = (name: string, wide: boolean, at: number) => {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [1280, 720];
    const g = canvas.getContext("2d")!;
    const draw = () => {
      g.fillStyle = wide ? "#f4f2ee" : ["#31506b", "#5a4a78", "#3d6654", "#7a4f3f"][at % 4];
      g.fillRect(0, 0, 1280, 720);
      g.fillStyle = wide ? "#2b2a33" : "#e8c9ad";
      if (wide) {
        g.font = "600 56px sans-serif";
        g.fillText("Quarterly figures", 90, 130);
        [220, 340, 300, 460].forEach((height, i) => g.fillRect(120 + i * 270, 640 - height, 170, height));
      } else {
        g.beginPath();
        g.arc(640, 300, 130, 0, 7);
        g.ellipse(640, 720, 280, 240, 0, 0, 7);
        g.fill();
      }
    };
    draw();
    // A canvas gives a picture only when it is drawn again.
    setInterval(draw, 200);
    return canvas.captureStream(5).getVideoTracks()[0];
  };
  const it: LiveState = { mic: false, cam: false, may: !cast.quiet, silent: false, closed: 0, connects: [], on: null, cast };
  const tracks = new Map<string, MediaStreamTrack>();
  const track = (name: string, wide: boolean, at = 0) => {
    const key = `${name} ${wide}`;
    if (!tracks.has(key)) tracks.set(key, drawn(name, wide, at));
    return tracks.get(key)!;
  };
  const flowplanLive = async (media: { token: string }, on: LiveEvents) => {
    it.connects.push(media.token);
    it.on = on;
    [it.mic, it.cam] = [false, false];
    return {
      seen: () => ({
        people: [{ id: "me", name: it.cast.me, speaking: false, camera: it.cam ? track(it.cast.me, false) : null }].concat(
          (it.cast.people || []).map((name, i) => ({ id: name, name, speaking: it.cast.speaking === name, camera: (it.cast.cameras || []).indexOf(name) >= 0 ? track(name, false, i + 1) : null })),
        ),
        screens: (it.cast.screens || []).map((s) => ({ id: s.name, name: s.name, own: !!s.own, track: track(s.name, true) })),
        more: it.cast.more || 0,
      }),
      mine: () => ({ mic: it.mic, cam: it.cam, may: it.may }),
      sounds: () => !it.silent,
      microphone: async (wanted: boolean) => {
        if (it.cast.noMicrophone) throw new Error("NotFoundError");
        it.mic = wanted;
        on.change();
      },
      camera: async (wanted: boolean) => {
        it.cam = wanted;
        on.change();
      },
      play: () => {
        it.silent = false;
        on.change();
      },
      close: () => {
        it.closed++;
      },
    };
  };
  Object.assign(window, { __live: it, flowplanLive });
}
// The function goes over as text; tsx names its inner ones with a helper.
export async function routeLive(page: Page, cast: Cast) {
  await page.route("**/display/live.js*", (route) => route.fulfill({ contentType: "text/javascript", body: `var __name = (f) => f;(${fakeLive.toString()})(${JSON.stringify(cast).replace(/[<>\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)});` }));
}
export const CALL_FEATURES = { book: true, checkin: true, calls: true, screenShare: true };
export const callBooking = (more: Partial<Booking> = {}) => booking({ join: { kind: "flowplan", available: true }, ...more });
export const joined = (more: JsonMembers = {}) => ({ callId: "call", title: "Sprint planning", media: { url: "wss://livekit.example", token: "t", expiresAt: 0 }, me: "room", publish: { microphone: true, camera: true, screen: false }, captions: false, recording: null, ...more });
// Somebody sent their call here (#1518): the state says it, the display
// joins, and may send nothing until somebody in the room presses.
export const sent = (more: Partial<NonNullable<State["sent"]>> = {}): NonNullable<State["sent"]> => ({ id: "sent", callId: "call", title: "Meeting", by: "Ben Short", listens: false, ...more });
export const joinedSent = (speak = true, more: JsonMembers = {}) => joined({ title: "Meeting", publish: { microphone: false, camera: false, screen: false }, sent: { by: "Ben Short", speak }, ...more });
export const share = (active: string | null = null, room = "share.1"): NonNullable<State["share"]> => ({
  code: "7K4M2QXP",
  url: "https://flowplan.example/share-screen/7K4M2QXP",
  expiresAt: AT + 15 * MINUTE,
  active: active ? { id: room, name: active, media: { url: "wss://livekit.example", token: `x.${Buffer.from(JSON.stringify({ video: { room } })).toString("base64url")}.${Math.random()}`, expiresAt: AT + 240 * MINUTE } } : null,
});

/* ---------- "Send to a display" in the app (#1518) ---------- */

export type SendList = { rooms: unknown[]; own: unknown[]; sent: { id: string; displayId: string; name: string; own: boolean; by: string | null; joined: boolean; mayEnd: boolean }[] };
export const sendList = (): SendList => ({
  rooms: [
    { id: "alster", name: "Alster", display: null, capacity: 8, until: null },
    { id: "elbe", name: "Elbe", display: null, capacity: 14, until: AT + 100 * MINUTE },
  ],
  own: [{ id: "living", name: "Living room" }],
  sent: [],
});
// A server under test has no media server, so no call can go to a display:
// the app hears here that this one can, and who else is in it.
export async function routeSend(page: Page, list: SendList, more: unknown[] = []) {
  // As text, not a function (see fakeBiometricApp in scenes.ts): with tsx it
  // threw in the page, and the gallery's calls had no displays.
  await page.addInitScript(`(() => {
    const people = ${JSON.stringify(more)};
    const change = (value) => {
      for (const call of [value, value?.call]) if (call && typeof call === "object" && Array.isArray(call.people) && "displays" in call) [call.displays, call.people] = [true, call.people.concat(people)];
      return value;
    };
    const parse = JSON.parse,
      json = Response.prototype.json;
    JSON.parse = (text, reviver) => change(parse(text, reviver));
    Response.prototype.json = async function () {
      return change(await json.call(this));
    };
  })();`);
  const requests: { path: string; body: any }[] = [];
  const server = { list, requests, refuse: "" };
  await page.route(/\/api\/displays\/send(\/|\?|$)/, async (route) => {
    const request = route.request();
    if (request.method() === "GET") return await route.fulfill({ json: server.list });
    requests.push({ path: new URL(request.url()).pathname.replace("/api/displays/", ""), body: request.postDataJSON() });
    if (server.refuse) return await route.fulfill({ status: 409, json: { error: server.refuse } });
    await route.fulfill({ json: { id: "sent" } });
  });
  return server;
}
