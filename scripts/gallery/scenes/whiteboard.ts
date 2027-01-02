import type { Page } from "@playwright/test";
import { estimationView } from "../../../lib/whiteboard-estimation";
import { boardItems, button, dialog, documentReady, editor, loaded, waitDialog } from "../helpers";
import type { Scene, SceneContext } from "../types";

// Whiteboard: its panels, tools and dialogs.
// A part of SCENES (scripts/gallery/scenes.ts), written the same way.

type Items = Parameters<typeof boardItems>[2];

// A board draws a lot and these scenes click their way through its tools: on
// a busy machine one alone takes longer than a step (10 s) and a scene (45 s)
// otherwise may. The limits only end what hangs, nothing waits for them.
const MANY_STEPS = 120_000;
const patient = (page: Page) => page.setDefaultTimeout(60_000);
// The pointer still stands where it clicked last and marks what is there now.
const pointerAway = (page: Page) => page.mouse.move(2, 2);
// Out of the field: on phones a focused one keeps the room of the keyboard and
// shows the button that hides it, but the browser here has no keyboard.
const leaveField = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
// No "Related pages" below a page: they would be the same one of the other
// variants, and more of them with every run.
const noRelatedPages = (page: Page) => page.route("**/api/related?*", (route) => route.fulfill({ json: { items: [], semantic: false } }));

const item = (page: Page, id: string) => page.locator(`[data-item="${id}"]`);

// A whiteboard of its own with these elements on it.
async function makeBoard(ctx: SceneContext, title: string, items: Items) {
  const id = await ctx.fixture({ kind: "whiteboard", title });
  await boardItems(ctx, id, items);
  return id;
}
// The same, open and drawn.
async function openBoard(page: Page, ctx: SceneContext, title: string, items: Items) {
  await showBoard(page, ctx, await makeBoard(ctx, title, items), Object.keys(items)[0]);
}
async function showBoard(page: Page, ctx: SceneContext, id: string, first: string) {
  patient(page);
  await ctx.open(`#page=${id}`);
  await boardDrawn(page, first);
}
async function boardDrawn(page: Page, first: string) {
  // The elements come over the board's live connection, later than the board
  // itself. Waited for before loaded(), which gives up after 20 s.
  await item(page, first).waitFor();
  await loaded(page);
}

// An entry of "Insert and more" on the rail, of the sheet "More tools" on
// phones.
async function insertOnBoard(page: Page, ctx: SceneContext, name: string) {
  await button(page, ctx.phone ? "More tools" : "Insert and more").first().click();
  await page.locator(".wb-plus, .wb-sheet").getByRole("button", { name, exact: true }).first().click();
}
// A tool of "Facilitation" at the top right, on phones an entry of its sheet
// (one in use is a ticked entry).
async function facilitate(page: Page, name: string) {
  await button(page, "Facilitation").click();
  const panel = dialog(page, "Facilitation");
  const entry = { name, exact: true };
  await panel.getByRole("button", entry).or(panel.getByRole("menuitem", entry)).or(panel.getByRole("menuitemcheckbox", entry)).click();
}

// The notes of a retrospective on a board, open as if AI were on. The first
// bootstrap comes with the page (rendered on the server); the start page loads
// it again, through this route. Before it the trash, which is loaded sooner
// than a board.
async function retroWithAi(page: Page, ctx: SceneContext) {
  patient(page);
  const id = await makeBoard(ctx, "Autumn retro", retroNotes(ctx));
  await page.route("**/api/bootstrap?*", async (route) => {
    const headers = { ...route.request().headers() };
    delete headers["if-none-match"];
    const response = await route.fetch({ headers });
    if (!response.ok()) return route.fulfill({ response });
    const ai = {
      enabled: true,
      features: { ask: { ok: true }, whiteboard: { ok: true } },
      provider: { kind: "ollama", model: "local-model", host: "localhost", source: "instance", local: true },
      userProviders: false,
      scope: "all",
      excludedPages: [],
      device: null,
    };
    await route.fulfill({ response, json: { ...(await response.json()), ai } });
  });
  const go = (hash: string) => page.evaluate((h) => void (location.hash = h), hash);
  await ctx.open("#trash");
  await go("home");
  // Left before the answer is shown, the app would drop it: "Ask AI" in the
  // navigation (on phones in the closed drawer) says that it is.
  await page.locator(".main-nav").getByText("Ask AI").waitFor({ state: "attached" });
  await go(`page=${id}`);
  await boardDrawn(page, "builds");
}

