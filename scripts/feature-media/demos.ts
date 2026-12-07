import type { Locator, Page } from "@playwright/test";
import type { Demo, DemoContext } from "./types";
import { clickOn, dragAlong, glideTo } from "./record";

// The scripted demos of the building blocks (#837): per block a few
// seconds of what it does, on content made for it, in the demo's language
// (ctx.tx("Deutsch", "English")). Locators prefer roles and classes; where
// a text is needed it comes in both languages. The clock stands at
// FIXED_TIME (Thursday, 15 October 2026, 09:30 in Berlin) unless a demo
// lets it run. Write or change one with
//   npm run feature-media -- --only <id> --lang en --theme light --keep-frames
// and look at the kept frames and still.

// ------------------------------------------------------------------ helpers

const editor = (page: Page) => page.locator(".page-content .ProseMirror, .page-layout .ProseMirror").first();
async function loaded(page: Page) {
  await page.waitForFunction(() => !document.querySelector(".page-skeleton"), undefined, { timeout: 20_000 });
}
async function documentReady(page: Page) {
  await editor(page).waitFor({ timeout: 20_000 });
  await loaded(page);
}
// Types like a person: a little uneven.
async function typeText(page: Page, text: string, delay = 36) {
  for (const [i, ch] of [...text].entries()) {
    await page.keyboard.type(ch);
    await page.waitForTimeout(delay + ((i * 7) % 3) * 8);
  }
}
const pause = (page: Page, ms: number) => page.waitForTimeout(ms);
// The caret at the end of the block with this text.
async function caretAfter(page: Page, text: string) {
  const target = editor(page).getByText(text, { exact: true }).first();
  await clickOn(page, target, { dx: 0.98 });
  await page.keyboard.press("End");
}
// Scrolls the page so `target` sits just below the top bar – the block
// fills the window instead of the page's title and icon.
async function reveal(page: Page, target: Locator, gap = 10) {
  await target.waitFor();
  await target.evaluate((el, gap) => {
    let box: HTMLElement | null = el.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    const scroller = box ?? document.scrollingElement!;
    const top = box ? box.getBoundingClientRect().top : 0;
    scroller.scrollTop += el.getBoundingClientRect().top - top - gap;
  }, gap);
  await page.waitForTimeout(150);
}
const button = (scope: Page | Locator, name: string | RegExp) => scope.getByRole("button", { name, exact: typeof name === "string" });
const rx = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
async function readPage(ctx: DemoContext, id: string) {
  return (await ctx.api.get(`/api/pages/${id}`)).json();
}

// A database of the demo's own: fields, records, views.
async function database(ctx: DemoContext, title: string, fields: Record<string, unknown>[], rows: Record<string, unknown>[], views?: Record<string, unknown>[]) {
  const id = await ctx.fixture({ kind: "database", title });
  const { database } = await readPage(ctx, id);
  await ctx.command({ action: "database.update", pageId: id, version: database.version, fields, views: views ?? database.views });
  const rowIds: string[] = [];
  for (const cells of rows) rowIds.push((await ctx.command({ action: "row.create", pageId: id, cells })).id);
  return { id, rowIds };
}
// The projects of the demos: a status, a priority, a date and an owner.
function projectFields(ctx: DemoContext) {
  return [
    { id: "title", name: ctx.tx("Name", "Name"), type: "text" },
    { id: "status", name: "Status", type: "select", options: [ctx.tx("Offen", "Open"), ctx.tx("In Arbeit", "In progress"), ctx.tx("Erledigt", "Done")] },
    { id: "priority", name: ctx.tx("Priorität", "Priority"), type: "select", options: [ctx.tx("Hoch", "High"), ctx.tx("Mittel", "Medium"), ctx.tx("Niedrig", "Low")] },
    { id: "date", name: ctx.tx("Fällig", "Due"), type: "date" },
  ];
}
function projectRows(ctx: DemoContext) {
  const [open, doing, done] = [ctx.tx("Offen", "Open"), ctx.tx("In Arbeit", "In progress"), ctx.tx("Erledigt", "Done")];
  const [high, mid, low] = [ctx.tx("Hoch", "High"), ctx.tx("Mittel", "Medium"), ctx.tx("Niedrig", "Low")];
  return [
    { title: ctx.tx("Onboarding vereinfachen", "Simplify onboarding"), status: doing, priority: high, date: "2026-10-12" },
    { title: ctx.tx("Designsystem dokumentieren", "Document the design system"), status: open, priority: mid, date: "2026-10-14" },
    { title: ctx.tx("Mobile Navigation", "Mobile navigation"), status: doing, priority: mid, date: "2026-10-16" },
    { title: ctx.tx("Nutzertests auswerten", "Evaluate user tests"), status: done, priority: low, date: "2026-10-09" },
    { title: ctx.tx("Release vorbereiten", "Prepare the release"), status: open, priority: high, date: "2026-10-20" },
    { title: ctx.tx("Newsletter planen", "Plan the newsletter"), status: open, priority: low, date: "2026-10-22" },
  ];
}

// A flashcard deck (front/back) with a study view.
async function studyDeck(ctx: DemoContext, title: string, cards: [string, string][]) {
  const { id } = await database(
    ctx,
    title,
    [
      { id: "title", name: ctx.tx("Vorderseite", "Front"), type: "text" },
      { id: "back", name: ctx.tx("Rückseite", "Back"), type: "text" },
    ],
    [],
    [{ id: "study", name: ctx.tx("Lernen", "Study"), type: "study", filters: [], sorts: [], default: true }],
  );
  await ctx.command({ action: "study.settings", pageId: id, settings: { version: 1, front: { field: "title" }, back: { field: "back" } } });
  for (const [title, back] of cards) await ctx.command({ action: "row.create", pageId: id, cells: { title, back } });
  return id;
}

// A small PDF with a heading and some lines, made with pdf-lib.
async function letterPdf(ctx: DemoContext) {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]);
  page.drawText(ctx.tx("Angebot Nr. 2026-118", "Quote no. 2026-118"), { x: 60, y: 760, size: 22, font: bold, color: rgb(0.12, 0.12, 0.14) });
  const lines = ctx.tx(
    "Webdesign und Umsetzung der neuen Website|Konzept und Wireframes – 12 Tage|Gestaltung von 8 Seitenvorlagen – 9 Tage|Umsetzung und Inhaltspflege – 14 Tage|Tests auf Mobilgeräten – 3 Tage||Gesamt: 38 Tage zu je 720 EUR||Gültig bis 30. November 2026.",
    "Web design and build of the new website|Concept and wireframes – 12 days|Design of 8 page templates – 9 days|Build and content entry – 14 days|Testing on phones and tablets – 3 days||Total: 38 days at 720 EUR each||Valid until 30 November 2026.",
  ).split("|");
  lines.forEach((line, i) => page.drawText(line, { x: 60, y: 710 - i * 26, size: 13, font, color: rgb(0.2, 0.2, 0.22) }));
  // Where each line ends (PDF points), for the demo's marks.
  return { bytes: Buffer.from(await doc.save()), widths: lines.map((line) => font.widthOfTextAtSize(line, 13)) };
}

