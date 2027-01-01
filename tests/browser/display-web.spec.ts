// The display in a browser (#1474, /display) against the answers of
// docs/specs/displays.md: pairing, what is on the screen, the room's
// buttons, rotation, events, and what it does without a connection. The
// server's side has its own tests; here scripts/gallery/display-seed.ts
// answers. No spec depends on today: the page's time is the state's `at`.
import { expect, test, type Page } from "@playwright/test";
import { AT, BODIES, booking, CALL_FEATURES, callBooking, joined, joinedSent, NOTES, PRESENT, room, routeDisplay, routeLive, sent, share, state } from "../../scripts/gallery/display-seed";

const MINUTE = 60_000;
test.use({ viewport: { width: 1280, height: 720 }, locale: "en-GB" });
const scene = (page: Page) => page.locator(".scene:last-child");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
// The page's timers and clocks run as the test says.
async function open(page: Page) {
  await page.clock.install({ time: AT });
  await page.goto("/display");
}
// Time in small steps, so that answers arrive in between.
async function pass(page: Page, ms: number, step = 1000) {
  for (let done = 0; done < ms; done += step) await page.clock.runFor(Math.min(step, ms - done));
}
// The clock moves on in steps until the text is there: the answers come in
// real time, whatever the page's clock says. Large steps: every stream here
// ends at once, and the page waits longer each time before it asks again, at
// random up to 24 s on its clock after the fifth (#1249).
const appears = async (page: Page, text: string) =>
  await expect
    .poll(async () => (await page.clock.runFor(2000), await page.getByText(text).first().isVisible()), { intervals: [150], message: text })
    .toBe(true);

test("pairs with a code, stays paired, and forgets everything when it is removed", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => /Content Security Policy|Refused/.test(message.text()) && errors.push(message.text()));
  page.on("pageerror", (error) => errors.push(error.message));
  const server = await routeDisplay(page, null);
  await open(page);
  await page.clock.runFor(1500);
  await expect(page.getByText("K7QM 2WPD")).toBeVisible();
  await expect(page.getByRole("img")).toBeVisible();
  const asked = server.requests.find((r) => r.path === "pair")!.body;
  expect(asked).toMatchObject({ platform: "web", lang: "en" });
  expect(asked.deviceId).toMatch(/^[0-9a-f-]{36}$/);
  server.state = state({ room: room(booking()) });
  await pass(page, 4000);
  await expect(scene(page).getByText("Sprint planning")).toBeVisible();
  // Removed in the administration: back to a code, nothing left behind.
  server.state = null;
  await pass(page, 65_000);
  await expect(page.getByText("K7QM 2WPD")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("flowplan-display"))).toBeNull();
  expect(errors).toEqual([]);
});
test("a code that ran out is replaced without a word; declined says so", async ({ page }) => {
  const server = await routeDisplay(page, null);
  let code = 0;
  server.answer = (path) => {
    if (path === "pair") return { status: 201, json: { pairId: `p${++code}`, secret: "s", code: code === 1 ? "AAAA2222" : "BBBB3333", url: "https://flowplan.example/x", expiresAt: 0, pollMs: 3000 } };
    if (path === "pair/poll") return code === 1 ? { status: 410, json: { error: "Expired.", code: "expired" } } : { status: 403, json: { error: "Declined.", code: "declined" } };
    return null;
  };
  await open(page);
  await page.clock.runFor(1500);
  await expect(page.getByText("AAAA 2222")).toBeVisible();
  await pass(page, 5000);
  await expect(page.getByText("BBBB 3333")).toBeVisible();
  await pass(page, 4000);
  await expect(page.getByText("The connection was declined.")).toBeVisible();
  await button(page, "New code").click();
  await page.clock.runFor(1500);
  await expect(page.getByText("BBBB 3333")).toBeVisible();
});
test("displays switched off on the instance", async ({ page }) => {
  const server = await routeDisplay(page, null);
  server.answer = (path) => (path === "pair" ? { status: 403, json: { error: "Off.", code: "displays_off" } } : null);
  await open(page);
  await page.clock.runFor(1500);
  await expect(page.getByText("Displays are switched off on this instance.")).toBeVisible();
  // Nothing asks for a code that is not there (#1588).
  await expect(page.getByText("Scan the QR code")).toHaveCount(0);
  await expect(page.getByText("Connect this display")).toHaveCount(0);
  // Switched on again: a code comes by itself.
  server.answer = () => null;
  await pass(page, 65_000, 5000);
  await expect(page.getByText("K7QM 2WPD")).toBeVisible();
  await expect(page.getByText("Scan the QR code")).toBeVisible();
});