// Six notes of a retrospective, two or three side by side.
const RETRO: [id: string, text: string, fill: string, tags?: string[]][] = [
  ["builds", "Builds take 20 minutes", "#ffc9c9", ["Runner", "This month"]],
  ["reviews", "Reviews wait for days", "#ffc9c9", ["Team"]],
  ["pairing", "Pairing on the sync worked well", "#b2f2bb", ["Team"]],
  ["breakfast", "Release breakfast again!", "#b2f2bb", ["Fun"]],
  ["flaky", "Flaky tests every Monday", "#ffc9c9", ["Runner", "Next year"]],
  ["docs", "Docs written along the way", "#b2f2bb", ["Docs"]],
];
const retroNotes = (ctx: SceneContext, tagged = false): Items => {
  const columns = ctx.phone ? 2 : 3;
  return Object.fromEntries(
    RETRO.map(([id, text, fill, tags], i) => [
      id,
      { type: "sticky", x: (i % columns) * 200, y: Math.floor(i / columns) * 200, w: 180, h: 180, z: i + 1, text, fill, ...(tagged ? { tags } : {}) },
    ]),
  );
};

// A picture to crop and to mark up: the start page of a small shop, drawn by
// the browser itself before the app opens.
async function shopPicture(page: Page) {
  patient(page);
  await page.setContent(`<style>
    body { margin: 0; }
    main { width: 960px; height: 600px; background: #fbf7f0; color: #2b2320; font-family: system-ui, sans-serif; position: relative; overflow: hidden; }
    nav { display: flex; gap: 32px; align-items: center; padding: 24px 40px; font-size: 17px; }
    nav b { font-size: 22px; margin-right: auto; }
    h1 { font-size: 54px; line-height: 1.1; margin: 56px 40px 16px; width: 440px; }
    p { margin: 0 40px 28px; width: 400px; font-size: 19px; line-height: 1.5; color: #6b5d55; }
    a { display: inline-block; margin-left: 40px; background: #1f6f5c; color: #fff; padding: 15px 28px; border-radius: 8px; font-size: 18px; font-weight: 600; }
    svg { position: absolute; right: 0; bottom: 0; }
  </style><main>
    <nav><b>Harbour Roasters</b><span>Coffee</span><span>Subscription</span><span>Our café</span><span>Basket (2)</span></nav>
    <h1>Fresh from the roaster on Friday</h1>
    <p>Three beans, one bag, at your door before the weekend.</p>
    <a>Order now</a>
    <svg width="460" height="500" viewBox="0 0 460 500">
      <circle cx="290" cy="290" r="220" fill="#f2c48d"/>
      <path d="M140 240h250v120a90 90 0 0 1-90 90h-70a90 90 0 0 1-90-90z" fill="#fff"/>
      <path d="M390 270h10a45 45 0 0 1 0 90h-10" fill="none" stroke="#fff" stroke-width="22"/>
      <ellipse cx="265" cy="240" rx="125" ry="24" fill="#5b3a29"/>
      <path d="M220 190q-26-34 0-66t0-62M280 190q-26-34 0-66t0-62" fill="none" stroke="#c78f5a" stroke-width="12" stroke-linecap="round"/>
    </svg>
  </main>`);
  return page.locator("main").screenshot({ scale: "css" });
}
async function uploadPicture(ctx: SceneContext, pageId: string, buffer: Buffer) {
  // The connection may have been closed while the picture was drawn.
  const response = await ctx.api.post("/api/upload", { maxRetries: 2, headers: { origin: ctx.origin }, multipart: { pageId, file: { name: "start-page.png", mimeType: "image/png", buffer } } });
  if (!response.ok()) throw new Error(`upload: ${response.status()}`);
  return ((await response.json()) as { url: string }).url;
}

