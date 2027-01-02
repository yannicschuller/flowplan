import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import type { NotebookRecording } from "../../../lib/ink/audio-sync";
import { itemBounds, transformItems, unionBox } from "../../../lib/ink/geometry";
import type { InkItem, InkText } from "../../../lib/ink/model";
import { shapePoints, type InkShape } from "../../../lib/ink/shapes";
import type { StickerEntry, TemplateEntry } from "../../../lib/notebook-library";
import type { NotebookTape } from "../../../lib/notebook-organize-model";
import type { PaperOverride } from "../../../lib/notebook-paper";
import { FIXED_TIME } from "../../../tests/visual/shared";
import { button, dialog, documentReady, loaded, menuEntry, secondLevel, waitDialog } from "../helpers";
import type { Scene, SceneContext } from "../types";

// Notebooks, ink, presenting a page and meetings on a page.
// A part of SCENES (scripts/gallery/scenes.ts), written the same way.

// ---- What is written on the sheets ----

const BLUE = "#1c5fd6";
const GREEN = "#2f9e44";
const RED = "#e03131";
const BLACK = "#1f1f1f";
const YELLOW = "#ffd43b";
let items = 0;
const inkId = () => `g${++items}`;
const write = (x: number, y: number, text: string, look: Partial<InkText> = {}): InkItem => ({ id: inkId(), type: "text", color: BLACK, size: 21, font: "caveat", x, y, text, ...look });
// On line `n` of the lined paper (lib/notebook-paper.ts paperLayout), right of the margin.
const onLine = (n: number, text: string, look: Partial<InkText> = {}): InkItem => write(look.x ?? 100, 72 + n * 20.25 - (look.size ?? 21) * 0.8 - 3, text, look);
const drawn = (points: [number, number][], color = BLACK, width = 1.6): InkItem => ({ id: inkId(), type: "pen", color, width, points: points.flatMap(([x, y], i) => [x, y, 0.45 + 0.12 * Math.sin(i / 3)]) });
// Around in a circle by hand: not quite round, a little past its start.
const ring = (x: number, y: number, rx: number, ry: number, color = BLACK, width = 1.6) =>
  drawn(
    Array.from({ length: 49 }, (_, i) => {
      const at = (i / 46) * Math.PI * 2 - 1.9;
      const wobble = 1 + 0.02 * Math.sin(at * 3) + i * 0.0006;
      return [x + rx * wobble * Math.cos(at), y + ry * wobble * Math.sin(at)] as [number, number];
    }),
    color,
    width,
  );
const arrow = (x1: number, y1: number, x2: number, y2: number, color = BLACK, width = 1.6): InkItem => {
  const shape: InkShape = { kind: "line", pts: [x1, y1, x2, y2], arrow: "end" };
  return { id: inkId(), type: "pen", color, width, points: shapePoints(shape, width), shape };
};
const marker = (x1: number, x2: number, y: number, color = YELLOW): InkItem => ({ id: inkId(), type: "highlighter", color, width: 14, points: [x1, y, 0.5, (x1 + x2) / 2, y + 1, 0.5, x2, y - 1, 0.5] });
const sticker = (id: string, x: number, y: number, side: number): InkItem => ({ id: inkId(), type: "image", sticker: id, x, y, w: side, h: side });
const heading = (text: string) => onLine(0, text, { size: 32, bold: true, color: BLUE });

// `picture`: one of the sample pictures (tests/helpers/png.ts), at this place.
type Sheet = { title: string; bookmark?: boolean; paper?: PaperOverride; ink: () => InkItem[]; picture?: { x: number; y: number; w: number; h: number }; tapes?: NotebookTape[] };

// The four stages of a cell dividing, their names on a line below.
const STAGES = ["Prophase", "Metaphase", "Anaphase", "Telophase"];
const stageAt = (i: number) => ({ x: 185 + (i % 2) * 230, y: 215 + Math.floor(i / 2) * 240 });
const chromosome = (x: number, y: number, turn = 0): InkItem[] => {
  const point = (dx: number, dy: number): [number, number] => [x + dx * Math.cos(turn) - dy * Math.sin(turn), y + dx * Math.sin(turn) + dy * Math.cos(turn)];
  return [drawn([point(-6, -14), point(-1, -4), point(1, 5), point(6, 14)], RED, 3), drawn([point(6, -14), point(2, -4), point(-1, 5), point(-7, 14)], BLUE, 3)];
};