test("switched off while paired: nothing of the old content, and back without a new code", async ({ page }) => {
  const server = await routeDisplay(page, state({ room: room(booking()) }));
  await open(page);
  await expect(scene(page).getByText("Sprint planning")).toBeVisible();
  server.answer = () => ({ status: 403, json: { error: "Off.", code: "displays_off" } });
  await pass(page, 65_000);
  await expect(page.getByText("Displays are switched off on this instance.")).toBeVisible();
  await expect(page.getByText("Sprint planning")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("flowplan-display"))).toBeNull();
  const before = server.requests.length;
  await pass(page, 3 * MINUTE, 5000);
  const asked = server.requests.slice(before).map((r) => r.path);
  expect(new Set(asked)).toEqual(new Set(["state"]));
  expect(asked.length).toBeLessThanOrEqual(4);
  server.answer = () => null;
  await pass(page, 65_000);
  await expect(scene(page).getByText("Sprint planning")).toBeVisible();
  expect(server.requests.filter((r) => r.path === "pair")).toEqual([]);
});

test("the free room: booking sends one key per press and shows the answer's state", async ({ page }) => {
  const server = await routeDisplay(page, state({ room: room(null) }));
  await open(page);
  await expect(scene(page).getByText("Free until 11:30")).toBeVisible();
  await expect(scene(page).getByText("Customer call ACME")).toBeVisible();
  let failed = 0;
  server.answer = (path) => {
    if (path !== "room/book") return null;
    // The first answer gets lost: the same press is repeated.
    if (!failed++) return "offline";
    server.state = state({ room: room(booking({ title: "Booked here", organizer: undefined })) });
    return { status: 200, json: { ok: true, state: server.state } };
  };
  await button(page, "30 min").click();
  await expect(button(page, "30 min")).toBeDisabled();
  await pass(page, 2000);
  await expect(scene(page).getByText("Booked here")).toBeVisible();
  const presses = server.requests.filter((r) => r.path === "room/book");
  expect(presses.map((r) => r.body)).toEqual([{ minutes: 30 }, { minutes: 30 }]);
  expect(presses[0].headers["idempotency-key"]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(presses[1].headers["idempotency-key"]).toBe(presses[0].headers["idempotency-key"]);
});
test("somebody was faster: the message and the fresh state", async ({ page }) => {
  const server = await routeDisplay(page, state({ room: room(null) }));
  await open(page);
  server.answer = (path) => (path === "room/book" ? { status: 409, json: { error: "Somebody was faster.", code: "conflict", state: state({ room: room(booking({ private: true, title: undefined, organizer: undefined })) }) } } : null);
  await button(page, "15 min").click();
  await expect(page.getByRole("status")).toHaveText("Somebody was faster.");
  await expect(scene(page).getByText("Busy until 10:45")).toBeVisible();
  await expect(scene(page).getByText("Sprint planning")).toHaveCount(0);
});
test("check-in, extend and end with a remote control's arrows and Enter", async ({ page }) => {
  const server = await routeDisplay(page, state({ room: room(booking({ checkin: { required: true, done: false, by: AT + 6 * MINUTE } })) }));
  await open(page);
  await expect(scene(page).getByText("Please check in by 10:26")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(button(page, "Check in")).toBeFocused();
  server.answer = (path) => (path.startsWith("room/") ? { status: 200, json: { ok: true, state: (server.state = state({ room: room(booking()) })) } } : null);
  await page.keyboard.press("Enter");
  await expect(button(page, "+15 min")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(button(page, "+30 min")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => server.requests.filter((r) => r.path === "room/extend").map((r) => r.body)).toEqual([{ booking: "now", minutes: 30 }]);
  // "End" asks once more, and forgets the question after a while.
  await expect(button(page, "End")).toBeEnabled();
  await button(page, "End").click();
  await expect(button(page, "Really end?")).toBeVisible();
  await pass(page, 7000);
  await expect(button(page, "End")).toBeVisible();
  await button(page, "End").click();
  await button(page, "Really end?").click();
  await expect.poll(() => server.requests.filter((r) => r.path === "room/end").map((r) => r.body)).toEqual([{ booking: "now" }]);
});

test("the playlist turns through every type and stays small", async ({ page }) => {
  const types = ["dashboard", "board", "calendar", "announcements", "roomPlan", "welcome", "qr", "page", "picture"] as const;
  const server = await routeDisplay(page, state({ display: { id: "d", name: "Foyer", kind: "wall" } }, [...types]));
  // One that may not be shown any more, one this page does not know.
  server.state!.playlist.items.push({ id: "gone", type: "page", title: "Gone", rev: "1", seconds: null }, { id: "new", type: "hologram" as never, title: "New", rev: "1", seconds: null });
  server.bodies.gone = { title: "Gone", body: {}, type: "unavailable" };
  server.bodies.new = { title: "New", body: {}, type: "hologram" };
  await open(page);
  const seen: string[] = [];
  const texts = ["€12,400", "Release 2.4", "Trade fair", "Summer party on Thursday", "Elbe", "Mr. Lind, ACME", "How was the meeting?", "Fourth rule"];
  for (const text of texts) {
    await expect(scene(page).getByText(text, { exact: false }).first()).toBeVisible();
    seen.push(text);
    await page.keyboard.press("ArrowRight");
  }
  await expect(scene(page).locator(".picture img")).toBeVisible();
  expect(seen).toEqual(texts);
  await page.keyboard.press("ArrowRight");
  await expect(scene(page).getByText("€12,400")).toBeVisible();
  // By itself: the next one when its time is over (two pages of 15 s).
  await pass(page, 31_000);
  await expect(scene(page).getByText("Team board")).toBeVisible();
  // Two hours later nothing has piled up.
  await pass(page, 5 * MINUTE, 5000);
  const size = () => page.evaluate(() => [document.querySelectorAll("*").length, document.querySelectorAll(".scene").length]);
  await pass(page, 2 * 60 * MINUTE, 30_000);
  const [elements, scenes] = await size();
  expect(scenes).toBeLessThanOrEqual(2);
  expect(elements).toBeLessThan(700);
});
test("a dashboard: a tile's caption stays in its tile, the page number below the cards, hidden rows are counted", async ({ page }) => {
  const server = await routeDisplay(page, state({}, ["dashboard"]));
  // More rows than the tile has room for, besides the 14 the server left out.
  const rows = Array.from({ length: 12 }, (_, i) => ({ id: String(i), cells: [{ text: `Deal ${i + 1}` }, { text: "Won" }, { text: "€100" }] }));
  server.bodies.dashboard = { title: "Sales", body: { tiles: BODIES.dashboard.body.tiles.map((t) => (t.type === "table" ? { ...t, rows } : t)) } };
  await open(page);
  const box = async (at: ReturnType<typeof scene>) => (await at.boundingBox())!;
  const tile = await box(scene(page).locator(".tile", { hasText: "Revenue in March" }));
  const caption = await box(scene(page).getByText("Target €20,000"));
  expect(caption.x).toBeGreaterThanOrEqual(tile.x);
  expect(caption.x + caption.width).toBeLessThanOrEqual(tile.x + tile.width);
  expect(caption.y + caption.height).toBeLessThanOrEqual(tile.y + tile.height);
  // The numbers of neighbouring tiles on one height, with and without a caption.
  const middle = ({ y, height }: { y: number; height: number }) => y + height / 2;
  const value = async (title: string) => middle(await box(scene(page).locator(".tile", { hasText: title }).locator(".value")));
  expect(Math.abs((await value("Revenue in March")) - (await value("Open requests")))).toBeLessThanOrEqual(1);
  // Their titles at the top, like every other tile's.
  const title = async (name: string) => (await box(scene(page).getByText(name, { exact: true }))).y;
  expect(Math.abs((await title("Revenue in March")) - (await title("Requests per day")))).toBeLessThanOrEqual(1);
  const last = await box(scene(page).locator(".tile", { hasText: "Next deals" }));
  expect((await box(scene(page).getByText("1 of 2"))).y).toBeGreaterThan(last.y + last.height);
  const shown = await scene(page).locator(".grid-table .body .tr:visible").count();
  expect(shown).toBeLessThan(12);
  await expect(scene(page).getByText(`+${12 + 14 - shown} more`)).toBeVisible();
});
test("a long document turns its pages, no line is cut", async ({ page }) => {
  const server = await routeDisplay(page, state({}, ["page"]));
  server.bodies.page = { title: "Long", body: { blocks: Array.from({ length: 60 }, (_, i) => ({ type: "paragraph", spans: [{ text: `Paragraph ${i + 1} with some words that fill the line of a screen.` }] })) } };
  await open(page);
  await expect(scene(page).getByText("1 of", { exact: false })).toBeVisible();
  const inView = (text: string) => page.evaluate((wanted) => {
    const box = document.querySelector(".flow")!.getBoundingClientRect();
    const found = [...document.querySelectorAll(".flow p")].find((el) => el.textContent!.startsWith(wanted))!.getBoundingClientRect();
    return found.left >= box.left - 1 && found.right <= box.right + 1 && found.bottom <= box.bottom + 1;
  }, text);
  expect(await inView("Paragraph 1 ")).toBe(true);
  expect(await inView("Paragraph 60 ")).toBe(false);
  let last = false;
  for (let i = 0; i < 20 && !last; i++) {
    await pass(page, 5000);
    last = await inView("Paragraph 60 ");
  }
  expect(last).toBe(true);
});
test("new content is loaded when the state names a new revision", async ({ page }) => {
  const server = await routeDisplay(page, state({}, ["page"]));
  await open(page);
  await expect(scene(page).getByText("Fourth rule")).toBeVisible();
  server.bodies.page = { title: "House rules", body: { blocks: [{ type: "paragraph", spans: [{ text: "Changed" }] }] } };
  server.state!.playlist.items[0].rev = "2";
  await pass(page, 62_000);
  await expect(scene(page).getByText("Changed")).toBeVisible();
});

test("what counts more: an urgent message, the night, a booking, the playlist", async ({ page }) => {
  const server = await routeDisplay(page, state({ room: room(null) }, ["page"]));
  await open(page);
  await expect(scene(page).getByText("Fourth rule")).toBeVisible();
  // Ten minutes before a booking the room shows by itself.
  server.state = state({ room: room(null, { next: [booking({ start: AT + 9 * MINUTE, end: AT + 60 * MINUTE })] }) }, ["page"]);
  await pass(page, 62_000);
  await expect(scene(page).getByText("Sprint planning")).toBeVisible();
  server.state = state({ power: { on: false, until: null }, room: room(booking()) }, ["page"]);
  await pass(page, 62_000);
  await expect(page.locator(".black")).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.querySelector("#display")!).backgroundColor)).toBe("rgb(0, 0, 0)");
  server.state = state({ power: { on: false, until: null }, message: { id: "m", text: "Fire drill at 11. Please stay calm.", level: "urgent", until: AT + 60 * MINUTE } });
  await pass(page, 62_000);
  await expect(page.getByRole("alert")).toHaveText("Fire drill at 11. Please stay calm.");
  server.state = state({ message: { id: "n", text: "Fresh fruit in the kitchen", level: "info", until: null } }, ["page"]);
  await pass(page, 62_000);
  await expect(scene(page).getByText("Fourth rule")).toBeVisible();
  await expect(page.getByText("Fresh fruit in the kitchen")).toBeVisible();
});
test("a touch asks for the room, and the playlist comes back", async ({ page }) => {
  await routeDisplay(page, state({ room: room(null) }, ["page"]));
  await open(page);
  await expect(scene(page).getByText("Fourth rule")).toBeVisible();
  await page.mouse.click(600, 400);
  await expect(button(page, "30 min")).toBeVisible();
  await pass(page, 62_000);
  await expect(scene(page).getByText("Fourth rule")).toBeVisible();
});
test("what changed before the event stream stood is not missed", async ({ page }) => {
  const server = await routeDisplay(page, state({}, ["page"]));
  server.answer = (path) => {
    // Assigned between the first state and the stream.
    if (path === "events") server.state = state({}, ["qr"]);
    return null;
  };
  await open(page);
  await page.clock.runFor(1500);
  await expect(scene(page).getByText("How was the meeting?")).toBeVisible();
});
test("events: identify shows the name, state reads again, an unknown one does nothing", async ({ page }) => {
  const server = await routeDisplay(page, state({ room: room(null) }));
  server.events = [{ event: "hologram" }, { event: "identify" }, { event: "state" }];
  await open(page);
  await page.clock.runFor(1000);
  await expect(page.getByText("Meeting room Alster")).toBeVisible();
  await expect.poll(() => server.requests.filter((r) => r.path === "state").length).toBeGreaterThan(1);
  await pass(page, 11_000);
  await expect(page.getByText("Meeting room Alster")).toBeHidden();
  await pass(page, 60_000);
  const beat = server.requests.find((r) => r.path === "heartbeat")!.body;
  expect(beat).toMatchObject({ showing: "room", error: null });
});