// A handbook of six pages, printed by the browser before the app opens.
async function handbookPdf(page: Page) {
  patient(page);
  const chapters = [
    ["Welcome aboard", "Your first week, day by day", "#4c6ef5"],
    ["The team", "Who does what, and where to find them", "#12b886"],
    ["Tools and accounts", "Mail, calendar, the door code", "#f59f00"],
    ["How we work", "Decisions, meetings, quiet hours", "#e64980"],
    ["Time off", "Holidays, sick days, parental leave", "#15aabf"],
    ["Checklist", "Done after 30, 60 and 90 days", "#7950f2"],
  ];
  const lines = (n: number) => Array.from({ length: 9 }, (_, i) => `<i style="width:${100 - ((i * 37 + n * 23) % 45)}%"></i>`).join("");
  await page.setContent(`<style>
    body { margin: 0; font-family: system-ui, sans-serif; color: #22303c; }
    section { box-sizing: border-box; height: 296mm; padding: 26mm 22mm; break-after: page; overflow: hidden; }
    section:last-child { break-after: auto; }
    h1 { font-size: 44pt; margin: 0 0 6mm; line-height: 1.1; }
    h2 { font-size: 20pt; font-weight: 400; margin: 0 0 14mm; color: #5a6b7a; }
    div { height: 62mm; border-radius: 5mm; margin-bottom: 14mm; }
    i { display: block; height: 4mm; margin-bottom: 6mm; background: #d5dde4; border-radius: 2mm; }
  </style>${chapters.map(([title, text, color], n) => `<section><h1>${title}</h1><h2>${text}</h2><div style="background:${color}"></div>${lines(n)}</section>`).join("")}`);
  return page.pdf({ format: "A4", printBackground: true });
}

// The rack of a small office: a patch panel, a switch, a server with all
// about it, storage and a UPS, two cables into the server.
const OFFICE_RACK: Items = {
  rack: { type: "rack", x: 0, y: 0, w: 324, h: 318, z: 1, text: "Office rack", rack: { u: 12, width: 19, location: "Basement, room 0.12", maxPowerW: 2000 } },
  patch: { type: "device", x: 0, y: 0, w: 240, h: 22, z: 2, rackId: "rack", u: 12, text: "Patch panel 1", fill: "#495057", device: { kind: "patch", height: 1, ports: rackPorts(24) } },
  switch: { type: "device", x: 0, y: 0, w: 240, h: 22, z: 3, rackId: "rack", u: 11, text: "sw-office", fill: "#1c7ed6", device: { kind: "switch", height: 1, manufacturer: "MikroTik", model: "CRS326", powerW: 24, ports: rackPorts(24) } },
  server: {
    type: "device",
    x: 0,
    y: 0,
    w: 240,
    h: 44,
    z: 4,
    rackId: "rack",
    u: 7,
    text: "srv-berlin-01",
    fill: "#2b8a3e",
    device: {
      kind: "server",
      height: 2,
      hostname: "srv-berlin-01.example.org",
      ips: ["10.20.0.11/24", "2001:db8:20::11/64"],
      mac: "3c:ec:ef:12:9a:04",
      roles: ["Hypervisor", "Docker host"],
      manufacturer: "Supermicro",
      model: "SYS-520P",
      powerW: 310,
      weightKg: 18,
      notes: "Runs mail, Flowplan and the build runner. Second power supply since September.",
      ports: rackPorts(4),
    },
  },
  storage: { type: "device", x: 0, y: 0, w: 240, h: 44, z: 5, rackId: "rack", u: 4, text: "nas-01", fill: "#5f3dc4", device: { kind: "storage", height: 2, manufacturer: "Synology", model: "RS1221+", powerW: 80, ports: rackPorts(4) } },
  ups: { type: "device", x: 0, y: 0, w: 240, h: 44, z: 6, rackId: "rack", u: 1, text: "UPS", fill: "#343a40", device: { kind: "ups", height: 2, manufacturer: "Eaton", model: "5P 1550i", maxPowerW: 1100, ports: [] } },
  cable1: { type: "connector", x: 0, y: 0, w: 0, h: 0, z: 7, from: { id: "switch", x: 0, y: 0, port: "p1" }, to: { id: "server", x: 0, y: 0, port: "p1" }, cable: { type: "cat6a", length: 1 } },
  cable2: { type: "connector", x: 0, y: 0, w: 0, h: 0, z: 8, from: { id: "switch", x: 0, y: 0, port: "p2" }, to: { id: "server", x: 0, y: 0, port: "p2" }, cable: { type: "cat6a", color: "#e03131", length: 1 } },
};
function rackPorts(count: number) {
  return Array.from({ length: count }, (_, i) => ({ id: `p${i + 1}`, name: `${i + 1}`, type: "rj45", face: "front" }));
}