const BIOLOGY: Sheet[] = [
  {
    title: "Photosynthesis",
    bookmark: true,
    ink: () => [
      heading("Photosynthesis"),
      marker(277, 381, 128),
      onLine(3, "Plants store the energy of light as sugar."),
      onLine(4, "It happens in the chloroplasts of the leaves."),
      onLine(6, "carbon dioxide + water + light", { color: GREEN }),
      onLine(7, "= sugar + oxygen", { color: GREEN }),
      ring(300, 370, 150, 88, GREEN, 2.4),
      ring(300, 370, 138, 77, GREEN),
      ...[225, 300, 375].flatMap((x) => [0, 1, 2, 3].map((n) => ring(x, 348 + n * 13, 24, 6, GREEN))),
      arrow(395, 250, 330, 330, RED),
      write(400, 232, "light", { color: RED }),
      arrow(160, 505, 215, 402),
      write(100, 505, "thylakoids: light reactions"),
      arrow(420, 505, 398, 418),
      write(360, 505, "stroma: Calvin cycle"),
      onLine(26, "Two steps:", { bold: true }),
      onLine(27, "1. The light reactions make ATP and NADPH."),
      onLine(28, "2. The Calvin cycle uses both to build sugar."),
      sticker("idea", 480, 74, 54),
    ],
  },
  {
    title: "Light reactions",
    ink: () => [
      heading("Light reactions"),
      onLine(3, "Where: in the membrane of the thylakoids"),
      onLine(5, "1. Light excites the electrons in chlorophyll."),
      onLine(6, "2. Water is split: oxygen leaves the leaf."),
      onLine(7, "3. The electrons travel down the chain."),
      onLine(8, "4. ATP synthase makes ATP."),
      marker(118, 262, 230),
      ...["water", "electrons", "ATP"].flatMap((text, i) => [ring(160 + i * 135, 350, 48, 30, BLUE), write(160 + i * 135 - text.length * 4, 337, text)]),
      arrow(212, 350, 243, 350),
      arrow(347, 350, 378, 350),
      onLine(20, "Remember: no light, no ATP!", { color: RED, bold: true }),
    ],
  },
  {
    title: "Calvin cycle",
    bookmark: true,
    ink: () => [
      heading("Calvin cycle"),
      onLine(3, "Where: in the stroma. It needs no light itself."),
      ring(300, 340, 110, 110, BLUE, 2.4),
      arrow(404, 372, 398, 392, BLUE, 2.4),
      arrow(206, 398, 196, 376, BLUE, 2.4),
      write(238, 195, "1. fixing carbon"),
      write(418, 380, "2. reduction"),
      write(104, 420, "3. regeneration"),
      write(262, 322, "Rubisco", { size: 26, color: GREEN, bold: true }),
      onLine(22, "3 turns make one G3P, 6 turns one glucose."),
      sticker("star", 480, 74, 50),
    ],
  },
  {
    title: "Cell respiration",
    ink: () => [
      heading("Cell respiration"),
      onLine(3, "The way back: sugar + oxygen give energy."),
      onLine(5, "Glycolysis", { bold: true }),
      onLine(5, "cytoplasm, 2 ATP", { x: 270 }),
      onLine(7, "Citric acid cycle", { bold: true }),
      onLine(7, "mitochondria, 2 ATP", { x: 270 }),
      onLine(9, "Electron chain", { bold: true }),
      onLine(9, "inner membrane, about 28 ATP", { x: 270 }),
      onLine(12, "Muscles without oxygen: lactic acid instead.", { color: RED }),
    ],
  },
  {
    title: "Mitosis",
    paper: { template: "grid" },
    ink: () => [
      write(60, 48, "Mitosis: how a cell divides", { size: 32, bold: true, color: BLUE }),
      ...STAGES.flatMap((name, i) => {
        const { x, y } = stageAt(i);
        const inside = [
          [...chromosome(x - 22, y - 14, 0.4), ...chromosome(x + 24, y + 6, -0.6), ...chromosome(x - 6, y + 30, 1.2)],
          [...chromosome(x, y - 34), ...chromosome(x, y), ...chromosome(x, y + 34)],
          [...chromosome(x - 38, y - 18, 0.3), ...chromosome(x - 38, y + 18, -0.3), ...chromosome(x + 38, y - 18, -0.3), ...chromosome(x + 38, y + 18, 0.3)],
          [...chromosome(x - 44, y, 1.5), ...chromosome(x + 44, y, 1.5), drawn([[x, y - 60], [x - 4, y - 20], [x + 3, y + 20], [x, y + 60]], GREEN)],
        ][i];
        return [ring(x, y, 82, 70, GREEN, 2.4), ...inside, write(x - 62, y + 82, `${i + 1}. ${name}`, { size: 24 })];
      }),
      write(60, 590, "Before it starts, the cell copies its DNA (interphase)."),
      write(60, 616, "Afterwards: two cells with the same 46 chromosomes."),
    ],
    tapes: STAGES.map((_, i) => ({ id: `stage-${i + 1}`, x: stageAt(i).x - 42, y: stageAt(i).y + 84, w: 106, h: 26, ...(i % 2 ? { color: "yellow" as const } : {}) })),
  },
  {
    title: "Questions for the exam",
    ink: () => [
      heading("Questions for the exam"),
      ...["Why are leaves green?", "Where does the oxygen come from?", "What does Rubisco do?", "Which stage of mitosis is the shortest?"].flatMap((text, i) => [
        onLine(3 + i * 2, text, { x: 128 }),
        drawn([[102, 52 + (3 + i * 2) * 20.25 + 4], [118, 52 + (3 + i * 2) * 20.25 + 4], [118, 52 + (3 + i * 2) * 20.25 + 19], [102, 52 + (3 + i * 2) * 20.25 + 19], [102, 52 + (3 + i * 2) * 20.25 + 4]]),
      ]),
      drawn([[104, 125], [109, 131], [121, 112]], GREEN, 2.6),
      drawn([[104, 165], [109, 171], [121, 152]], GREEN, 2.6),
      onLine(13, "Exam: 23 October, room 204", { color: RED, bold: true }),
    ],
  },
];

// What one goes around with the lasso: strokes, a shape and a word. It lies
// low enough on the sheet to leave room for the bar.
const LEAF: Sheet = {
  title: "Chloroplast",
  ink: () => [
    ring(290, 330, 150, 88, GREEN, 2.4),
    ring(290, 330, 138, 77, GREEN),
    ...[215, 290, 365].flatMap((x) => [0, 1, 2, 3].map((n) => ring(x, 308 + n * 13, 24, 6, GREEN))),
    arrow(395, 215, 325, 292, RED),
    write(400, 197, "light", { color: RED }),
  ],
};
const MICROSCOPE: Sheet = {
  title: "Under the microscope",
  ink: () => [heading("Under the microscope"), onLine(20, "Onion skin, enlarged 400 times."), onLine(21, "The large round one is the nucleus.")],
  picture: { x: 140, y: 170, w: 300, h: 187.5 },
};