async function upload(ctx: DemoContext, pageId: string, name: string, mimeType: string, buffer: Buffer) {
  const response = await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { pageId, file: { name, mimeType, buffer } } });
  if (!response.ok()) throw new Error(`upload: ${response.status()} ${await response.text()}`);
  return (await response.json()).url as string;
}

// A draw.io diagram's picture: a small flowchart in draw.io's own look.
function flowchartSvg(ctx: DemoContext) {
  const box = (x: number, y: number, w: number, label: string, fill: string, stroke: string, round = 8) =>
    `<rect x="${x}" y="${y}" width="${w}" height="46" rx="${round}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/><text x="${x + w / 2}" y="${y + 28}" font-family="Helvetica, Arial, sans-serif" font-size="14" text-anchor="middle" fill="#1f2328">${label}</text>`;
  const arrow = (x1: number, y1: number, x2: number, y2: number) =>
    `<path d="M${x1} ${y1} L${x2} ${y2}" stroke="#4b5563" stroke-width="1.5" fill="none" marker-end="url(#a)"/>`;
  const diamond = `<path d="M330 120 L400 155 L330 190 L260 155 Z" fill="#fff2cc" stroke="#d6b656" stroke-width="1.5"/><text x="330" y="160" font-family="Helvetica, Arial, sans-serif" font-size="13" text-anchor="middle" fill="#1f2328">${ctx.tx("Freigabe?", "Approved?")}</text>`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="260" viewBox="0 0 640 260"><defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 Z" fill="#4b5563"/></marker></defs>` +
    `<rect width="640" height="260" fill="#ffffff"/>` +
    box(20, 132, 150, ctx.tx("Anfrage kommt an", "Request arrives"), "#dae8fc", "#6c8ebf", 23) +
    arrow(170, 155, 258, 155) +
    diamond +
    arrow(400, 155, 470, 155) +
    box(472, 132, 150, ctx.tx("Angebot senden", "Send the quote"), "#d5e8d4", "#82b366") +
    arrow(330, 120, 330, 66) +
    box(250, 20, 160, ctx.tx("Rückfragen klären", "Clarify questions"), "#f8cecc", "#b85450") +
    `<text x="350" y="100" font-family="Helvetica, Arial, sans-serif" font-size="12" fill="#4b5563">${ctx.tx("nein", "no")}</text><text x="420" y="148" font-family="Helvetica, Arial, sans-serif" font-size="12" fill="#4b5563">${ctx.tx("ja", "yes")}</text>` +
    `</svg>`
  );
}
const attr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ------------------------------------------------------------------ demos