// A prototype of an ordering app: two screens, linked both ways.
function orderingApp(): Items {
  const screen = (x: number, z: number, id: string, text: string): Items => ({ [id]: { type: "frame", x, y: 0, w: 340, h: 600, z, text, fill: "#fbf7f0" } });
  const label = (x: number, y: number, z: number, text: string, more: Record<string, unknown> = {}) => ({ type: "text", x: x + 24, y, w: 292, h: 32, z, text, align: "left", ...more });
  const card = (x: number, y: number, z: number, text: string, fill: string, more: Record<string, unknown> = {}) => ({ type: "shape", shape: "rounded", x: x + 24, y, w: 292, h: 88, z, text, fill, stroke: "#d9cfc2", strokeWidth: 1, fontSize: 18, ...more });
  const second = 420;
  return {
    ...screen(0, 1, "start", "Start"),
    startTitle: label(0, 40, 3, "Good morning, Mara", { fontSize: 26, bold: true, h: 40 }),
    startText: label(0, 90, 4, "Your next bag comes on Friday.", { fontSize: 17 }),
    startCard: card(0, 140, 5, "Harbour blend, 500 g", "#f2c48d", { h: 220, fontSize: 22 }),
    startButton: card(0, 480, 6, "Choose the next beans", "#1f6f5c", { h: 64, textColor: "#ffffff", stroke: "#1f6f5c", proto: "frame:beans" }),
    ...screen(second, 2, "beans", "Choose the beans"),
    beansTitle: label(second, 40, 7, "Next Friday", { fontSize: 26, bold: true, h: 40 }),
    beansText: label(second, 90, 8, "Roasted on Thursday, at your door a day later.", { fontSize: 17, h: 50 }),
    beans1: card(second, 160, 9, "Harbour blend\nchocolate, hazelnut", "#ffffff"),
    beans2: card(second, 264, 10, "Sidamo\nberries, jasmine", "#ffffff"),
    beans3: card(second, 368, 11, "Decaf\ncaramel, mild", "#ffffff"),
    beansBack: card(second, 500, 12, "Done", "#1f6f5c", { h: 64, textColor: "#ffffff", stroke: "#1f6f5c", proto: "back" }),
  };
}

// A plan with teams as lanes, around the gallery's day; "narrow" for phones,
// where the whole board in view would shrink the wide one to a few pixels.
const roadmap = (narrow = false): Items => ({
  plan: {
    type: "timeline",
    x: 0,
    y: 0,
    w: narrow ? 380 : 900,
    h: narrow ? 340 : 300,
    z: 1,
    text: "Roadmap",
    timeline: {
      scale: "month",
      start: "2026-09-01",
      end: narrow ? "2026-11-30" : "2026-12-31",
      lanes: [
        { id: "app", name: "App" },
        { id: "web", name: "Website" },
        { id: "team", name: "Team" },
      ],
      bars: [
        { id: "b1", lane: "app", title: "Offline mode", start: "2026-09-07", end: "2026-10-16", color: "#4c6ef5" },
        { id: "b2", lane: "app", title: "Beta", start: "2026-10-19", end: "2026-11-20", color: "#15aabf" },
        { id: "b3", lane: "web", title: "New shop", start: "2026-10-01", end: "2026-11-27", color: "#12b886" },
        { id: "b4", lane: "team", title: "Hiring", start: "2026-09-14", end: "2026-10-30", color: "#f59f00" },
        { id: "b5", lane: "team", title: "Onboarding", start: "2026-11-02", end: "2026-12-11", color: "#e64980" },
      ],
    },
  },
});