// A notebook of its own with these sheets, written on through the same
// addresses as the app saves with. The ids of the notebook and its sheets.
async function writtenNotebook(ctx: SceneContext, title: string, sheets: Sheet[]) {
  const id = await ctx.fixture({ kind: "notebook", title });
  if (sheets.length > 1) await ctx.command({ action: "notebook.sheet.add", pageId: id, count: sheets.length - 1 });
  const { notebook } = await (await ctx.api.get(`/api/pages/${id}`)).json();
  const ids = (notebook.sheets as { id: string }[]).map((s) => s.id);
  for (const [i, sheet] of sheets.entries()) {
    const sheetId = ids[i];
    const ink = sheet.ink();
    if (sheet.picture) {
      const { diagramPng } = await import("../../../tests/helpers/png");
      const uploaded = await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { pageId: id, file: { name: "onion-skin.png", mimeType: "image/png", buffer: diagramPng() } } });
      if (!uploaded.ok()) throw new Error(`upload: ${uploaded.status()}`);
      ink.push({ id: inkId(), type: "image", file: ((await uploaded.json()) as { id: string }).id, ...sheet.picture });
    }
    const saved = await ctx.api.post(`/api/pages/${id}/ink?surface=${sheetId}`, {
      headers: { origin: ctx.origin },
      data: { base: 0, doc: { format: "flowplan-ink", version: 1, unit: "pt", pages: { [sheetId]: ink } } },
    });
    if (!saved.ok()) throw new Error(`ink: ${saved.status()} ${(await saved.text()).slice(0, 200)}`);
    await ctx.command({ action: "notebook.sheet.meta", pageId: id, sheetIds: [sheetId], title: sheet.title, ...(sheet.bookmark ? { bookmark: true } : {}) });
    if (sheet.paper) await ctx.command({ action: "notebook.sheet.paper", pageId: id, sheetIds: [sheetId], paper: sheet.paper });
    if (sheet.tapes) await ctx.command({ action: "notebook.sheet.tapes", pageId: id, sheetId, tapes: sheet.tapes });
  }
  return { id, sheets: ids };
}
async function openNotebook(page: Page, ctx: SceneContext, id: string) {
  await ctx.open(`#page=${id}`);
  await page.locator(".notebook-sheet").first().waitFor({ timeout: 20_000 });
  await loaded(page);
}
// The six sheets of "Biology", open.
async function biology(page: Page, ctx: SceneContext) {
  const made = await writtenNotebook(ctx, "Biology", BIOLOGY);
  await openNotebook(page, ctx, made.id);
  await page.locator(".notebook-sheet").nth(BIOLOGY.length - 1).waitFor({ state: "attached" });
  return made;
}
const controls = (page: Page) => page.getByRole("toolbar", { name: "Notebook", exact: true });
// The strip with every sheet: beside the sheets on wide screens, opened over them on phones.
async function sheetStrip(page: Page) {
  const strip = page.getByRole("navigation", { name: "Sheet overview" });
  if (page.viewportSize()!.width < 1100 && !(await strip.isVisible())) await button(controls(page), "Sheet overview").click();
  await strip.waitFor();
  return strip;
}
// A sheet's ⋮ menu in the strip, and an entry of it.
async function sheetAction(page: Page, sheet: number, name?: string) {
  await button(await sheetStrip(page), `Actions for sheet ${sheet}`).click();
  if (name) await menuEntry(page, name);
}
async function moreAction(page: Page, name: string) {
  await button(controls(page), "More actions").click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}
async function insertSticker(page: Page) {
  await button(controls(page), "Insert picture or sticker").click();
  await page.getByRole("menuitem", { name: "Stickers …" }).click();
  const panel = dialog(page, "Stickers");
  await panel.waitFor();
  return panel;
}

// The person's stickers and the workspace's paper templates belong to every
// notebook, so also to the pictures of other scenes: they are given, nothing
// is saved.
const given = (page: Page, action: string, answer: unknown) =>
  page.route("**/api/command", (route) => (route.request().postData()?.includes(`"${action}"`) ? route.fulfill({ json: answer }) : route.fallback()));