test("without a connection: the last content with a mark, bookings only for a while, and also after a restart", async ({ page }) => {
  const server = await routeDisplay(page, state({ room: room(booking({ end: AT + 90 * MINUTE })) }, ["page", "qr"]));
  await open(page);
  await expect(scene(page).getByText("Sprint planning")).toBeVisible();
  await pass(page, 2000);
  server.answer = () => "offline";
  await pass(page, 3 * MINUTE, 5000);
  await expect(page.getByText("No connection since 10:", { exact: false })).toBeVisible();
  await expect(scene(page).getByText("Sprint planning")).toBeVisible();
  await pass(page, 14 * MINUTE, 10_000);
  await expect(scene(page).getByText("Sprint planning")).toHaveCount(0);
  await expect(scene(page).getByText("No connection", { exact: true })).toBeVisible();
  // Nothing about the guests' Wi-Fi is kept on the device.
  const kept = await page.evaluate(() => localStorage.getItem("flowplan-display")!);
  expect(kept).toContain("House rules");
  expect(kept).not.toContain("WIFI:");
  await page.reload();
  await expect(scene(page).getByText("No connection", { exact: true })).toBeVisible();
  server.answer = () => null;
  await pass(page, 20_000);
  await expect(scene(page).getByText("Sprint planning")).toBeVisible();
});
test("loads itself anew at night while nothing is shown, never without the server", async ({ page }) => {
  const server = await routeDisplay(page, state({ power: { on: false, until: null } }));
  await open(page);
  await expect(page.locator(".black")).toBeVisible();
  let loads = 0;
  page.on("framenavigated", () => loads++);
  // Two nights on, at 3:20: the server is away, the page stays.
  const later = 41 * 60 * MINUTE;
  server.answer = () => "offline";
  await page.clock.fastForward(later);
  await pass(page, 3 * MINUTE, 5000);
  expect(loads).toBe(0);
  server.answer = () => null;
  server.state = state({ at: AT + later, power: { on: false, until: null } });
  await pass(page, 3 * MINUTE, 5000);
  await expect.poll(() => loads).toBe(1);
  await expect(page.locator(".black")).toBeVisible();
  // Once a night.
  await pass(page, 5 * MINUTE, 5000);
  expect(loads).toBe(1);
});
test("the display's own language, zone and look", async ({ page }) => {
  await routeDisplay(page, state({ lang: "de", zone: "America/New_York", appearance: "light", hour12: false, room: room(null) }));
  await open(page);
  await expect(scene(page).getByText("Frei bis 05:30")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
});
test("the tablet beside a door, upright", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 1280 });
  await routeDisplay(page, state({ display: { id: "d", name: "Door", kind: "door" }, room: room(null) }));
  await open(page);
  await expect(button(page, "60 min")).toBeInViewport();
  await expect(scene(page).getByText("Guest Wi-Fi")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
test("the page is its own: a strict policy, none of the app's files", async ({ request }) => {
  const response = await request.get("/display");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-security-policy"]).toBe("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  const html = await response.text();
  expect(html).not.toMatch(/_next|style=|<script>/i);
  expect((await request.get("/display/display.js")).status()).toBe(200);
  // Its service worker looks after /display, above its own folder.
  expect((await request.get("/display/sw.js")).headers()["service-worker-allowed"]).toBe("/display");
});

/* ---------- Calls and shared screens (§8), with a stand-in for the media server ---------- */

const live = (page: Page, act: (it: any) => unknown) => page.evaluate(`(${act.toString()})(window.__live)`);
test("the room joins its meeting's call: microphone and camera only by hand, consent, captions, leaving", async ({ page }) => {
  await routeLive(page, { me: "Alster", people: ["Ben Short"], cameras: ["Ben Short"], speaking: "Ben Short" });
  const server = await routeDisplay(page, state({ room: room(callBooking()), features: CALL_FEATURES }));
  let recorded = true;
  server.answer = (path, body) => {
    if (path !== "call/join") return null;
    if (body.callId) return { status: 200, json: joined({ recording: { status: "recording", kind: "av", by: "Ben Short" } }) };
    return recorded && !body.consent ? { status: 428, json: { error: "Recorded.", code: "consent" } } : { status: 200, json: joined() };
  };
  await open(page);
  // Recorded already: asked before anything is sent; "Cancel" stays out.
  await button(page, "Join the meeting").click();
  await expect(page.getByText("This call is being recorded. Does everybody in the room agree?")).toBeVisible();
  await button(page, "Cancel").click();
  await button(page, "Join the meeting").click();
  await button(page, "Agree and join").click();
  await expect(scene(page).locator(".seat", { hasText: "Ben Short" })).toHaveClass(/speaking/);
  await expect(scene(page).locator(".seat video:visible")).toHaveCount(1);
  const bodies = (path: string) => server.requests.filter((r) => r.path === path).map((r) => r.body);
  expect(bodies("call/join")).toEqual([{ booking: "now" }, { booking: "now" }, { booking: "now", consent: true }]);
  // Nothing switched itself on.
  expect(await live(page, (it) => [it.mic, it.cam])).toEqual([false, false]);
  await button(page, "Switch the microphone on").click();
  await expect(button(page, "Switch the microphone off")).toBeVisible();
  await expect.poll(() => bodies("call/media").pop()).toEqual({ callId: "call", mic: true, cam: false });
  // Muted by a moderator: said to the others, and not switched on again.
  await live(page, (it) => ((it.mic = false), it.on.change()));
  await expect(button(page, "Switch the microphone on")).toBeVisible();
  await expect.poll(() => bodies("call/media").pop()).toEqual({ callId: "call", mic: false, cam: false });

  // Events of the call: words, a question to the room, the recording.
  recorded = false;
  server.events.push({ event: "call", data: { callId: "other", type: "ended" } }, { event: "call", data: { callId: "call", type: "captions", name: "Ben", text: "Good morning" } }, { event: "call", data: { callId: "call", type: "recording", recording: { status: "asking", kind: "av", by: "Ben Short" } } });
  await pass(page, 4000, 500);
  await expect(page.getByText("Ben: Good morning")).toBeVisible();
  await expect(page.getByText("Ben Short would like to record the call.")).toBeVisible();
  await button(page, "Agree").click();
  await expect(page.getByText("Being recorded")).toBeVisible();
  await expect(button(page, "Agree")).toHaveCount(0);
  expect(bodies("call/join").pop()).toEqual({ callId: "call", consent: true });
  await pass(page, 20_000);
  await expect(page.getByText("Ben: Good morning")).toBeHidden();
  expect(bodies("call/alive").length).toBeGreaterThan(0);

  await button(page, "Leave").click();
  await expect(button(page, "Join the meeting")).toBeVisible();
  expect(bodies("call/leave")).toEqual([{ callId: "call" }]);
  expect(await live(page, (it) => it.closed)).toBe(1);
});
test("in a call: a broken connection is taken up again, the end is said, a missing microphone too", async ({ page }) => {
  await routeLive(page, { me: "Alster", noMicrophone: true, screens: [{ name: "Alster · Ben", own: true }] });
  const server = await routeDisplay(page, state({ room: room(callBooking()), features: CALL_FEATURES, share: share() }));
  let ended = false;
  server.answer = (path) => {
    if (path === "call/join") return { status: 200, json: joined() };
    if (path === "call/token") return ended ? { status: 410, json: { error: "Over.", code: "ended" } } : { status: 200, json: { media: { url: "wss://livekit.example", token: "t2", expiresAt: 0 } } };
    return null;
  };
  await open(page);
  await button(page, "Join the meeting").click();
  // The room's own laptop, stopped here.
  await expect(scene(page).locator(".shared-screen video")).toBeVisible();
  await button(page, "Stop sharing").click();
  await expect.poll(() => server.requests.filter((r) => r.path === "share/stop").length).toBe(1);
  await button(page, "Switch the microphone on").click();
  await expect(page.getByRole("status")).toContainText("The microphone can't be switched on.");
  await live(page, (it) => it.on.lost());
  await expect.poll(() => live(page, (it) => it.connects)).toEqual(["t", "t2"]);
  await expect(button(page, "Leave")).toBeVisible();
  ended = true;
  await live(page, (it) => it.on.lost());
  await expect(page.getByRole("status")).toHaveText("The room is no longer in the call.");
  await expect(button(page, "Join the meeting")).toBeVisible();
});
test("a call sent to the room: it joins by itself, silent until a press here, and ends here or there", async ({ page }) => {
  await routeLive(page, { me: "Alster", quiet: true, people: ["Ben Short"], cameras: ["Ben Short"] });
  const inRoom = { room: room(booking({ private: true, title: undefined, organizer: undefined, checkin: null })), features: CALL_FEATURES };
  const server = await routeDisplay(page, state({ ...inRoom, sent: sent() }));
  const bodies = (path: string) => server.requests.filter((r) => r.path === path).map((r) => r.body);
  let speaks = true;
  server.answer = (path) => {
    if (path === "call/join") return { status: 200, json: joinedSent() };
    if (path !== "call/speak") return null;
    return speaks ? { status: 200, json: { publish: { microphone: true, camera: true, screen: false }, media: { url: "wss://livekit.example", token: "may", expiresAt: 0 } } } : { status: 403, json: { error: "Not now." } };
  };
  await open(page);
  await appears(page, "Sent by Ben Short");
  await expect(page.getByText("The microphone and the camera stay off until somebody here switches them on.")).toBeVisible();
  expect(bodies("call/join")).toEqual([{ callId: "call" }]);
  expect(bodies("call/speak")).toEqual([]);
  expect(await live(page, (it) => [it.mic, it.cam])).toEqual([false, false]);
  // Refused: said, and nothing is on.
  speaks = false;
  await button(page, "Switch the microphone on").click();
  await expect(page.getByRole("status")).toContainText("Not now.");
  expect(await live(page, (it) => it.mic)).toBe(false);
  // The media server says that it may now: on without a new connection.
  speaks = true;
  await button(page, "Switch the microphone on").click();
  await expect.poll(() => bodies("call/speak").length).toBe(2);
  await live(page, (it) => ((it.may = true), it.on.change()));
  await expect
    .poll(async () => (await page.clock.runFor(200), await live(page, (it) => it.mic)), { intervals: [100] })
    .toBe(true);
  expect(await live(page, (it) => it.connects)).toEqual(["t"]);
  // Ended here: told to the server, and not joined again while the old state stands.
  await button(page, "End it here").click();
  await expect.poll(() => bodies("call/leave")).toEqual([{ callId: "call" }]);
  await pass(page, 5000);
  expect(bodies("call/join")).toHaveLength(1);
  // The next one, taken back by its sender.
  server.state = state({ ...inRoom, sent: sent({ id: "second", by: "Cem Yilmaz" }) });
  server.events.push({ event: "state" });
  await appears(page, "Sent by Cem Yilmaz");
  server.state = state(inRoom);
  server.events.push({ event: "state" });
  // Its scene fades out on the page's clock, once the page heard of it: the
  // clock goes on until it is gone. (The words alone may still be the ones
  // of the first call's end.)
  await expect
    .poll(async () => (await page.clock.runFor(500), await button(page, "End it here").count()), { intervals: [150] })
    .toBe(0);
  await appears(page, "The call on this display has ended.");
  expect(bodies("call/leave")).toHaveLength(1);
});
test("a call sent to one's own display: watch and listen, no microphone; a recording asks a room first", async ({ page }) => {
  await routeLive(page, { me: "Living room", quiet: true, people: ["Ben Short"], screens: [{ name: "Ben Short" }] });
  const server = await routeDisplay(page, state({ display: { id: "d", name: "Living room", kind: "wall" }, sent: sent({ listens: true, title: "Sprint planning" }), features: CALL_FEATURES }));
  let consent = false;
  server.answer = (path, body) => (path !== "call/join" ? null : consent && !body.consent ? { status: 428, json: { error: "Recorded.", code: "consent" } } : { status: 200, json: joinedSent(!consent ? false : true, { me: "me", title: "Sprint planning" }) });
  await open(page);
  await appears(page, "This display only watches and listens.");
  await expect(scene(page).locator(".shared-screen video")).toBeVisible();
  await expect(page.getByRole("button", { name: /microphone|camera/ })).toHaveCount(0);
  // Not a participant of its own.
  await expect(scene(page).getByText("Living room")).toHaveCount(0);
  consent = true;
  server.state = state({ room: room(null), sent: sent({ id: "second" }), features: CALL_FEATURES });
  server.events.push({ event: "state" });
  await appears(page, "Agree and join");
  await expect(page.getByText("Sent by Ben Short. This call is being recorded. Does everybody in the room agree?")).toBeVisible();
  await button(page, "Agree and join").click();
  await appears(page, "The microphone and the camera stay off until somebody here switches them on.");
});
test("why the room can't join: not begun, elsewhere, or from the door", async ({ page }) => {
  const server = await routeDisplay(page, state({ room: room(callBooking({ join: { kind: "flowplan", available: false, reason: "not_started" } })), features: CALL_FEATURES }));
  await open(page);
  await expect(page.getByText("The call hasn't started yet.")).toBeVisible();
  await expect(button(page, "Join the meeting")).toHaveCount(0);
  server.state = state({ display: { id: "d", name: "Door", kind: "door" }, room: room(callBooking()), features: CALL_FEATURES });
  await page.reload();
  await expect(button(page, "End")).toBeVisible();
  await expect(button(page, "Join the meeting")).toHaveCount(0);
});
test("a laptop's screen: the code in the room view, then the screen, stopped from here", async ({ page }) => {
  await routeLive(page, { me: "Display", screens: [{ name: "Ben" }] });
  const shared = (active: string | null, media = "share.1") => state({ room: room(null), features: CALL_FEATURES, share: share(active, media) });
  const server = await routeDisplay(page, shared(null));
  await open(page);
  await expect(page.getByText("7K4M 2QXP")).toBeVisible();
  // Whole, like the guests' network below it: the column cuts off what does not fit.
  const over = (text: Element) => {
    const range = document.createRange();
    range.selectNodeContents(text);
    const [inner, column] = [range.getBoundingClientRect(), text.closest(".later")!.getBoundingClientRect()];
    return Math.max(inner.right - column.right, inner.bottom - column.bottom);
  };
  expect(await page.getByText("7K4M 2QXP").evaluate(over)).toBeLessThanOrEqual(0);
  expect(await page.getByText("Network: Guest").evaluate(over)).toBeLessThanOrEqual(0);
  await expect(page.getByText("flowplan.example/share-screen", { exact: false })).toBeVisible();
  server.state = shared("Laptop of Ben");
  server.events.push({ event: "state" });
  await appears(page, "Laptop of Ben");
  await expect(page.locator(".watch video")).toBeVisible();
  // Read again with a new token for the same share: the picture stays.
  server.state = shared("Laptop of Ben");
  server.events.push({ event: "state" });
  await pass(page, 8000, 500);
  expect(await live(page, (it) => [it.connects.length, it.closed])).toEqual([1, 0]);
  // The next laptop.
  server.state = shared("Laptop of Cem", "share.2");
  server.events.push({ event: "state" });
  await appears(page, "Laptop of Cem");
  await expect.poll(async () => await live(page, (it) => it.connects.length)).toBe(2);
  expect(await live(page, (it) => [it.connects.length, it.closed])).toEqual([2, 1]);
  await scene(page).getByRole("button", { name: "Stop sharing" }).click();
  await expect.poll(() => server.requests.filter((r) => r.path === "share/stop").length).toBe(1);
  server.state = shared(null);
  server.events.push({ event: "state" });
  await appears(page, "7K4M 2QXP");
  expect(await live(page, (it) => it.closed)).toBe(2);
});
test("the media server's client loads under the page's policy and names what it can do", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => /Content Security Policy/.test(message.text()) && errors.push(message.text()));
  // The real file, no server behind the address: said, and back in the room.
  const server = await routeDisplay(page, state({ room: room(callBooking()), features: CALL_FEATURES }));
  server.answer = (path) => (path === "call/join" ? { status: 200, json: joined({ media: { url: "wss://livekit.invalid", token: "none", expiresAt: 0 } }) } : null);
  await open(page);
  await button(page, "Join the meeting").click();
  await expect.poll(() => page.evaluate(() => typeof (window as any).flowplanLive)).toBe("function");
  await pass(page, 60_000);
  await expect(button(page, "Join the meeting")).toBeVisible();
  await expect.poll(() => server.requests.filter((r) => r.path === "call/leave").length).toBe(1);
  // Only the address the instance does not have is refused.
  expect(errors.filter((text) => !text.includes("livekit.invalid"))).toEqual([]);
});