export const whiteboardToolScenes: Scene[] = [
  {
    // "AI" on the board, as if it were on: nothing is asked.
    id: "whiteboard-ai",
    group: "Whiteboard",
    title: "AI on the whiteboard",
    covers: ["components/whiteboard/ai-panel.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await retroWithAi(page, ctx);
      await insertOnBoard(page, ctx, "AI");
      await waitDialog(page, "AI on the whiteboard");
    },
  },
  {
    // Notes to records of a database, their priority filled in "by the AI":
    // the answer is made here.
    id: "whiteboard-notes-to-records",
    group: "Whiteboard",
    title: "Notes as records in a database",
    covers: ["components/whiteboard/ai-panel.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      // Only the seeded databases, not those other scenes make meanwhile.
      const seeded = [ctx.ids.databaseId, ctx.ids.ticketsId];
      await page.route("**/api/transfer-targets?*", async (route) => {
        const response = await route.fetch();
        const list = (await response.json()) as { id: string }[];
        await route.fulfill({ response, json: seeded.flatMap((db) => list.filter((x) => x.id === db)) });
      });
      await page.route("**/api/ai/whiteboard/split", (route) => {
        const filled = (values: Record<string, string>) => ({ cells: values, view: Object.entries(values).map(([name, value]) => ({ name, value })) });
        return route.fulfill({
          json: {
            records: {
              builds: filled({ Priority: "High", Tags: "Product" }),
              reviews: filled({ Priority: "High" }),
              pairing: filled({ Status: "Done", Priority: "Low" }),
              breakfast: filled({ Priority: "Low", Due: "23 Oct 2026" }),
              flaky: filled({ Priority: "Medium", Tags: "Product" }),
              docs: filled({ Status: "Done", Tags: "Design" }),
            },
          },
        });
      });
      await retroWithAi(page, ctx);
      await insertOnBoard(page, ctx, "AI");
      await dialog(page, "AI on the whiteboard").getByRole("button", { name: /^As records in database/ }).click();
      const records = dialog(page, "As records in database …");
      await records.getByRole("radio", { name: "Projects" }).check();
      await records.getByLabel("Property for the color").waitFor();
      await records.getByRole("checkbox", { name: /Split with AI/ }).check();
      await button(records, "Preview with AI").click();
      await records.getByRole("list", { name: "Preview" }).waitFor();
      if (!ctx.phone) await pointerAway(page);
      await button(records, "Create 6 records").scrollIntoViewIfNeeded();
    },
  },
  {
    // The thread of a pin: a formatted comment, an own answer with its
    // pencil and bin, the composer below.
    id: "whiteboard-comment",
    group: "Whiteboard",
    title: "Comment pin with its thread",
    covers: ["components/whiteboard/board-comment.tsx", "components/whiteboard/board-sheet.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const { user } = (await (await ctx.api.get("/api/bootstrap")).json()) as { user: { id: string; name: string } };
      const at = (hour: number, minute: number) => Date.UTC(2026, 9, 14, hour, minute);
      const words = (text: string, ...marks: string[]) => ({ type: "text", text, ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}) });
      await openBoard(page, ctx, "Autumn retro", {
        ...retroNotes(ctx),
        pin: {
          type: "comment",
          x: 340,
          y: 10,
          w: 32,
          h: 32,
          z: 20,
          commentColor: "blue",
          messages: [
            {
              id: "m1",
              author: "jonas",
              name: "Jonas Weber",
              at: at(12, 10),
              text: "Could we agree on one day? I would try two reviewers per change.",
              content: { type: "doc", content: [{ type: "paragraph", content: [words("Could we agree on "), words("one day", "bold"), words("? I would try two reviewers per change.")] }] },
            },
            { id: "m2", author: user.id, name: user.name, at: at(12, 25), edited: at(12, 27), text: "Yes, let us try it until the next retro." },
          ],
        },
      });
      await item(page, "pin").click();
      const thread = dialog(page, "Comment");
      await thread.getByText("let us try it").waitFor();
      // The composer comes last and takes the caret.
      await thread.locator(".ProseMirror-focused").waitFor();
      if (!ctx.phone) return thread.getByText("let us try it").hover();
      await leaveField(page);
      await thread.evaluate((el) => el.scrollTo(0, 0));
    },
  },
  {
    id: "whiteboard-crop",
    group: "Whiteboard",
    title: "Crop an image",
    covers: ["components/whiteboard/crop-dialog.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const picture = await shopPicture(page);
      const id = await ctx.fixture({ kind: "whiteboard", title: "Shop redesign" });
      const src = await uploadPicture(ctx, id, picture);
      await boardItems(ctx, id, {
        picture: { type: "image", x: 0, y: 0, w: 480, h: 300, z: 1, src, crop: { x: 0.02, y: 0.18, w: 0.5, h: 0.66 } },
        note: { type: "sticky", x: 0, y: 330, w: 180, h: 180, z: 2, text: "Only the claim for the slides", fill: "#fff6b6" },
      });
      await showBoard(page, ctx, id, "picture");
      await item(page, "picture").click();
      await button(page, "Crop").first().click();
      const crop = dialog(page, "Crop image");
      await crop.locator(".wb-crop-box").waitFor();
      await crop.locator("img").evaluate((img: HTMLImageElement) => img.decode());
    },
  },
  {
    // Private mode running in a frame: seven notes of others, hidden. The
    // session is real, the others' number a stand-in.
    id: "whiteboard-private-mode",
    group: "Whiteboard",
    title: "Private mode: collecting ideas hidden",
    covers: ["components/whiteboard/facilitation.tsx", "components/whiteboard/board-sheet.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "whiteboard", title: "Summer party" });
      await boardItems(ctx, id, {
        frame: { type: "frame", x: 0, y: 0, w: ctx.phone ? 380 : 760, h: ctx.phone ? 260 : 420, z: 1, text: "Ideas for the programme" },
      });
      await page.route(`**/api/whiteboards/${id}/facilitation`, async (route) => {
        const response = await route.fetch();
        if (route.request().method() !== "GET") return route.fulfill({ response });
        const state = (await response.json()) as { private: object | null };
        await route.fulfill({ response, json: { ...state, private: state.private && { ...state.private, others: 7, people: 4 } } });
      });
      await showBoard(page, ctx, id, "frame");
      const panel = dialog(page, "Private mode");
      await facilitate(page, "Private mode");
      await panel.getByLabel("Area").selectOption({ label: "Frame: Ideas for the programme" });
      await button(panel, "Start private mode").click();
      await page.locator(".wb-private-banner").getByText("7 hidden contributions from others").waitFor();
      await facilitate(page, "Private mode");
      await panel.getByText(/7 contributions of others are hidden/).waitFor();
      if (!ctx.phone) await pointerAway(page);
    },
  },
  {
    // Planning poker with the cards turned over: the round of four people is
    // a stand-in.
    id: "whiteboard-planning-poker",
    group: "Whiteboard",
    title: "Planning poker: the cards revealed",
    covers: ["components/whiteboard/facilitation.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "whiteboard", title: "Sprint 42" });
      const stories = ["Sign in with a passkey", "Export a board as PDF", "Remember the last filter"];
      await boardItems(
        ctx,
        id,
        Object.fromEntries(stories.map((text, i) => [`story${i + 1}`, { type: "sticky", x: ctx.phone ? 0 : i * 200, y: ctx.phone ? i * 200 : 0, w: 180, h: 180, z: i + 1, text, fill: "#a5d8ff", ...(i ? {} : { estimate: "3" }) }])),
      );
      const deck = { kind: "fibonacci" as const, values: ["1", "2", "3", "5", "8", "13", "21", "?", "☕"] };
      const round = { id: crypto.randomUUID(), deck, items: ["story1", "story2", "story3"], index: 1, round: crypto.randomUUID(), revealed: true, by: "mara", name: "Mara Lindqvist", startedAt: Date.UTC(2026, 9, 15, 7), results: { story1: "3" } };
      const votes = Object.entries({ "Mara Lindqvist": "5", "Jonas Weber": "8", "Aylin Demir": "5", "Tom Becker": "13" }).map(([name, value]) => ({ userId: name, name, value }));
      await page.route(`**/api/whiteboards/${id}/facilitation`, (route) =>
        route.fulfill({ json: { private: null, revealed: null, estimation: estimationView(round, votes, "Mara Lindqvist"), gather: null, now: Date.UTC(2026, 9, 15, 7, 30) } }),
      );
      await showBoard(page, ctx, id, "story1");
      const poker = page.getByRole("region", { name: "Estimate" });
      await poker.getByRole("list", { name: "Distribution" }).waitFor();
    },
  },
  {
    // The style bar's own menus (item-tools.tsx): a note's tags, with those
    // of the other notes to pick from.
    id: "whiteboard-note-tags",
    group: "Whiteboard",
    title: "Tags on a note",
    covers: ["components/whiteboard/item-tools.tsx", "components/whiteboard/board-sheet.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await openBoard(page, ctx, "Autumn retro", retroNotes(ctx, true));
      // In the lower row: neither the bar nor its menu covers the board's title
      // or the note's own tags.
      await item(page, "flaky").click();
      await button(page.locator(".wb-style-bar"), "Tags").click();
      await dialog(page, "Tags").getByRole("button", { name: "+ Docs" }).waitFor();
      if (ctx.phone) await leaveField(page);
    },
  },
  {
    id: "whiteboard-text-formats",
    group: "Whiteboard",
    title: "More about a note: size, font, cover",
    covers: ["components/whiteboard/item-tools.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await openBoard(page, ctx, "Autumn retro", retroNotes(ctx));
      await item(page, "flaky").click();
      await page.locator(".wb-style-bar").getByRole("button", { name: "More", exact: true }).click();
      await waitDialog(page, "More");
    },
  },
  {
    id: "whiteboard-text-symbol",
    group: "Whiteboard",
    title: "Insert an emoji or icon into a text",
    covers: ["components/whiteboard/text-style-tools.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await openBoard(page, ctx, "Autumn retro", retroNotes(ctx));
      await item(page, "breakfast").click();
      await page.locator(".wb-style-bar").getByRole("button", { name: "More", exact: true }).click();
      await button(dialog(page, "More"), "Insert emoji or icon …").click();
      // The library of emojis comes after the dialog.
      await dialog(page, "Insert emoji or icon").getByRole("group", { name: "Emoji picker" }).getByRole("button").first().waitFor();
      if (ctx.phone) await leaveField(page);
      else await pointerAway(page);
    },
  },
  {
    id: "whiteboard-pdf-pages",
    group: "Whiteboard",
    title: "Choose the pages of a PDF",
    covers: ["components/whiteboard/pdf-pages-dialog.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const buffer = await handbookPdf(page);
      await openBoard(page, ctx, "Onboarding", {
        laptop: { type: "sticky", x: 0, y: 0, w: 180, h: 180, z: 1, text: "Laptop ready on day one", fill: "#a5d8ff" },
        coffee: { type: "sticky", x: 200, y: 0, w: 180, h: 180, z: 2, text: "Coffee with the team", fill: "#fff6b6" },
      });
      await insertOnBoard(page, ctx, "Embed");
      await page.getByLabel("PDF for the whiteboard").setInputFiles({ name: "Handbook.pdf", mimeType: "application/pdf", buffer });
      const pick = dialog(page, "Choose pages");
      await pick.getByLabel("Pages", { exact: true }).fill("1-3, 6");
      await pick.getByText("4 of 6 pages selected.").waitFor();
      // Every thumbnail drawn: something on it that is not white.
      await page.waitForFunction(() => {
        const pages = [...document.querySelectorAll<HTMLCanvasElement>(".wb-pdf-pick-page canvas")];
        return pages.length === 6 && pages.every((c) => c.width > 0 && c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 !== 3 && v > 0 && v < 200));
      });
      if (ctx.phone) await leaveField(page);
    },
  },
  {
    // A clickable prototype on its second screen, so that "Back" and
    // "Restart" lead somewhere.
    id: "whiteboard-prototype",
    group: "Whiteboard",
    title: "Playing a prototype",
    covers: ["components/whiteboard/prototype-player.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await openBoard(page, ctx, "Ordering app", orderingApp());
      await button(page, "View and actions").click();
      await dialog(page, "View and actions").getByRole("button", { name: "Play prototype", exact: true }).click();
      const player = dialog(page, "Prototype");
      await button(player, "Go to Choose the beans").click();
      await button(player, "Go to Back").waitFor();
      if (!ctx.phone) await pointerAway(page);
    },
  },
  {
    // The card of a device in a rack: a mouse resting on it, a long press on
    // a phone.
    id: "whiteboard-device-card",
    group: "Whiteboard",
    title: "Device card in a rack",
    covers: ["components/whiteboard/rack-card.tsx", "app/whiteboard-racks.css", "components/whiteboard/board-sheet.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await openBoard(page, ctx, "Server room", OFFICE_RACK);
      const box = (await item(page, "server").boundingBox())!;
      const at = { x: box.x + box.width / 4, y: box.y + box.height / 2 };
      const card = dialog(page, "Device card: srv-berlin-01");
      if (ctx.phone) {
        const touch = await page.context().newCDPSession(page);
        await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
        await card.waitFor();
        await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else {
        await page.mouse.move(at.x, at.y, { steps: 4 });
        await card.waitFor();
      }
    },
  },
  {
    id: "whiteboard-timeline",
    group: "Whiteboard",
    title: "Timeline on a whiteboard",
    covers: ["components/whiteboard/timeline-item.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await openBoard(page, ctx, "Autumn plan", roadmap(ctx.phone));
      await item(page, "plan").click();
      await button(page, "Edit timeline").waitFor();
    },
  },
  {
    id: "whiteboard-timeline-edit",
    group: "Whiteboard",
    title: "Edit a timeline: lanes and bars",
    covers: ["components/whiteboard/timeline-item.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await openBoard(page, ctx, "Autumn plan", roadmap());
      await item(page, "plan").click();
      await button(page, "Edit timeline").click();
      await dialog(page, "Edit timeline").getByRole("list", { name: "Bars" }).waitFor();
    },
  },
  {
    // The frame every timeline of a database has: phases that fold, links
    // between the bars, a milestone, an arrow to a bar out of sight.
    id: "database-timeline-plan",
    group: "Databases",
    title: "Timeline with phases, links and a milestone",
    covers: ["components/timeline-frame.tsx", "components/timeline-hover.tsx", "app/timeline.css"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "database", title: "Shop relaunch" });
      const { database } = (await (await ctx.api.get(`/api/pages/${id}`)).json()) as { database: { version: number } };
      await ctx.command({
        action: "database.update",
        pageId: id,
        version: database.version,
        fields: [
          { id: "title", name: "Name", type: "text" },
          { id: "start", name: "Start", type: "date" },
          { id: "end", name: "End", type: "date" },
          { id: "after", name: "After", type: "relation", relationPage: id },
          { id: "phase", name: "Phase", type: "relation", relationPage: id },
          { id: "team", name: "Team", type: "select", options: ["Design", "Web", "Shop"], optionColors: { Design: "purple", Web: "blue", Shop: "green" } },
        ],
        views: [
          {
            id: "plan",
            name: "Plan",
            type: "timeline",
            filters: [],
            sorts: [],
            dateField: "start",
            endDateField: "end",
            timeline: { scale: "month", showWeekends: true, dependencyField: "after", hierarchyField: "phase", colorField: "team", arrowOverlap: "transparent", arrowRouting: "orthogonal" },
          },
        ],
      });
      const row = async (title: string, start: string, end: string, more: Record<string, unknown> = {}) =>
        ((await ctx.command({ action: "row.create", pageId: id, cells: { title, start, end, ...more } })) as { id: string }).id;
      const design = await row("Design", "2026-10-01", "2026-10-09", { team: "Design" });
      const build = await row("Build", "2026-10-12", "2026-10-22", { team: "Web" });
      const opening = await row("Opening", "2026-10-23", "2026-10-27", { team: "Shop" });
      const sketch = await row("Sketches", "2026-10-01", "2026-10-05", { team: "Design", phase: [design] });
      const drafts = await row("Drafts", "2026-10-06", "2026-10-09", { team: "Design", phase: [design], after: [sketch] });
      const pages = await row("Product pages", "2026-10-12", "2026-10-16", { team: "Web", phase: [build], after: [drafts] });
      const checkout = await row("Checkout", "2026-10-19", "2026-10-22", { team: "Web", phase: [build], after: [pages] });
      await row("Shop goes live", "2026-10-26", "2026-10-26", { team: "Shop", phase: [opening], after: [checkout] });
      await row("Winter sale", "2027-01-11", "2027-01-23", { team: "Shop" });
      patient(page);
      await noRelatedPages(page);
      await ctx.open(`#page=${id}`);
      await page.locator(".timeline-dependencies > path").first().waitFor({ state: "attached" });
      await loaded(page);
      // All of it in view: below the title on a desktop, alone on a phone.
      await page.locator(ctx.phone ? ".timeline-view" : ".page-title").first().evaluate((top) => top.scrollIntoView());
    },
  },
  {
    // "Mark up image" with markings made before: an ellipse, an arrow, a
    // marker line and a text, the arrow selected.
    id: "image-mark-up",
    group: "Documents & editor",
    title: "Mark up an image",
    covers: ["components/image-annotator.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const picture = await shopPicture(page);
      const src = await uploadPicture(ctx, ctx.ids.documentId, picture);
      const markings = JSON.stringify([
        { type: "marker", color: "#fab005", width: 3, points: [[44, 284], [120, 285], [206, 283]] },
        { type: "ellipse", color: "#e03131", width: 2, from: [20, 396], to: [208, 474] },
        { type: "arrow", color: "#e03131", width: 2, from: [425, 540], to: [275, 462] },
        { type: "text", color: "#e03131", width: 2, at: [505, 522], text: "Bigger!" },
      ]).replaceAll('"', "&quot;");
      const id = await ctx.fixture({ title: "Feedback on the start page", html: `<p>My notes on the draft:</p><img src="${src}" alt="Start page of the shop" data-original="${src}" data-annotations="${markings}"><p>Shall we talk on Friday?</p>` });
      await noRelatedPages(page);
      await ctx.open(`#page=${id}`);
      const image = editor(page).locator("img").first();
      await image.waitFor();
      await documentReady(page);
      await image.click();
      await button(page, "Mark up image").first().click();
      const marked = dialog(page, "Mark up image");
      await marked.getByRole("button", { name: /marking 3 of 4/ }).focus();
      await button(marked, "Delete marking").waitFor();
    },
  },
];