async function ownStickers(page: Page) {
  const collection: [string, InkItem[]][] = [
    ["Next step", [ring(18, 22, 16, 16, BLUE, 2.4), arrow(40, 22, 104, 22, BLUE, 2.6)]],
    ["Ask in class", [sticker("question", 0, 0, 40), write(46, 8, "ask in class", { size: 24 })]],
    ["Exam!", [write(6, 4, "Exam!", { size: 34, bold: true, color: RED }), drawn([[4, 44], [40, 41], [88, 45]], RED, 2.6)]],
    ["Cell", [ring(60, 50, 56, 44, GREEN, 2.6), ring(70, 46, 18, 15, BLUE, 2.2), ...chromosome(70, 46).map((i) => ({ ...i, width: 1.6 }) as InkItem)]],
  ];
  // Moved to the top left, as the server saves them (stickerInk).
  const stickers: StickerEntry[] = collection.map(([name, ink]) => {
    const box = unionBox(ink.map(itemBounds))!;
    return { id: randomUUID(), name, kind: "ink", url: null, width: box.w, height: box.h, items: transformItems(ink, new Set(ink.map((i) => i.id)), { dx: -box.x, dy: -box.y }) };
  });
  await given(page, "notebook.stickers", { stickers });
}
// A page of a planner as a PDF: a week, or two weeks of habits.
async function plannerPdf(kind: "week" | "habits") {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const [bold, plain] = [await pdf.embedFont(StandardFonts.HelveticaBold), await pdf.embedFont(StandardFonts.Helvetica)];
  const line = rgb(0.72, 0.76, 0.82);
  const ink = rgb(0.2, 0.28, 0.42);
  const page = pdf.addPage([595, 842]);
  page.drawText(kind === "week" ? "My week" : "Habits", { x: 48, y: 770, size: 26, font: bold, color: ink });
  page.drawRectangle({ x: 48, y: 754, width: 499, height: 3, color: ink });
  if (kind === "week")
    ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "Notes"].forEach((day, i) => {
      const [x, y] = [48 + (i % 2) * 254, 584 - Math.floor(i / 2) * 178];
      page.drawRectangle({ x, y, width: 245, height: 156, borderColor: line, borderWidth: 1.2 });
      page.drawText(day, { x: x + 10, y: y + 134, size: 13, font: bold, color: ink });
      for (let n = 0; n < 5; n++) page.drawLine({ start: { x: x + 10, y: y + 104 - n * 21 }, end: { x: x + 235, y: y + 104 - n * 21 }, thickness: 0.7, color: line });
    });
  else
    ["Read 20 pages", "Go for a walk", "Water the plants", "Practise the piano", "Early to bed"].forEach((habit, i) => {
      page.drawText(habit, { x: 48, y: 700 - i * 44, size: 13, font: plain, color: ink });
      for (let n = 0; n < 14; n++) page.drawRectangle({ x: 200 + n * 25, y: 694 - i * 44, width: 18, height: 18, borderColor: line, borderWidth: 1 });
    });
  return Buffer.from(await pdf.save());
}
// Six frames for the pictures of a story, as a picture.
async function storyboardPng() {
  const { diagramPng } = await import("../../../tests/helpers/png");
  return diagramPng(
    600,
    848,
    Array.from({ length: 6 }, (_, i) => ({ shape: "rect" as const, x: 0.08 + (i % 2) * 0.44, y: 0.06 + Math.floor(i / 2) * 0.31, w: 0.4, h: 0.22, color: [214, 224, 238] as [number, number, number] })),
  );
}
async function paperTemplates(page: Page) {
  const all: { name: string; kind: TemplateEntry["kind"]; contentType: string; body: Buffer; width: number; height: number }[] = [
    { name: "Habits", kind: "pdf", contentType: "application/pdf", body: await plannerPdf("habits"), width: 595, height: 842 },
    { name: "Storyboard", kind: "image", contentType: "image/png", body: await storyboardPng(), width: 600, height: 848 },
    { name: "Weekly planner", kind: "pdf", contentType: "application/pdf", body: await plannerPdf("week"), width: 595, height: 842 },
  ];
  const templates: TemplateEntry[] = [];
  for (const { name, kind, contentType, body, width, height } of all) {
    const id = randomUUID();
    const url = `/api/notebook-library/${id}`;
    await page.route(`**${url}`, (route) => route.fulfill({ contentType, body }));
    templates.push({ id, name, kind, width, height, fit: "stretch", url, author: "Mara Lindqvist", canEdit: true });
  }
  await given(page, "notebook.templates", { templates });
}
// The notebook with two recordings of the lessons, stand-ins (silence); the
// first sheet was written while the first one ran.
async function lessonRecordings(page: Page, ctx: SceneContext) {
  const lesson = randomUUID();
  const [first, ...others] = BIOLOGY;
  const spoken: Sheet = { ...first, ink: () => first.ink().map((item, i) => ({ ...item, rec: { id: lesson, t: i * 20_000 } })) };
  const { id } = await writtenNotebook(ctx, "Biology", [spoken, ...others]);
  const recording = (recId: string, name: string, minutes: number, createdAt: number): NotebookRecording => ({ id: recId, fileId: recId, name, mime: "audio/webm", size: 2_400_000, durationMs: minutes * 60_000 + 23_000, createdAt, createdBy: null, createdByName: "Mara Lindqvist" });
  const recordings = [recording(lesson, "Lesson on photosynthesis", 13, Date.UTC(2026, 9, 7, 7, 5)), recording(randomUUID(), "Questions before the exam", 6, Date.UTC(2026, 9, 14, 7, 10))];
  await page.route(`**/api/pages/${id}/recordings`, (route) => route.fulfill({ json: { recordings, canEdit: true, room: null, maxMs: 10_800_000, maxBytes: 200_000_000, chunkBytes: 4_194_304 } }));
  await servesSilence(page, `**/api/files/${lesson}`, 14 * 60);
  await openNotebook(page, ctx, id);
}
// A recording of this length without a sound, 8 bits at 3 kHz.
async function servesSilence(page: Page, url: string, seconds: number) {
  const samples = seconds * 3000;
  const wav = Buffer.alloc(44 + samples, 128);
  wav.write("RIFF", 0, "latin1");
  wav.writeUInt32LE(36 + samples, 4);
  wav.write("WAVEfmt ", 8, "latin1");
  [[16, 4], [1, 2], [1, 2], [3000, 4], [3000, 4], [1, 2], [8, 2]].reduce((at, [value, bytes]) => wav.writeUIntLE(value, at, bytes), 16);
  wav.write("data", 36, "latin1");
  wav.writeUInt32LE(samples, 40);
  await page.route(url, (route) => {
    const from = Number(/bytes=(\d+)-/.exec(route.request().headers().range ?? "")?.[1] ?? 0);
    return route.fulfill({ status: 206, contentType: "audio/wav", headers: { "accept-ranges": "bytes", "content-range": `bytes ${from}-${wav.length - 1}/${wav.length}` }, body: wav.subarray(from) });
  });
}
// Until every PDF page in this part of the page is drawn (a canvas starts at 300 × 150).
const pdfDrawn = (page: Page, within: string) =>
  page.waitForFunction(
    (selector) => {
      const all = [...document.querySelectorAll<HTMLCanvasElement>(`${selector} canvas.notebook-pdf`)];
      return all.length > 0 && all.every((c) => c.width !== 300);
    },
    within,
    { timeout: 20_000 },
  );

// ---- Documents ----

// A document of its own, open. Without the related pages below it: the same
// page of other variants would be among them.
async function openDocument(page: Page, ctx: SceneContext, title: string, html: string) {
  await page.route("**/api/related?*", (route) => route.fulfill({ json: { items: [], semantic: false } }));
  await ctx.open(`#page=${await ctx.fixture({ title, html })}`);
  await documentReady(page);
}