test("somebody presents: slides, steps and the pointer, the remote control's arrows, and the end", async ({ page }) => {
  const server = await routeDisplay(page, state({ room: room(booking()), present: { ...PRESENT } }));
  server.events = [{ event: "present", data: { id: PRESENT.id, index: 0, pointer: { x: 0.5, y: 0.25 } } }];
  await open(page);
  await pass(page, 2000);
  await expect(scene(page).getByText("Where we stand")).toBeVisible();
  await expect(page.locator(".pointer:visible")).toHaveCount(1);
  await expect(page.getByText("Sprint planning")).toHaveCount(0);
  server.answer = (path, body) => {
    if (path !== `present/${PRESENT.id}`) return null;
    server.state = state({ room: room(booking()), present: { ...PRESENT, index: body.index } });
    return { status: 200, json: { ok: true, index: body.index } };
  };
  await page.keyboard.press("ArrowRight");
  await expect(scene(page).getByText("12 new customers")).toBeVisible();
  await expect(page.locator(".pointer:visible")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(scene(page).locator(".slide-area img")).toBeVisible();
  expect(server.requests.filter((r) => r.path === `present/${PRESENT.id}`).map((r) => r.body)).toEqual([{ index: 1 }, { index: 2 }]);
  // Nothing of it stays on the device.
  expect(await page.evaluate(() => localStorage.getItem("flowplan-display") ?? "")).not.toContain("Quarterly");
  server.state = state({ room: room(booking()) });
  server.events = [{ event: "state" }];
  await pass(page, 70_000);
  await expect(scene(page).getByText("Sprint planning")).toBeVisible();
});
test("live notes beside the room; a recording is named also without them and on a black screen", async ({ page }) => {
  const features = { book: true, checkin: true, notes: true };
  const server = await routeDisplay(page, state({ room: room(booking()), features }));
  server.notes = NOTES;
  await open(page);
  await expect(scene(page).getByText("Send the offer to ACME")).toBeVisible();
  await expect(scene(page).getByText("Release 2.4 on Monday")).toBeVisible();
  const notice = page.getByText("This meeting is being transcribed");
  await expect(notice).toBeVisible();
  server.notes = { ...NOTES, rev: "2", title: "", agenda: [], tasks: [], decisions: [] };
  server.state = state({ room: room(booking()), features, power: { on: false, until: null } });
  await pass(page, 65_000, 5000);
  await expect(page.locator("#display.off")).toBeVisible();
  await expect(notice).toBeVisible();
  await expect(page.getByText("Send the offer to ACME")).toHaveCount(0);
  server.notes = null;
  server.state = state({ room: room(booking()) });
  await pass(page, 65_000, 5000);
  await expect(notice).toBeHidden();
  await expect(scene(page).getByText("Later today")).toBeVisible();
});

test("a call starts during a presentation: joining covers it, leaving brings it back", async ({ page }) => {
  await routeLive(page, { me: "Alster", people: ["Ben Short"] });
  const at = (index: number, more: Parameters<typeof state>[0] = {}) => state({ room: room(callBooking()), features: CALL_FEATURES, present: { ...PRESENT, index }, ...more });
  const server = await routeDisplay(page, at(0, { room: room(callBooking({ join: { kind: "flowplan", available: false, reason: "not_started" } })), at: AT - 1 }));
  server.answer = (path) => (path === "call/join" ? { status: 200, json: joined() } : null);
  await open(page);
  await page.clock.runFor(1000);
  await expect(scene(page).getByText("Where we stand")).toBeVisible();
  await expect(button(page, "Join the meeting")).toBeHidden();
  // Somebody starts the call: offered over the slide, for a while.
  server.state = at(0);
  server.events = [{ event: "state" }];
  await pass(page, 65_000, 1000);
  await expect.poll(async () => { await page.keyboard.press("ArrowUp"); return button(page, "Join the meeting").isVisible(); }).toBe(true);
  await pass(page, 21_000);
  await expect(button(page, "Join the meeting")).toBeHidden();
  // The remote control: a key brings it back, down goes to it, Enter joins.
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowDown");
  await expect(button(page, "Join the meeting")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(button(page, "Leave")).toBeVisible();
  await expect(page.getByText("Where we stand")).toBeHidden();
  expect(server.requests.filter((r) => r.path.startsWith("present/present") && r.method === "POST")).toHaveLength(0);
  // It goes on meanwhile.
  server.state = at(1, { call: { callId: "call", title: "Sprint planning", since: AT } });
  await pass(page, 65_000, 5000);
  await expect(button(page, "Leave")).toBeVisible();
  server.state = at(1);
  await button(page, "Leave").click();
  await expect(scene(page).getByText("12 new customers")).toBeVisible();
});
test("somebody starts presenting during a call: the call stays, the presentation follows", async ({ page }) => {
  await routeLive(page, { me: "Alster", people: ["Ben Short"] });
  const server = await routeDisplay(page, state({ room: room(callBooking()), features: CALL_FEATURES }));
  server.answer = (path) => (path === "call/join" ? { status: 200, json: joined() } : null);
  await open(page);
  await button(page, "Join the meeting").click();
  await expect(button(page, "Leave")).toBeVisible();
  // And a laptop at the same time: below both.
  server.state = state({ room: room(callBooking()), features: CALL_FEATURES, call: { callId: "call", title: "Sprint planning", since: AT }, present: { ...PRESENT }, share: share("Laptop of Ben") });
  await pass(page, 65_000, 5000);
  await expect(button(page, "Leave")).toBeVisible();
  await expect(page.getByText("Where we stand")).toHaveCount(0);
  await button(page, "Leave").click();
  await expect(scene(page).getByText("Where we stand")).toBeVisible();
  server.state = state({ room: room(callBooking()), features: CALL_FEATURES, share: share("Laptop of Ben") });
  await pass(page, 65_000, 5000);
  await expect(scene(page).getByRole("button", { name: "Stop sharing" })).toBeVisible();
});
