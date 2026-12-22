// The display in a browser (#1474, /display) against the answers of
// docs/specs/displays.md: pairing, what is on the screen, the room's
// buttons, rotation, events, and what it does without a connection. The
// server's side has its own tests; here scripts/gallery/display-seed.ts
// answers. No spec depends on today: the page's time is the state's `at`.
import { expect, test, type Page } from "@playwright/test";
import { AT, NOTES, PRESENT, booking, room, routeDisplay, state } from "../../scripts/gallery/display-seed";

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
  expect(html).not.toMatch(/_next|style=|<script>/);
  expect((await request.get("/display/display.js")).status()).toBe(200);
  // Its service worker looks after /display, above its own folder.
  expect((await request.get("/display/sw.js")).headers()["service-worker-allowed"]).toBe("/display");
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