export const DEMOS: Demo[] = [
  // ---- Writing
  {
    id: "documents",
    shows: "A page: a list and a task are typed with Markdown shortcuts.",
    prepare: async (page, ctx) => {
      const id = await ctx.fixture({
        title: ctx.tx("Kick-off Website", "Website kick-off"),
        html: ctx.tx(
          "<h2>Worum es geht</h2><p>Die neue Website geht im November online. Heute klären wir Umfang, Termine und wer was übernimmt.</p><h3>Agenda</h3>",
          "<h2>What it is about</h2><p>The new website goes live in November. Today we agree on the scope, the dates and who does what.</p><h3>Agenda</h3>",
        ),
      });
      await ctx.open(`#page=${id}`);
      await documentReady(page);
      await reveal(page, page.locator(".page-content .ProseMirror > *").first(), 70);
    },
    play: async (page, ctx) => {
      await caretAfter(page, "Agenda");
      await page.keyboard.press("Enter");
      await typeText(page, ctx.tx("- Ziele und Umfang", "- Goals and scope"));
      await page.keyboard.press("Enter");
      await typeText(page, ctx.tx("Zeitplan bis November", "Timeline to November"));
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await typeText(page, ctx.tx("[] Entwürfe an Lena schicken", "[] Send the drafts to Lena"));
      await pause(page, 500);
      await ctx.still();
    },
  },
  {
    id: "notebooks",
    shows: "A notebook sheet: handwriting with the pen on lined paper.",
    prepare: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "notebook", title: ctx.tx("Vorlesung Biologie", "Biology lecture") });
      await ctx.command({ action: "notebook.paper", pageId: id, paper: { template: "lined-college", size: "a4", orientation: "portrait", color: "light" }, all: true }).catch(() => {});
      await ctx.open(`#page=${id}`);
      await loaded(page);
      await page.locator(".ink-layer, canvas").first().waitFor({ timeout: 20_000 });
      await ctx.settle();
      await reveal(page, page.locator(".notebook-bar").first(), 4);
      await reveal(page, page.locator(".notebook-sheets .ink-layer").first(), 4);
    },
    play: async (page, ctx) => {
      const sheet = (await page.locator(".notebook-sheets .ink-layer").first().boundingBox())!;
      const area = (await page.locator(".notebook-scroll").first().boundingBox())!;
      const x0 = sheet.x + sheet.width * 0.16,
        y0 = Math.max(sheet.y, area.y) + 46;
      // Joined-up "handwriting": loops along a line (a prolate cycloid).
      const word = (ox: number, oy: number, w: number, loops: number) =>
        Array.from({ length: loops * 9 + 1 }, (_, i) => {
          const t = (i / (loops * 9)) * loops * Math.PI * 2;
          return { x: ox + (t / (loops * Math.PI * 2)) * w - Math.sin(t) * 5, y: oy - (1 - Math.cos(t)) * 7 };
        });
      await dragAlong(page, word(x0, y0, 120, 6), { stepMs: 12 });
      await dragAlong(page, word(x0 + 136, y0, 80, 4), { stepMs: 12 });
      await dragAlong(page, Array.from({ length: 16 }, (_, i) => ({ x: x0 + (i / 15) * 230, y: y0 + 10 + Math.sin(i / 2) * 1.5 })), { stepMs: 14 });
      // A cell: membrane, nucleus, an arrow and its label.
      const cx = x0 + 70,
        cy = y0 + 92;
      await dragAlong(page, Array.from({ length: 40 }, (_, i) => { const t = (i / 39) * Math.PI * 2.05; return { x: cx + Math.cos(t) * 68 + Math.sin(t * 3) * 3, y: cy + Math.sin(t) * 42 }; }), { stepMs: 10 });
      await dragAlong(page, Array.from({ length: 22 }, (_, i) => { const t = (i / 21) * Math.PI * 2.1; return { x: cx + 12 + Math.cos(t) * 16, y: cy - 4 + Math.sin(t) * 12 }; }), { stepMs: 10 });
      await dragAlong(page, [{ x: cx + 30, y: cy - 6 }, { x: cx + 120, y: cy - 30 }], { stepMs: 30 });
      await dragAlong(page, word(cx + 128, cy - 28, 70, 4), { stepMs: 12 });
      await pause(page, 300);
      await ctx.still();
    },
  },
  {
    id: "pdf",
    shows: "A PDF in the viewer: highlight a line and write a note with the pen.",
    prepare: async (page, ctx) => {
      const id = await ctx.fixture({ title: ctx.tx("Angebot Agentur", "Agency quote") });
      const name = ctx.tx("Angebot.pdf", "Quote.pdf");
      const pdf = await letterPdf(ctx);
      ctx.state.widths = pdf.widths;
      const url = await upload(ctx, id, name, "application/pdf", pdf.bytes);
      await ctx.setHtml(id, `<p>${ctx.tx("Bitte bis Freitag prüfen:", "Please check by Friday:")}</p><div data-pdf="${url}" data-title="${name}" class="pdf-block"><a href="${url}">${name}</a></div>`);
      await ctx.open(`#page=${id}`);
      await documentReady(page);
      await editor(page).locator(".pdf-block, [data-pdf]").first().waitFor();
      await ctx.settle();
      await reveal(page, page.locator(".page-content .ProseMirror > *").first(), 70);
    },
    play: async (page, ctx) => {
      await clickOn(page, editor(page).getByRole("button", { name: new RegExp(ctx.tx("Angebot\\.pdf", "Quote\\.pdf")) }).first(), { pause: 900 });
      const viewer = page.getByRole("dialog").last();
      await viewer.locator("canvas.pdf-page").first().waitFor();
      await pause(page, 300);
      await clickOn(page, button(viewer, ctx.tx("Anmerken", "Annotate")), { pause: 400 });
      const tools = page.getByRole("toolbar").last();
      await clickOn(page, tools.getByRole("radio", { name: ctx.tx("Textmarker", "Highlighter") }), { pause: 250 });
      const sheet = (await page.locator('.pdf-page-wrap[data-page="1"]').boundingBox())!;
      const k = sheet.width / 595;
      const widths = ctx.state.widths as number[];
      // The middle of line i's letters (baseline at 710 − 26 i, 13 pt).
      const lineY = (i: number) => sheet.y + (842 - (710 - i * 26) - 4.5) * k;
      const lineEnd = (i: number) => sheet.x + (60 + widths[i]) * k;
      await dragAlong(page, Array.from({ length: 14 }, (_, i) => ({ x: sheet.x + 58 * k + (i / 13) * (lineEnd(1) - sheet.x - 56 * k), y: lineY(1) })), { stepMs: 18 });
      await clickOn(page, tools.getByRole("radio", { name: ctx.tx("Stift", "Pen"), exact: true }), { pause: 200 });
      // A loop around the end of line 3 and a tick after it.
      const cx = lineEnd(3) - 24 * k,
        cy = lineY(3);
      await dragAlong(
        page,
        Array.from({ length: 30 }, (_, i) => {
          const t = (i / 29) * Math.PI * 2.1;
          return { x: cx + Math.cos(t) * 38 * k, y: cy + Math.sin(t) * 13 * k };
        }),
        { stepMs: 14 },
      );
      await dragAlong(page, [{ x: lineEnd(3) + 26 * k, y: cy }, { x: lineEnd(3) + 32 * k, y: cy + 7 * k }, { x: lineEnd(3) + 46 * k, y: cy - 10 * k }], { stepMs: 40 });
      await pause(page, 400);
      await ctx.still();
    },
  },
  {
    id: "whiteboards",
    shows: "A whiteboard: two sticky notes, a shape and a connector.",
    prepare: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "whiteboard", title: ctx.tx("Workshop Ideen", "Workshop ideas") });
      await ctx.open(`#page=${id}`);
      await page.locator(".wb-canvas").first().waitFor({ timeout: 20_000 });
      await loaded(page);
      await reveal(page, page.locator(".wb-canvas").first(), 6);
    },
    play: async (page, ctx) => {
      const canvas = (await page.locator(".wb-canvas").first().boundingBox())!;
      const at = (fx: number, fy: number) => ({ x: canvas.x + canvas.width * fx, y: canvas.y + canvas.height * fy });
      // A double-click on the canvas makes a sticky note.
      const note = async (fx: number, fy: number, text: string) => {
        const p = await glideTo(page, at(fx, fy));
        await page.mouse.dblclick(p.x, p.y);
        await pause(page, 250);
        await typeText(page, text, 28);
        await page.keyboard.press("Escape");
        await page.keyboard.press("Escape");
        await pause(page, 150);
      };
      await note(0.3, 0.36, ctx.tx("Mehr Vorlagen", "More templates"));
      await note(0.66, 0.36, ctx.tx("Offline lernen", "Study offline"));
      await note(0.48, 0.74, ctx.tx("Team-Abstimmung", "Team vote"));
      // Nothing selected, then the pen (P) around the second note.
      await clickOn(page, at(0.9, 0.62), { pause: 150 });
      // P picks the pen (its options open beside the rail).
      await page.keyboard.press("p");
      const c = at(0.66, 0.36);
      await dragAlong(
        page,
        Array.from({ length: 36 }, (_, i) => {
          const t = (i / 35) * Math.PI * 2.08 - Math.PI / 2;
          return { x: c.x + Math.cos(t) * 92, y: c.y + Math.sin(t) * 74 };
        }),
        { stepMs: 12 },
      );
      // Back to selecting (V): the pen's options close.
      await page.keyboard.press("v");
      await clickOn(page, at(0.9, 0.62), { pause: 400 });
      await ctx.still();
    },
  },
  {
    id: "drawio",
    shows: "A draw.io flowchart in a page, with its edit button on hover.",
    prepare: async (page, ctx) => {
      const svg = flowchartSvg(ctx);
      const xml = `<mxfile><diagram id="demo" name="${ctx.tx("Seite-1", "Page-1")}">demo</diagram></mxfile>`;
      const id = await ctx.fixture({
        title: ctx.tx("Ablauf Anfragen", "Handling requests"),
        html:
          `<h2>${ctx.tx("So bearbeiten wir Anfragen", "How we handle requests")}</h2><p>${ctx.tx("Jede Anfrage bekommt innerhalb eines Tages eine Antwort.", "Every request gets an answer within a day.")}</p>` +
          `<div data-drawio="${attr(xml)}" data-drawio-svg="${attr(svg)}" class="drawio-block">draw.io</div><p></p>`,
      });
      await ctx.open(`#page=${id}`);
      await documentReady(page);
      await editor(page).locator(".drawio-block, [data-drawio]").first().waitFor();
      await ctx.settle();
      await reveal(page, page.locator(".page-content .ProseMirror > *").first(), 70);
    },
    play: async (page, ctx) => {
      const diagram = editor(page).locator(".drawio-block, [data-drawio]").first();
      await glideTo(page, diagram, { ms: 700 });
      await pause(page, 700);
      await ctx.still();
      await clickOn(page, diagram, { pause: 900 });
    },
  },
  // ---- Organising
  {
    id: "databases",
    shows: "A database as a table: a new record is typed in.",
    prepare: async (page, ctx) => {
      const { id } = await database(ctx, ctx.tx("Projekte", "Projects"), projectFields(ctx), projectRows(ctx).slice(0, 5));
      await ctx.open(`#page=${id}`);
      await loaded(page);
      await page.locator("table").first().waitFor();
      await reveal(page, page.locator("button[data-view-id]").first(), 14);
    },
    play: async (page, ctx) => {
      await clickOn(page, page.locator("button.new-record").first(), { pause: 400 });
      await typeText(page, ctx.tx("Newsletter planen", "Plan the newsletter"));
      await pause(page, 300);
      // Closed again: the new record in the table.
      await page.keyboard.press("Escape");
      await pause(page, 300);
      if (await page.getByRole("dialog").count()) await page.keyboard.press("Escape");
      await pause(page, 700);
      await ctx.still();
    },
  },
  {
    id: "views",
    shows: "The same records as a board, a calendar and a timeline.",
    prepare: async (page, ctx) => {
      const views = [
        { id: "table", name: ctx.tx("Tabelle", "Table"), type: "table", filters: [], sorts: [] },
        { id: "board", name: "Board", type: "board", filters: [], sorts: [], groupBy: "status" },
        { id: "calendar", name: ctx.tx("Kalender", "Calendar"), type: "calendar", filters: [], sorts: [], dateField: "date" },
        { id: "timeline", name: ctx.tx("Zeitleiste", "Timeline"), type: "timeline", filters: [], sorts: [], dateField: "date" },
      ];
      const { id } = await database(ctx, ctx.tx("Projekte", "Projects"), projectFields(ctx), projectRows(ctx), views);
      await ctx.open(`#page=${id}`);
      await loaded(page);
      await page.locator("table").first().waitFor();
      await reveal(page, page.locator("button[data-view-id]").first(), 14);
    },
    play: async (page, ctx) => {
      const tab = (id: string) => page.locator(`button[data-view-id="${id}"]`).first();
      await clickOn(page, tab("board"), { pause: 1000 });
      await ctx.still();
      await clickOn(page, tab("calendar"), { pause: 1000 });
      await clickOn(page, tab("timeline"), { pause: 1000 });
    },
  },
  {
    id: "forms",
    shows: "A public form is filled in and sent.",
    prepare: async (page, ctx) => {
      const { id } = await database(
        ctx,
        ctx.tx("Anmeldung Sommerfest", "Summer party sign-up"),
        [
          { id: "title", name: ctx.tx("Name", "Name"), type: "text" },
          { id: "guests", name: ctx.tx("Begleitpersonen", "Guests"), type: "number" },
          { id: "veggie", name: ctx.tx("Vegetarisches Essen", "Vegetarian food"), type: "checkbox" },
          { id: "note", name: ctx.tx("Anmerkung", "Note"), type: "text" },
        ],
        [],
      );
      await ctx.command({ action: "form.update", pageId: id, enabled: true, internal: false, anonymous: true });
      const token = (await readPage(ctx, id)).form?.token as string;
      await ctx.open(`/forms/${token}`);
      await page.locator("form").first().waitFor();
    },
    play: async (page, ctx) => {
      const form = page.locator("form").first();
      await clickOn(page, form.getByRole("textbox").first(), { pause: 150 });
      await typeText(page, "Jana Novák");
      await clickOn(page, form.getByRole("spinbutton").first(), { pause: 150 });
      await typeText(page, "2");
      await clickOn(page, form.getByRole("checkbox").first(), { pause: 300 });
      await clickOn(page, form.getByRole("textbox").nth(1), { pause: 150 });
      await typeText(page, ctx.tx("Ich bringe Kuchen mit!", "I'll bring a cake!"), 30);
      await ctx.still();
      await clickOn(page, form.locator("button[type=submit]").or(form.getByRole("button").last()).first(), { pause: 1100 });
    },
  },
  {
    id: "dashboards",
    shows: "A dashboard of figures and a chart from a database; a tile is added.",
    prepare: async (page, ctx) => {
      const { id: db } = await database(ctx, ctx.tx("Projekte", "Projects"), projectFields(ctx), projectRows(ctx));
      const id = await ctx.fixture({ kind: "dashboard", title: ctx.tx("Kennzahlen", "Key figures") });
      await ctx.command({
        action: "dashboard.save",
        pageId: id,
        tiles: [
          { id: "t1", type: "number", size: "small", title: ctx.tx("Projekte", "Projects"), source: db, aggregate: "count", target: 8 },
          { id: "t4", type: "text", size: "medium", title: ctx.tx("Ziel im Herbst", "Goal for the autumn"), text: ctx.tx("**8 Projekte** bis Ende November abschließen – jede Woche hier nachsehen.", "Finish **8 projects** by the end of November – check here every week.") },
          { id: "t3", type: "chart", size: "full", title: ctx.tx("Nach Status", "By status"), source: db, kind: "bar", xField: "status", aggregate: "count" },
        ],
      });
      await ctx.open(`#page=${id}`);
      await loaded(page);
      await page.locator(".dashboard-chart svg, .dashboard-chart canvas").first().waitFor();
      await ctx.settle();
      await reveal(page, page.getByRole("button", { name: ctx.tx("Bearbeiten", "Edit"), exact: true }).first(), 8);
    },
    play: async (page, ctx) => {
      await pause(page, 300);
      await ctx.still();
      await page.locator(".dashboard-chart").first().evaluate((el) => el.scrollIntoView({ block: "end", behavior: "smooth" }));
      await pause(page, 700);
      await glideTo(page, page.locator(".dashboard-chart svg").first(), { ms: 600, dx: 0.3, dy: 0.7 });
      await pause(page, 700);
      await clickOn(page, page.getByRole("button", { name: ctx.tx("Bearbeiten", "Edit"), exact: true }).first(), { pause: 900 });
    },
  },
  {
    id: "journal",
    shows: "Today's journal page: an entry is written under the template.",
    prepare: async (page, ctx) => {
      const id = await ctx.fixture({ kind: "journal", title: ctx.tx("Tagebuch", "Diary") });
      await ctx.open(`#page=${id}`);
      await loaded(page);
      await ctx.settle();
    },
    play: async (page, ctx) => {
      const today = page.getByRole("button", { name: rx(ctx.tx("Heute", "Today")) }).first();
      if (await today.isVisible().catch(() => false)) await clickOn(page, today, { pause: 700 });
      await documentReady(page);
      await reveal(page, page.locator(".page-content .ProseMirror").first(), 90);
      await clickOn(page, editor(page), { dy: 0.9, pause: 200 });
      await page.keyboard.press("Control+End");
      await typeText(page, ctx.tx("Morgens joggen, dann Workshop mit dem Team. ", "Morning run, then a workshop with the team. "));
      await page.keyboard.press("Enter");
      await typeText(page, ctx.tx("Dankbar für: die Hilfe von Ben", "Grateful for: Ben's help"));
      await pause(page, 500);
      await ctx.still();
    },
  },
  // ---- Planning & team
  {
    id: "tasks",
    shows: "My tasks: due today and this week; one is ticked off.",
    prepare: async (page, ctx) => {
      const task = (text: string, due: string) => `<li data-type="taskItem" data-checked="false" data-due="${due}"><p>${text}</p></li>`;
      await ctx.fixture({
        title: ctx.tx("Wochenplanung", "Weekly planning"),
        html: `<ul data-type="taskList">${[
          task(ctx.tx("Angebot an die Agentur schicken", "Send the quote to the agency"), "2026-10-14"),
          task(ctx.tx("Raum für den Workshop buchen", "Book a room for the workshop"), "2026-10-15"),
          task(ctx.tx("Präsentation für Freitag vorbereiten", "Prepare the presentation for Friday"), "2026-10-16"),
          task(ctx.tx("Quartalsbericht abgeben", "Hand in the quarterly report"), "2026-10-20"),
        ].join("")}</ul>`,
      });
      await ctx.open("#tasks");
      await page.getByText(ctx.tx("Raum für den Workshop buchen", "Book a room for the workshop")).first().waitFor();
      await ctx.settle();
      await reveal(page, page.getByRole("button", { name: rx(ctx.tx("Filter", "Filters")) }).first(), 12);
    },
    play: async (page, ctx) => {
      const row = page.locator("li, .task-row, [role='listitem']").filter({ hasText: ctx.tx("Raum für den Workshop buchen", "Book a room for the workshop") }).last();
      await glideTo(page, row.getByRole("checkbox").first(), { ms: 600 });
      await ctx.still();
      await clickOn(page, row.getByRole("checkbox").first(), { pause: 1300 });
    },
  },
  {
    id: "meetings",
    shows: "A meeting with its summary and tasks; the transcript tab.",
    prepare: async (page, ctx) => {
      const meetingId = "0d000000-0000-4000-8000-000000000837";
      const date = "2026-10-15";
      const status = {
        id: meetingId,
        status: "done",
        error: null,
        durationMs: 1712000,
        sessions: [{ n: 1, offsetMs: 0, durationMs: 1712000, state: "done", by: ctx.ids.userId, byName: "Mara Lindqvist" }],
        audio: [],
        audioUntil: null,
        summarizedAt: Date.parse("2026-10-15T09:00:00+02:00"),
        consentRequired: false,
        transcription: true,
      };
      // The meeting's status and settings come from here (no
      // transcription service): what the block shows after processing.
      await page.route(`**/api/meetings/${meetingId}`, (r) => r.fulfill({ json: status }));
      await page.route("**/api/meetings/settings?*", (r) => r.fulfill({ json: { consentRequired: false, consentText: "", defaultConsentText: "", transcription: true } }));
      await page.route("**/api/meetings/events?*", (r) => r.fulfill({ json: { events: [] } }));
      const seg = (sid: string, start: number, speaker: string, text: string) =>
        `<p data-segment="${sid}" data-start="${start}" data-end="${start + 9}" data-speaker="${speaker}" data-track="me" data-session="1">${text}</p>`;
      const html =
        `<div data-meeting="${meetingId}" data-meeting-title="${ctx.tx("Wochentermin Produkt", "Weekly product meeting")}" data-meeting-date="${date}" data-meeting-attendees='[{"name":"Lena"},{"name":"Ben"}]' data-meeting-instructions="auto" class="meeting-block"><p class="meeting-title">${ctx.tx("Wochentermin Produkt", "Weekly product meeting")}</p><div class="meeting-parts">` +
        `<div data-meeting-part="summary"><h3>${ctx.tx("Zusammenfassung", "Summary")}</h3><p>${ctx.tx("Das Release kommt am 20. Oktober; die mobile Navigation geht vorher in den Test.", "The release ships on 20 October; the mobile navigation goes into testing before.")} <sup data-meeting-cite="s2" data-n="1">①</sup></p><h3>${ctx.tx("Aufgaben", "Tasks")}</h3><ul><li><p>${ctx.tx("Ben: Testplan bis Freitag", "Ben: test plan by Friday")} <sup data-meeting-cite="s3" data-n="2">②</sup></p></li><li><p>${ctx.tx("Lena: Release-Notiz schreiben", "Lena: write the release note")} <sup data-meeting-cite="s4" data-n="3">③</sup></p></li></ul></div>` +
        `<div data-meeting-part="agenda"><p>${ctx.tx("Release, Tests", "Release, tests")}</p></div><div data-meeting-part="transcript">` +
        seg("s1", 4, "Mara", ctx.tx("Guten Morgen! Heute geht es ums Release.", "Good morning! Today it's about the release.")) +
        seg("s2", 15, "Lena", ctx.tx("Wir bleiben beim 20. Oktober, die Navigation testen wir vorher.", "We stick to 20 October, we test the navigation before.")) +
        seg("s3", 31, "Ben", ctx.tx("Den Testplan schicke ich bis Freitag.", "I'll send the test plan by Friday.")) +
        seg("s4", 44, "Lena", ctx.tx("Und ich schreibe die Release-Notiz.", "And I'll write the release note.")) +
        `</div></div></div><p></p>`;
      const id = await ctx.fixture({ title: ctx.tx("Wochentermin Produkt", "Weekly product meeting"), html });
      await ctx.open(`#page=${id}`);
      await documentReady(page);
      await page.locator(".meeting-block .meeting-head").first().waitFor();
      await ctx.settle();
      await reveal(page, page.locator(".meeting-block").first(), 12);
    },
    play: async (page, ctx) => {
      const block = page.locator(".meeting-block").first();
      await glideTo(page, block.locator(".meeting-tabs").first(), { ms: 500, dy: 3 });
      await pause(page, 500);
      await ctx.still();
      await clickOn(page, block.getByRole("tab", { name: ctx.tx("Transkript", "Transcript") }), { pause: 1100 });
      await clickOn(page, block.getByRole("tab", { name: ctx.tx("Zusammenfassung", "Summary") }), { pause: 600 });
    },
  },
  {
    id: "comments",
    shows: "A passage gets a comment, which is sent.",
    prepare: async (page, ctx) => {
      const id = await ctx.fixture({
        title: ctx.tx("Pressemitteilung", "Press release"),
        html: ctx.tx(
          "<h2>Flowplan 1.0 ist da</h2><p>Ab heute können Teams ihre Notizen, Projekte und Lernkarten an einem Ort verwalten.</p><p>Die neue Version erscheint am 20. Oktober für alle.</p>",
          "<h2>Flowplan 1.0 is here</h2><p>From today teams can keep their notes, projects and flashcards in one place.</p><p>The new version comes out on 20 October for everyone.</p>",
        ),
      });
      await ctx.open(`#page=${id}`);
      await documentReady(page);
      await reveal(page, page.locator(".page-content .ProseMirror > *").first(), 70);
    },
    play: async (page, ctx) => {
      const passage = editor(page).getByText(ctx.tx("Die neue Version erscheint am 20. Oktober für alle.", "The new version comes out on 20 October for everyone."), { exact: true });
      await clickOn(page, page.getByRole("button", { name: rx(ctx.tx("Textkommentare (", "Text comments (")) }).first(), { pause: 400 });
      const at = await glideTo(page, passage, { dx: 0.3 });
      await page.mouse.click(at.x, at.y, { clickCount: 3 });
      await pause(page, 400);
      await clickOn(page, button(page, ctx.tx("Neuer Textkommentar", "New text comment")), { pause: 300 });
      await page.getByLabel(ctx.tx("Kommentar zur Textstelle", "Comment on the passage"), { exact: true }).focus();
      await typeText(page, ctx.tx("Passt der Termin noch zur Messe?", "Does the date still work with the fair?"), 30);
      await ctx.still();
      await clickOn(page, button(page, ctx.tx("Kommentar senden", "Send comment")), { pause: 700 });
    },
  },
  // Chat (#951): its pictures are still pending (lib/feature-media.ts
  // MEDIA_PENDING) – this demo makes them with
  // `npm run feature-media -- --only chat`, then "chat" leaves that list.
  {
    id: "chat",
    shows: "A message with a mention goes to the space's General channel and gets a reaction.",
    prepare: async (page, ctx) => {
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["chat"] });
      const list = await (await ctx.api.get(`/api/chat/channels?workspace=${ctx.ids.workspaceId}`)).json();
      const general = list.channels.find((c: { general: boolean; spaceId: string }) => c.general && c.spaceId === ctx.ids.spaceId);
      await ctx.command({ action: "chat.send", channelId: general.id, text: ctx.tx("Die Roadmap für Oktober steht – Feedback bis Freitag?", "The roadmap for October is ready – feedback by Friday?") });
      await ctx.open(`#chat/${general.id}`);
      await page.locator("[data-chat-message]").first().waitFor();
    },
    play: async (page, ctx) => {
      const field = page.getByRole("combobox", { name: rx(ctx.tx("Nachricht an #", "Message #")) });
      await clickOn(page, field, { pause: 300 });
      await typeText(page, ctx.tx("Sieht gut aus, ich schaue heute drauf! ", "Looks good, I'll have a look today! "), 30);
      await ctx.still();
      await page.keyboard.press("Enter");
      await pause(page, 600);
      const first = page.locator("[data-chat-message]").first();
      await first.hover();
      await clickOn(page, button(first, ctx.tx("Reagieren", "React")), { pause: 300 });
      await clickOn(page, button(first, ctx.tx("Mit 👍 reagieren", "React with 👍")), { pause: 800 });
    },
  },
  {
    id: "calls",
    shows: "A call starts on a whiteboard and docks beside it; a hand goes up, a reaction rises.",
    prepare: async (page, ctx) => {
      // Calls are off until the workspace switches them on (#952).
      await ctx.command({ action: "workspace.modules", workspaceId: ctx.ids.workspaceId, turnOn: ["calls"] });
      const id = await ctx.fixture({ kind: "whiteboard", title: ctx.tx("Retro Sprint 14", "Sprint 14 retro") });
      await ctx.open(`#page=${id}`);
      await page.locator(".wb-canvas").first().waitFor({ timeout: 20_000 });
      await loaded(page);
      await button(page, ctx.tx("Anruf starten", "Start a call")).waitFor({ timeout: 20_000 });
    },
    play: async (page, ctx) => {
      await clickOn(page, button(page, ctx.tx("Anruf starten", "Start a call")), { pause: 900 });
      const panel = page.locator(".side-panel-call");
      await panel.locator(".call-tile").first().waitFor({ timeout: 20_000 });
      await clickOn(page, button(panel, ctx.tx("Hand heben", "Raise hand")), { pause: 500 });
      await clickOn(page, button(panel, ctx.tx("Reagieren", "React")), { pause: 300 });
      await clickOn(page, panel.locator(".call-reaction").nth(4), { pause: 500 });
      await ctx.still();
      await pause(page, 900);
    },
  },
  {
    id: "calendar",
    shows: "A calendar view of a database and its iCal subscription.",
    prepare: async (page, ctx) => {
      const views = [{ id: "calendar", name: ctx.tx("Kalender", "Calendar"), type: "calendar", filters: [], sorts: [], dateField: "date", default: true }];
      const { id } = await database(ctx, ctx.tx("Redaktionsplan", "Editorial calendar"), projectFields(ctx), projectRows(ctx), views);
      await ctx.open(`#page=${id}`);
      await loaded(page);
      await ctx.settle();
      await reveal(page, button(page, ctx.tx("Abonnieren", "Subscribe")).first(), 10);
    },
    play: async (page, ctx) => {
      await pause(page, 500);
      await ctx.still();
      await clickOn(page, button(page, ctx.tx("Abonnieren", "Subscribe")).first(), { pause: 1100 });
      await clickOn(page, page.getByRole("dialog").last().getByRole("button").filter({ hasText: ctx.tx("Link erzeugen", "Create link") }).first(), { pause: 1200 });
    },
  },
  {
    id: "timetracking",
    shows: "A record's stopwatch runs; time is added by hand.",
    clockRuns: true,
    prepare: async (page, ctx) => {
      const { id, rowIds } = await database(
        ctx,
        ctx.tx("Aufträge", "Jobs"),
        [
          { id: "title", name: "Name", type: "text" },
          { id: "est", name: ctx.tx("Schätzung", "Estimate"), type: "number" },
          { id: "spent", name: ctx.tx("Aufwand", "Time spent"), type: "time", estimateField: "est" },
        ],
        [{ title: ctx.tx("Logo überarbeiten", "Rework the logo"), est: 3 }],
      );
      await ctx.open(`#page=${id}&row=${rowIds[0]}`);
      const time = page.getByRole("region", { name: ctx.tx("Aufwand", "Time spent") });
      await time.waitFor();
      await ctx.settle();
      await time.evaluate((el) => el.scrollIntoView({ block: "center" }));
      // The stopwatch counts from the server's start time: the browser's
      // running clock at the server's.
      await page.clock.setSystemTime(ctx.serverNow());
    },
    play: async (page, ctx) => {
      const time = page.getByRole("region", { name: ctx.tx("Aufwand", "Time spent") });
      await clickOn(page, time.getByRole("button", { name: "Start" }), { pause: 900 });
      await page.clock.fastForward("12:00");
      await pause(page, 900);
      await ctx.still();
      await clickOn(page, time.getByRole("button", { name: rx(ctx.tx("Stopp", "Stop")) }), { pause: 300 });
      await clickOn(page, time.getByLabel(rx(ctx.tx("Dauer", "Duration"))), { pause: 150 });
      await typeText(page, "1:30");
      await clickOn(page, time.getByRole("button", { name: ctx.tx("Nachtragen", "Add") }), { pause: 700 });
    },
  },
  // ---- Learning
  {
    id: "flashcards",
    shows: "A deck in the study view: start, show the answer, rate it Good.",
    prepare: async (page, ctx) => {
      const id = await studyDeck(ctx, ctx.tx("Spanisch A1", "Spanish A1"), [
        ["¿Dónde está la estación?", ctx.tx("Wo ist der Bahnhof?", "Where is the station?")],
        ["la ventana", ctx.tx("das Fenster", "the window")],
        ["el perro", ctx.tx("der Hund", "the dog")],
      ]);
      await ctx.open(`#page=${id}`);
      await button(page, ctx.tx("Lernen starten", "Start studying")).waitFor();
    },
    play: async (page, ctx) => {
      await clickOn(page, button(page, ctx.tx("Lernen starten", "Start studying")), { pause: 700 });
      await clickOn(page, page.getByRole("button", { name: rx(ctx.tx("Antwort zeigen", "Show answer")) }), { pause: 300 });
      await page.locator(".study-ratings").waitFor();
      await pause(page, 500);
      await ctx.still();
      await clickOn(page, page.locator(".study-rate.rating-3"), { pause: 900 });
    },
  },
  // ---- Sharing & extending
  {
    id: "publishing",
    shows: "The share dialog publishes a page; the public page opens.",
    prepare: async (page, ctx) => {
      const id = await ctx.fixture({
        title: ctx.tx("Öffnungszeiten & Anfahrt", "Opening hours & directions"),
        html: ctx.tx(
          "<h2>Wir sind für dich da</h2><p>Montag bis Freitag 9–18 Uhr, samstags 10–14 Uhr.</p><ul><li><p>Mit der S-Bahn bis Hauptbahnhof, dann 5 Minuten zu Fuß</p></li><li><p>Parkplätze im Hof</p></li></ul>",
          "<h2>We are here for you</h2><p>Monday to Friday 9 am–6 pm, Saturdays 10 am–2 pm.</p><ul><li><p>By train to the main station, then a 5-minute walk</p></li><li><p>Parking in the courtyard</p></li></ul>",
        ),
      });
      ctx.state.pageId = id;
      await ctx.open(`#page=${id}`);
      await documentReady(page);
      await reveal(page, page.locator(".page-content .ProseMirror > *").first(), 70);
    },
    play: async (page, ctx) => {
      const id = ctx.state.pageId as string;
      await clickOn(page, button(page, ctx.tx("Teilen", "Share")).first(), { pause: 600 });
      const dialog = page.getByRole("dialog").last();
      await clickOn(page, dialog.getByRole("tab", { name: "Web" }).or(button(dialog, "Web")).first(), { pause: 500 });
      await clickOn(page, dialog.getByRole("switch", { name: rx(ctx.tx("Im Web veröffentlichen", "Publish on the web")) }).or(dialog.getByLabel(rx(ctx.tx("Im Web veröffentlichen", "Publish on the web")))).first(), { pause: 900 });
      const token = (await readPage(ctx, id)).page.public_token as string;
      await page.goto(`${ctx.origin}/share/${token}`);
      await ctx.settle();
      await pause(page, 900);
      await ctx.still();
    },
  },
  {
    id: "workflows",
    shows: "A workflow graph runs as a dry run, step by step.",
    prepare: async (page, ctx) => {
      const notes = await ctx.fixture({ title: ctx.tx("Wochenrückblick", "Weekly review"), html: `<p>${ctx.tx("Was diese Woche geschafft wurde:", "What got done this week:")}</p>` });
      const id = await ctx.fixture({ kind: "workflow", title: ctx.tx("Freitags-Rückblick", "Friday review") });
      const node = (nid: string, type: string, label: string, x: number, y: number, config: Record<string, unknown>) => ({ id: nid, type, typeVersion: 1, label, note: "", position: { x, y }, disabled: false, config });
      await ctx.command({
        action: "workflow.draft",
        pageId: id,
        graph: {
          nodes: [
            node("n_start01", "trigger.manual", ctx.tx("Per Knopf starten", "Start with a button"), 0, 0, {}),
            node("n_append1", "action.page.append", ctx.tx("Im Rückblick eintragen", "Add to the review"), 300, 0, { page: notes, blocks: [{ type: "bullet", text: ctx.tx("Rückblick gestartet von {{n_start01.startedBy.name}}", "Review started by {{n_start01.startedBy.name}}") }], noDuplicate: false }),
            node("n_notify1", "notify.person", ctx.tx("Team benachrichtigen", "Notify the team"), 600, 0, {
              to: [ctx.ids.userId],
              title: ctx.tx("Wochenrückblick ist bereit", "The weekly review is ready"),
              message: ctx.tx("Bitte bis 16 Uhr ergänzen.", "Please add to it by 4 pm."),
              link: "none",
              channels: ["inbox"],
              kind: "workflow",
            }),
          ],
          edges: [
            { id: "e_1", from: { node: "n_start01", port: "out" }, to: { node: "n_append1", port: "in" } },
            { id: "e_2", from: { node: "n_append1", port: "out" }, to: { node: "n_notify1", port: "in" } },
          ],
        },
      });
      await ctx.open(`#page=${id}`);
      await loaded(page);
      await button(page, ctx.tx("Probelauf", "Dry run")).first().waitFor();
      await ctx.settle();
      await reveal(page, button(page, ctx.tx("Probelauf", "Dry run")).first(), 8);
    },
    play: async (page, ctx) => {
      await clickOn(page, button(page, ctx.tx("Probelauf", "Dry run")).first(), { pause: 600 });
      const dialog = page.getByRole("dialog").last();
      await clickOn(page, button(dialog, ctx.tx("Probelauf starten", "Start the dry run")), { pause: 900 });
      // Down to the graph, every step marked as it ran.
      await page.getByText(ctx.tx("Team benachrichtigen", "Notify the team")).first().evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
      await pause(page, 1000);
      await ctx.still();
    },
  },
  {
    id: "marketplace",
    shows: "A template from the marketplace is taken over into the workspace.",
    prepare: async (page, ctx) => {
      // A real package of a template page, built by this server as the
      // marketplace would deliver it (`.flowplan-template`).
      const source = await ctx.fixture({
        title: ctx.tx("Besprechungsnotiz", "Meeting notes"),
        html: ctx.tx(
          "<h2>Teilnehmende</h2><p></p><h2>Agenda</h2><ol><li><p></p></li></ol><h2>Entscheidungen</h2><p></p><h2>Aufgaben</h2><ul data-type=\"taskList\"><li data-type=\"taskItem\" data-checked=\"false\"><p></p></li></ul>",
          "<h2>Attendees</h2><p></p><h2>Agenda</h2><ol><li><p></p></li></ol><h2>Decisions</h2><p></p><h2>Tasks</h2><ul data-type=\"taskList\"><li data-type=\"taskItem\" data-checked=\"false\"><p></p></li></ul>",
        ),
      });
      const meta = {
        titles: { de: "Besprechungsnotiz", en: "Meeting notes" },
        summary: { de: "Teilnehmende, Agenda, Entscheidungen und Aufgaben auf einer Seite.", en: "Attendees, agenda, decisions and tasks on one page." },
        category: "meetings",
        tags: [],
        language: ctx.lang,
      };
      const template = await ctx.command({ action: "template.save", pageId: source, name: ctx.tx("Besprechungsnotiz", "Meeting notes"), category: "meetings" });
      const response = await ctx.api.post("/api/marketplace/package", {
        headers: { origin: ctx.origin, "Idempotency-Key": crypto.randomUUID() },
        multipart: { kind: "document", workspaceId: ctx.ids.workspaceId, id: template.id, meta: JSON.stringify(meta) },
      });
      await ctx.command({ action: "template.delete", id: template.id, templateId: template.id }).catch(() => {});
      if (!response.ok()) throw new Error(`package: ${response.status()} ${await response.text()}`);
      ctx.state.package = Buffer.from(await response.body());
      await ctx.open("#settings/data");
      await page.getByLabel(rx(ctx.tx("Vorlage aus Datei importieren", "Import template from file"))).first().waitFor({ state: "attached" });
    },
    play: async (page, ctx) => {
      const pkg = ctx.state.package as Buffer;
      await glideTo(page, page.getByText(rx(ctx.tx("Vorlage aus Datei importieren", "Import template from file"))).first(), { ms: 500 });
      await pause(page, 300);
      await page.getByLabel(rx(ctx.tx("Vorlage aus Datei importieren", "Import template from file"))).first().setInputFiles({ name: ctx.tx("besprechungsnotiz.flowplan-template", "meeting-notes.flowplan-template"), mimeType: "application/zip", buffer: pkg });
      const dialog = page.getByRole("dialog", { name: ctx.tx("Vorlage übernehmen", "Take over template") });
      await dialog.getByRole("heading").first().waitFor();
      await pause(page, 800);
      await ctx.still();
      await clickOn(page, button(dialog, ctx.tx("Übernehmen", "Take over")), { pause: 1200 });
    },
  },
  {
    id: "ai",
    shows: "Ask AI answers from the workspace's pages, with its source.",
    prepare: async (page, ctx) => {
      await ctx.command({ action: "admin.ai", settings: { enabled: true, provider: { kind: "openai", baseUrl: ctx.ai.base, model: "demo-model", embeddingModel: "" } } });
      await ctx.command({ action: "ai.settings", enabled: true });
      const trip = await ctx.fixture({
        title: ctx.tx("Betriebsausflug", "Team outing"),
        html: ctx.tx(
          "<p>Der Betriebsausflug ist am 12. Juni in Hamburg. Treffpunkt: Hauptbahnhof, 9 Uhr.</p>",
          "<p>The team outing is on 12 June in Hamburg. Meeting point: the main station, 9 am.</p>",
        ),
      });
      void trip;
      ctx.ai.answer(
        ctx
          .tx("Der Betriebsausflug ist am **12. Juni** in Hamburg [1]. Treffpunkt ist der Hauptbahnhof um 9 Uhr [1].", "The team outing is on **12 June** in Hamburg [1]. You meet at the main station at 9 am [1].")
          .split(/(?<= )/),
      );
      const notes = await ctx.fixture({ title: ctx.tx("Notizen", "Notes"), html: `<p>${ctx.tx("Was steht diese Woche an?", "What is on this week?")}</p>` });
      await ctx.open(`#page=${notes}`);
      await documentReady(page);
    },
    play: async (page, ctx) => {
      await page.keyboard.press("Control+Alt+KeyA");
      const panel = page.getByRole("complementary", { name: ctx.tx("KI fragen", "Ask AI") });
      await panel.waitFor();
      const field = panel.getByLabel(ctx.tx("Deine Frage", "Your question"));
      await clickOn(page, field, { pause: 150 });
      await typeText(page, ctx.tx("Wann ist der Betriebsausflug?", "When is the team outing?"), 32);
      await page.keyboard.press("Enter");
      await panel.locator(".ai-ask-answer").last().getByText(ctx.tx("9 Uhr", "9 am")).first().waitFor({ timeout: 20_000 });
      await pause(page, 700);
      await ctx.still();
    },
  },
];