const MEETING_DAY = "2026-10-14";
const MEETING_TALK: [string, number, string, string][] = [
  ["s1", 4, "Mara", "Let's start with the launch. Are we still on for the twenty-second?"],
  ["s2", 19, "Jonas", "Yes. The shop is ready, only the photos of the new lamps are missing."],
  ["s3", 41, "Mara", "Then I will call the photographer today and ask for Friday."],
  ["s4", 63, "Ines", "The newsletter is written. I need the prices by Monday."],
  ["s5", 88, "Jonas", "You get them on Monday morning."],
];
// A page with a meeting, recorded or not. What the meeting's server parts know (the
// recording, the workspace's settings, the day's events) are stand-ins: no
// transcription service is asked.
async function meetingPage(page: Page, ctx: SceneContext, recorded: boolean) {
  const meetingId = randomUUID();
  const { user } = (await (await ctx.api.get("/api/bootstrap")).json()) as { user: { id: string; name: string } };
  const status = recorded
    ? {
        status: "done",
        durationMs: 1_934_000,
        sessions: [{ n: 1, offsetMs: 0, durationMs: 1_934_000, state: "done", by: user.id, byName: user.name }],
        audio: [{ session: 1, track: "mixed", url: `/api/meetings/${meetingId}/audio/1` }],
        summarizedAt: Date.UTC(2026, 9, 14, 9),
      }
    : { status: "new", durationMs: 0, sessions: [], audio: [], summarizedAt: null };
  await page.route(`**/api/meetings/${meetingId}`, (route) => route.fulfill({ json: { id: meetingId, error: null, audioUntil: null, consentRequired: false, transcription: true, ...status } }));
  if (recorded) await servesSilence(page, `**/api/meetings/${meetingId}/audio/1`, 1934);
  await page.route("**/api/meetings/settings?*", (route) =>
    route.fulfill({ json: { consentRequired: false, consentText: "", defaultConsentText: "This meeting is recorded and transcribed.", transcription: true } }),
  );
  await page.route("**/api/meetings/events?*", (route) =>
    route.fulfill({
      json: {
        events: [
          { title: "Launch planning", start: `${MEETING_DAY}T09:00:00+02:00`, end: `${MEETING_DAY}T09:45:00+02:00`, timed: true, source: "Team calendar", uid: "launch", calendar: true },
          { title: "Lunch with the agency", start: `${MEETING_DAY}T12:30:00+02:00`, end: `${MEETING_DAY}T13:30:00+02:00`, timed: true, source: "Team calendar", uid: "agency", calendar: true },
          { title: "Interview: shop assistant", start: `${MEETING_DAY}T15:00:00+02:00`, end: `${MEETING_DAY}T16:00:00+02:00`, timed: true, source: "Mara", uid: "interview", calendar: true },
          { title: "Mum's birthday", start: MEETING_DAY, timed: false, source: "Mara", uid: "birthday", calendar: true },
          { title: "Order the new price tags", start: MEETING_DAY, timed: false, source: "Tasks", pageId: "tasks", rowId: "tags", calendar: false },
        ],
      },
    }),
  );
  const cite = (sid: string, n: number) => `<sup data-meeting-cite="${sid}" data-n="${n}" data-cite-start="${MEETING_TALK.find(([id]) => id === sid)![1]}">${n}</sup>`;
  const summary = recorded
    ? `<h3>Tasks</h3><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Mara: book the photographer for Friday ${cite("s3", 1)}</p></li><li data-type="taskItem" data-checked="false"><p>Jonas: send Ines the prices by Monday morning ${cite("s5", 2)}</p></li></ul><h3>Launch</h3><ul><li><p>The date stays: 22 October ${cite("s2", 3)}</p></li><li><p>The shop is ready, the photos of the new lamps are missing ${cite("s2", 4)}</p></li><li><p>The newsletter is written and waits for the prices ${cite("s4", 5)}</p></li></ul>`
    : "<p></p>";
  const transcript = recorded
    ? MEETING_TALK.map(([sid, start, speaker, text]) => `<p data-segment="${sid}" data-start="${start}" data-end="${start + 12}" data-speaker="${speaker}" data-track="mixed" data-session="1">${text}</p>`).join("")
    : "";
  const people = JSON.stringify([{ id: user.id, name: user.name }, { name: "Jonas Weber" }, { name: "Ines Duarte" }]).replace(/"/g, "&quot;");
  const html =
    `<p>What we decide on the way to 22 October.</p>` +
    `<div data-meeting="${meetingId}" data-meeting-title="Launch planning" data-meeting-date="${MEETING_DAY}" data-meeting-attendees="${people}" data-meeting-instructions="auto" class="meeting-block"><p class="meeting-title">Launch planning</p><div class="meeting-parts">` +
    `<div data-meeting-part="summary">${summary}</div><div data-meeting-part="agenda"><p>${recorded ? "Date, photos, newsletter" : ""}</p></div><div data-meeting-part="transcript">${transcript}</div></div></div><p>Next meeting: 21 October.</p>`;
  await openDocument(page, ctx, "Autumn launch", html);
  const block = page.locator(".meeting-block").first();
  await block.locator(".meeting-head").waitFor();
  return block;
}

export const notebookScenes: Scene[] = [
  // The sheets of a notebook, written on, with the menu of one of them.
  {
    id: "notebook-sheet-menu",
    group: "Documents & editor",
    title: "Notebook – the menu of a sheet",
    covers: ["components/notebook/notebook-view.tsx", "components/notebook/sheet-menu.tsx", "components/notebook/sheet-thumb.tsx", "components/ink/ink-toolbar.tsx"],
    steps: async (page, ctx) => {
      await biology(page, ctx);
      await sheetAction(page, 2);
      await page.getByRole("menuitem", { name: "Duplicate" }).waitFor();
    },
  },
  // The rarer entries (#2099).
  {
    id: "notebook-sheet-menu-more",
    group: "Documents & editor",
    title: "Notebook – the menu of a sheet, More",
    covers: ["components/notebook/sheet-menu.tsx"],
    steps: async (page, ctx) => {
      await biology(page, ctx);
      await sheetAction(page, 2);
      await secondLevel(page);
      await page.getByRole("menuitem", { name: "Mark sheet as a chapter …" }).waitFor();
    },
  },
  {
    id: "notebook-overview-menu",
    group: "Documents & editor",
    title: "Notebook – all sheets, the menu of one",
    covers: ["components/notebook/notebook-overview.tsx", "components/notebook/sheet-menu.tsx"],
    steps: async (page, ctx) => {
      await biology(page, ctx);
      await button(controls(page), "All sheets and contents").click();
      const overview = dialog(page, "Sheet overview");
      await button(overview, "Actions for sheet 2").click();
      await page.getByRole("menuitem", { name: "Duplicate" }).waitFor();
    },
  },
  {
    id: "notebook-insert-pdf",
    group: "Documents & editor",
    title: "Notebook – insert a PDF",
    covers: ["components/notebook/notebook-view.tsx"],
    steps: async (page, ctx) => {
      await biology(page, ctx);
      await moreAction(page, "Insert PDF …");
      await waitDialog(page, "Insert PDF");
    },
  },
  {
    id: "notebook-overview",
    group: "Documents & editor",
    title: "Notebook – all sheets, two selected",
    covers: ["components/notebook/notebook-overview.tsx", "components/notebook/sheet-thumb.tsx"],
    steps: async (page, ctx) => {
      await biology(page, ctx);
      await button(controls(page), "All sheets and contents").click();
      const overview = dialog(page, "Sheet overview");
      await button(overview, "Select").click();
      await button(overview, "Sheet 2: Light reactions").click();
      await button(overview, "Sheet 3: Calvin cycle, Bookmark").click();
      await overview.getByText("2 selected").waitFor();
    },
  },
  {
    id: "notebook-contents",
    group: "Documents & editor",
    title: "Notebook – the table of contents",
    covers: ["components/notebook/notebook-overview.tsx", "components/notebook/notebook-outline.tsx"],
    steps: async (page, ctx) => {
      const { id, sheets } = await writtenNotebook(ctx, "Biology", BIOLOGY);
      for (const [sheet, title, level, y] of [[0, "Energy", 0], [0, "Photosynthesis", 1, 40], [1, "Light reactions", 2], [2, "Calvin cycle", 2], [3, "Cell respiration", 1], [4, "Cells divide", 0], [4, "Mitosis", 1, 40], [5, "Questions for the exam", 0]] as [number, string, number, number?][])
        await ctx.command({ action: "notebook.outline.add", pageId: id, sheetId: sheets[sheet], title, level, ...(y ? { y } : {}) });
      await openNotebook(page, ctx, id);
      await moreAction(page, "Table of contents");
      await dialog(page, "Sheet overview").getByText("Cells divide").first().waitFor();
    },
  },
  // A link on a sheet to another page; the pages to choose from are given:
  // the workspace's list grows while other scenes run.
  {
    id: "notebook-link",
    group: "Dialogs",
    title: "Notebook – a link on a sheet",
    covers: ["components/notebook/notebook-dialogs.tsx"],
    steps: async (page, ctx) => {
      const peers = [
        ["school", "School", "folder", null],
        ["timetable", "Timetable", "document", "school"],
        ["biology-report", "Report: the school garden", "document", "school"],
        ["chemistry", "Chemistry", "notebook", "school"],
        ["reading", "Reading list", "document", null],
      ].map(([id, title, kind, parentId]) => ({ id, title, kind, icon: null, parentId, writable: kind === "notebook" }));
      await page.route("**/notebook?part=peers", (route) => route.fulfill({ json: { pages: peers } }));
      await biology(page, ctx);
      await sheetAction(page, 1, "Insert link …");
      const asked = dialog(page, "Insert link");
      await asked.getByText("Page in Flowplan", { exact: true }).click();
      await asked.getByRole("option", { name: /the school garden/ }).click();
      const label = asked.getByLabel("Link text");
      await label.fill("To the report about the garden");
      await label.blur();
    },
  },
  {
    id: "notebook-deleted-sheets",
    group: "Dialogs",
    title: "Notebook – the deleted sheets",
    covers: ["components/notebook/notebook-dialogs.tsx"],
    steps: async (page, ctx) => {
      const { id, sheets } = await writtenNotebook(ctx, "Biology", BIOLOGY);
      for (const sheet of [3, 1]) await ctx.command({ action: "notebook.sheets.delete", pageId: id, sheetIds: [sheets[sheet]] });
      // Deleted on the same days in every picture.
      await page.route("**/notebook?part=trash", async (route) => {
        const response = await route.fetch();
        const { trash } = (await response.json()) as { trash: { title: string }[] };
        await route.fulfill({ response, json: { trash: trash.map((t) => ({ ...t, deletedAt: t.title === "Light reactions" ? Date.UTC(2026, 9, 14, 15, 12) : Date.UTC(2026, 9, 9, 8, 40) })) } });
      });
      await openNotebook(page, ctx, id);
      await moreAction(page, "Deleted sheets …");
      await dialog(page, "Deleted sheets").getByText("Cell respiration").waitFor();
    },
  },
  // Presenting: a stroke of the fading marker, the laser pointer on the sheet.
  // (The clock stands still, so neither fades before the picture is taken.)
  {
    id: "notebook-present",
    group: "Documents & editor",
    title: "Notebook – presenting a sheet",
    covers: ["components/notebook/notebook-presentation.tsx"],
    steps: async (page, ctx) => {
      await biology(page, ctx);
      await button(controls(page), "Present").click();
      const show = dialog(page, "Presentation: Biology");
      await show.getByRole("radio", { name: "Fading marker" }).click();
      const box = (await show.locator(".notebook-presentation-sheet").boundingBox())!;
      const at = (x: number, y: number) => [box.x + (x / 595) * box.width, box.y + (y / 842) * box.height] as const;
      await page.mouse.move(...at(104, 612));
      await page.mouse.down();
      await page.mouse.move(...at(420, 614), { steps: 8 });
      await page.mouse.up();
      await show.getByRole("radio", { name: "Laser pointer" }).click();
      await page.mouse.move(...at(250, 345));
      await page.mouse.down();
      await page.mouse.move(...at(300, 368), { steps: 6 });
    },
  },
  {
    id: "notebook-recordings",
    group: "Documents & editor",
    title: "Notebook – the recordings",
    covers: ["components/notebook/notebook-audio.tsx"],
    steps: async (page, ctx) => {
      await lessonRecordings(page, ctx);
      await button(controls(page), "Recordings").click();
      await page.getByRole("menuitem", { name: /^Questions before the exam/ }).waitFor();
    },
  },
  // Played up to a point: what was written later in the lesson is still pale.
  {
    id: "notebook-playback",
    group: "Documents & editor",
    title: "Notebook – playing a recording",
    covers: ["components/notebook/notebook-audio.tsx"],
    steps: async (page, ctx) => {
      await lessonRecordings(page, ctx);
      await button(controls(page), "Recordings").click();
      await page.getByRole("menuitem", { name: /^Lesson on photosynthesis/ }).click();
      const player = page.getByRole("region", { name: "Playback: Lesson on photosynthesis" });
      await button(player, "Pause").click();
      const position = player.getByRole("slider", { name: "Position" });
      await position.fill("210000");
      await player.getByText("3:30").waitFor();
      await position.blur();
      await page.mouse.move(0, 0);
      await page.locator(".ink-unspoken").first().waitFor({ state: "attached" });
    },
  },
  {
    id: "notebook-stickers",
    group: "Dialogs",
    title: "Notebook – stickers and stamps",
    covers: ["components/notebook/sticker-panel.tsx"],
    steps: async (page, ctx) => {
      await biology(page, ctx);
      await (await insertSticker(page)).getByRole("button", { name: "Date stamp" }).waitFor();
    },
  },
  {
    id: "notebook-my-stickers",
    group: "Dialogs",
    title: "Notebook – my own stickers",
    covers: ["components/notebook/sticker-panel.tsx"],
    steps: async (page, ctx) => {
      await ownStickers(page);
      await biology(page, ctx);
      const panel = await insertSticker(page);
      await panel.getByRole("tab", { name: "My stickers" }).click();
      await button(panel, "Ask in class").waitFor();
    },
  },
  // Paper of one's own: the workspace's templates in the paper dialog, one
  // chosen, and adding another from a picture.
  {
    id: "notebook-own-paper",
    group: "Dialogs",
    title: "Notebook – paper templates of one's own",
    covers: ["components/notebook/custom-paper.tsx", "components/notebook/paper-dialog.tsx"],
    steps: async (page, ctx) => {
      await paperTemplates(page);
      await biology(page, ctx);
      await button(controls(page), "Change paper").click();
      const paper = dialog(page, "Paper");
      await paper.getByRole("radio", { name: /^Storyboard/ }).check({ force: true });
      await paper.getByText("Stretch to the sheet", { exact: true }).waitFor();
      await paper.locator(".notebook-own-fit").scrollIntoViewIfNeeded();
      await pdfDrawn(page, ".notebook-own-paper");
    },
  },
  {
    id: "notebook-add-paper",
    group: "Dialogs",
    title: "Notebook – add a paper template from a picture",
    covers: ["components/notebook/custom-paper.tsx"],
    steps: async (page, ctx) => {
      await biology(page, ctx);
      await button(controls(page), "Change paper").click();
      await button(dialog(page, "Paper"), "Add template …").click();
      const adding = dialog(page, "Add paper template");
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button(adding, "Choose picture or PDF …").click()]);
      await chooser.setFiles({ name: "storyboard.png", mimeType: "image/png", buffer: await storyboardPng() });
      await page.waitForFunction(() => document.querySelector<HTMLImageElement>(".notebook-template-chosen img")?.naturalWidth);
      const name = adding.getByLabel("Name");
      await name.fill("Storyboard, six frames");
      await name.blur();
    },
  },
  // Strips of tape over the names of the stages become flashcards. The decks
  // are given: the workspace's list grows while other scenes run.
  {
    id: "notebook-tape-cards",
    group: "Dialogs",
    title: "Notebook – flashcards from tape",
    covers: ["components/notebook/tape-cards.tsx"],
    steps: async (page, ctx) => {
      await page.route("**/api/study/due?*", (route) => route.fulfill({ json: { decks: [{ pageId: ctx.ids.databaseId, title: "Biology cards" }, { pageId: ctx.ids.ticketsId, title: "Spanish A1" }] } }));
      await biology(page, ctx);
      await button(await sheetStrip(page), "Sheet 5: Mitosis").click();
      await page.waitForFunction(() => {
        const sheet = document.querySelectorAll(".notebook-sheet")[4].getBoundingClientRect();
        return sheet.top < innerHeight / 2 && sheet.bottom > innerHeight / 2;
      });
      await moreAction(page, "Flashcards from tape …");
      const cards = dialog(page, "Flashcards from tape");
      await cards.getByText("4 image occlusion cards").waitFor();
      await cards.getByRole("option", { name: "Biology cards" }).waitFor({ state: "attached" });
    },
  },
  {
    id: "notebook-pen-colour",
    group: "Documents & editor",
    title: "Notebook – a pen colour of one's own",
    covers: ["components/ink/ink-style-picker.tsx", "components/ink/ink-sheet.tsx", "components/ink/color-picker.tsx"],
    steps: async (page, ctx) => {
      await biology(page, ctx);
      await button(page.getByRole("toolbar", { name: "Writing tools" }), /^Custom colou?r$/).click();
      const picker = dialog(page, /^Custom colou?r$/);
      const area = picker.getByRole("slider", { name: "Saturation and brightness" });
      const box = (await area.boundingBox())!;
      for (const hex of ["#c2255c", "#0b7285", "#5f3dc4"]) {
        await picker.getByRole("textbox").fill(hex);
        await picker.getByRole("textbox").press("Enter");
      }
      await page.mouse.click(box.x + box.width * 0.72, box.y + box.height * 0.3);
    },
  },
  // The tool in hand, tapped again: its panel under the button, on phones a
  // sheet with the tool's name. The pen's with the colour picker, beside the
  // panel or in the sheet.
  {
    id: "notebook-pen-panel",
    group: "Documents & editor",
    title: "Notebook – the pen's panel with a colour of one's own",
    covers: ["components/ink/ink-panel.tsx", "components/ink/ink-toolbar.tsx", "components/ink/ink-sheet.tsx", "components/ink/color-picker.tsx", "app/notebook-panels.css"],
    steps: async (page, ctx) => {
      await biology(page, ctx);
      await page.getByRole("toolbar", { name: "Writing tools" }).getByRole("radio", { name: "Pen", exact: true }).click();
      const panel = page.getByRole("dialog", { name: "Pen", exact: true });
      await button(panel, /^Custom colou?r …$/).click();
      await dialog(page, /^Custom colou?r$/).getByRole("textbox").waitFor();
    },
  },
  {
    id: "notebook-text-panel",
    group: "Documents & editor",
    title: "Notebook – the text tool's panel",
    covers: ["components/ink/ink-panel.tsx", "components/ink/ink-toolbar.tsx", "components/ink/ink-sheet.tsx", "components/ink/text-style-bar.tsx", "app/notebook-text-style.css"],
    steps: async (page, ctx) => {
      await biology(page, ctx);
      const text = page.getByRole("toolbar", { name: "Writing tools" }).getByRole("radio", { name: "Text", exact: true });
      await text.click();
      await text.click();
      const panel = page.getByRole("dialog", { name: "Text", exact: true });
      await panel.getByRole("radio", { name: /Instrument Serif/ }).click();
      await button(panel, "Bold").click();
    },
  },
  // The bars of what is chosen on a sheet: several things at once (with text
  // among them its look in a second row), and a picture in its frame.
  {
    id: "notebook-selection",
    group: "Documents & editor",
    title: "Notebook – the tools of a selection",
    covers: ["components/ink/ink-selection-bar.tsx", "components/ink/text-style-bar.tsx", "components/ink/ink-layer.tsx"],
    steps: async (page, ctx) => {
      await openNotebook(page, ctx, (await writtenNotebook(ctx, "Biology", [LEAF])).id);
      await page.locator(".notebook-sheet").first().focus();
      await page.keyboard.press("l");
      await page.keyboard.press("Enter");
      const bar = page.getByRole("toolbar", { name: "Selection", exact: true });
      await bar.waitFor();
      await page.keyboard.press("ControlOrMeta+a");
      // One thing alone could be typed in again, all of them cannot.
      await button(bar, "Edit text").waitFor({ state: "detached" });
    },
  },
  {
    id: "notebook-picture",
    group: "Documents & editor",
    title: "Notebook – a picture in its frame and its tools",
    covers: ["components/ink/ink-picture.tsx"],
    steps: async (page, ctx) => {
      await openNotebook(page, ctx, (await writtenNotebook(ctx, "Biology", [MICROSCOPE])).id);
      await page.locator(".notebook-sheet").first().focus();
      await page.keyboard.press("l");
      // From the top of the sheet down: the heading, then the picture.
      for (const name of ["Selection", "Picture"]) {
        await page.keyboard.press("Enter");
        await page.getByRole("toolbar", { name, exact: true }).waitFor();
      }
      await button(page, "Crop").waitFor();
    },
  },
  // Presenting a document: one slide per heading, the controls below.
  {
    id: "document-present",
    group: "Documents & editor",
    title: "Presenting a document",
    covers: ["components/presentation.tsx"],
    steps: async (page, ctx) => {
      const html =
        "<h1>Autumn collection</h1><p>What is new in our shop from 22 October</p>" +
        "<h1>Three new lamps</h1><p>Made of oak and paper, by hand and in small numbers.</p><ul><li><p><strong>Fjord</strong> for the desk, 89 euros</p></li><li><p><strong>Lund</strong> for the wall, 119 euros</p></li><li><p><strong>Skagen</strong> above the table, 240 euros</p></li></ul>" +
        "<h1>How we tell people</h1><p>Newsletter, shop window, two evenings with friends of the shop.</p>";
      await openDocument(page, ctx, "Autumn collection", html);
      await button(page, "Page actions").click();
      await menuEntry(page, "Present");
      const show = page.locator(".presentation");
      await show.getByText("Slide 1 of 3").waitFor();
      // With the key, as one presents: no button stays marked under the pointer.
      await page.keyboard.press("ArrowRight");
      await show.getByText("Slide 2 of 3").waitFor();
      await show.getByRole("heading", { name: "Three new lamps" }).waitFor();
    },
  },
  // A meeting on a page ("/meet"), recorded and summarised, with its menu.
  {
    id: "meeting-block",
    group: "Documents & editor",
    title: "A meeting on a page and its settings",
    covers: ["components/meeting-block.tsx", "components/block-menu.tsx"],
    steps: async (page, ctx) => {
      const block = await meetingPage(page, ctx, true);
      await block.getByText(/^32:14 recorded · transcribed · summari[sz]ed$/).waitFor();
      await button(block, "Meeting settings").click();
      await page.getByRole("menuitem", { name: /^Re-generate summary/ }).waitFor();
    },
  },
  // … and filling the window, with the way back at the top left (#2099).
  {
    id: "meeting-block-expanded",
    group: "Documents & editor",
    title: "A meeting as a full page",
    covers: ["components/meeting-block.tsx"],
    steps: async (page, ctx) => {
      const block = await meetingPage(page, ctx, true);
      await block.getByText(/^32:14 recorded · transcribed · summari[sz]ed$/).waitFor();
      await button(block, "Expand to full page").click();
      await button(block, "Back").waitFor();
    },
  },
  {
    id: "meeting-block-event",
    group: "Documents & editor",
    title: "A meeting on a page – choosing its event",
    covers: ["components/meeting-popover.tsx", "components/meeting-block.tsx"],
    steps: async (page, ctx) => {
      const block = await meetingPage(page, ctx, false);
      await button(block, "Choose an event from the calendar").click();
      await dialog(page, "Choose an event").getByRole("option", { name: /Lunch with the agency/ }).waitFor();
    },
  },
  // The meeting while it is recorded, twelve minutes in. The microphone is a
  // stand-in with an even sound, so the level stands still; nothing is sent
  // (the first piece would be ready after 30 seconds).
  {
    id: "meeting-block-recording",
    group: "Documents & editor",
    title: "A meeting on a page – being recorded",
    covers: ["components/meeting-block.tsx"],
    steps: async (page, ctx) => {
      await page.addInitScript(() => {
        navigator.mediaDevices.getUserMedia = async () => {
          const context = new AudioContext();
          const sound = context.createConstantSource();
          sound.offset.value = 0.4;
          const microphone = context.createMediaStreamDestination();
          sound.connect(microphone);
          sound.start();
          return microphone.stream;
        };
      });
      await page.route("**/api/meetings/*/start", (route) => route.fulfill({ json: { session: 1, offsetMs: 0 } }));
      const block = await meetingPage(page, ctx, false);
      await button(block, "Start recording").click();
      await button(block, "Pause").waitFor();
      await page.waitForFunction(() => Number(document.querySelector(".meeting-level-bar")?.getAttribute("aria-valuenow")) > 0);
      await page.clock.setFixedTime(FIXED_TIME.getTime() + 761_000);
      await block.getByText("12:41", { exact: true }).waitFor();
    },
  },
];
