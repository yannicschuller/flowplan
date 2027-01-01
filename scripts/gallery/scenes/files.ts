import type { Page } from "@playwright/test";
import * as Y from "yjs";
import type { SinceVisit, Reader } from "../../../components/page-activity";
import type { DuplicateGroup } from "../../../lib/file-duplicates";
import type { MediaItem } from "../../../lib/media-library";
import { openList } from "../../../lib/offline-lists";
import type { QueuedChange } from "../../../lib/offline-queue";
import { compareParagraphs } from "../../../lib/text-diff";
import { FIXED_TIME } from "../../../tests/visual/shared";
import { button, dialog, documentReady, editor, menu, waitDialog } from "../helpers";
import type { Scene, SceneContext } from "../types";

// Media, file viewers, page history and what waits offline.
// A part of SCENES (scripts/gallery/scenes.ts), written the same way.

const HOUR = 3_600_000;
// Scenes that load an editor and then a viewer or dialog on demand: on a busy
// machine one alone takes longer than a step otherwise may (10 s). The limits
// only end what hangs, nothing waits for them.
const MANY_STEPS = 120_000;
const patient = (page: Page) => page.setDefaultTimeout(60_000);
// The mouse off the button it clicked last: hovered, a button that is on
// looks like one that is off.
const pointerAway = (page: Page) => page.mouse.move(5, 5);
// No "Related pages" below the text: they would be the same page of the other
// variants, and more of them with every scene that ran before.
const noRelatedPages = (page: Page) => page.route("**/api/related?*", (route) => route.fulfill({ json: { items: [], semantic: false } }));
const uuid = (n: number) => `00000000-0000-4000-8000-0000009470${String(n).padStart(2, "0")}`;

// ---------------------------------------------------------------- pictures

// Small landscapes and a plan, drawn as SVG and turned into real pictures.
const LANDSCAPES = {
  harbour: `<defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="#2f4a78"/><stop offset=".6" stop-color="#e9967a"/><stop offset="1" stop-color="#ffd9a0"/></linearGradient><linearGradient id="w" x2="0" y2="1"><stop stop-color="#d98d78"/><stop offset="1" stop-color="#1f3557"/></linearGradient></defs>
    <rect width="1600" height="1000" fill="url(#s)"/><circle cx="1090" cy="560" r="70" fill="#fff0c8"/>
    <path d="M0 610 L220 500 L420 580 L700 470 L980 600 L1300 520 L1600 610 V640 H0Z" fill="#4a5a80"/><rect y="630" width="1600" height="370" fill="url(#w)"/>
    <path d="M1040 660h100M1020 700h140M1050 745h80M1000 800h180" stroke="#ffe7bd" stroke-width="10" stroke-linecap="round" opacity=".7"/>
    <g fill="#1b2438"><path d="M240 760h360l-50 90H300Z"/><path d="M405 420h14v340h-14z"/><path d="M430 450 L560 730 H430Z" fill="#f4efe6"/><path d="M395 480 L290 730 H395Z" fill="#c8553d"/></g>
    <g fill="#26324c"><path d="M900 730h210l-32 52H932Z"/><path d="M990 560h9v170h-9z"/><path d="M1006 580 L1080 712 H1006Z" fill="#e8e2d6"/></g>`,
  hut: `<rect width="1600" height="1000" fill="#a9cfea"/><path d="M0 640 L330 210 L560 480 L820 130 L1180 560 L1350 380 L1600 640 V1000 H0Z" fill="#6f86a3"/>
    <path d="M330 210 L430 328 L340 310 L270 335 L250 314Z M820 130 L960 297 L850 270 L760 310 L700 292Z" fill="#fbfdff"/>
    <path d="M0 700 Q400 560 800 690 T1600 640 V1000 H0Z" fill="#6c9a5b"/><path d="M0 830 Q500 700 1000 830 T1600 800 V1000 H0Z" fill="#4f7d47"/>
    <path d="M980 610h260v150H980Z" fill="#7a4a2f"/><path d="M940 620 L1110 500 L1280 620Z" fill="#43302a"/><path d="M1085 670h55v90h-55z" fill="#2f211c"/><path d="M1010 655h45v42h-45zM1168 655h45v42h-45z" fill="#ffe08a"/>`,
  lighthouse: `<rect width="1600" height="1000" fill="#cfe3ea"/><rect y="620" width="1600" height="380" fill="#3f7f95"/><path d="M0 700h260M420 760h300M1250 720h260M1100 850h340" stroke="#a7d0dc" stroke-width="8" stroke-linecap="round"/>
    <path d="M620 1000 Q700 700 900 690 T1200 1000Z" fill="#5b5248"/><path d="M850 690 L870 280 H950 L970 690Z" fill="#fbfbf8"/><path d="M864 400h92l6 90H858ZM853 590h114l4 90H849Z" fill="#c23b30"/>
    <path d="M858 225h104v60H858Z" fill="#ffe27a"/><path d="M846 225 L910 165 L974 225Z" fill="#9c2c25"/><path d="M846 280h128v14H846Z" fill="#2c2c2c"/>`,
  plan: `<rect width="1600" height="1000" fill="#fcfbf7"/><g fill="none" stroke="#2b3444" stroke-width="16"><path d="M180 150H1420V850H180Z"/><path d="M820 150V430M820 560V850M180 560H480M620 560H820M1120 560H1420M820 560H980"/></g>
    <g stroke="#5b8bc9" stroke-width="16"><path d="M360 150H620M1020 150H1240M1420 640V780"/></g><g fill="#eadfcb" stroke="#a58d63" stroke-width="5"><rect x="230" y="210" width="240" height="110" rx="14"/><rect x="560" y="330" width="150" height="110" rx="10"/><rect x="1010" y="230" width="220" height="260" rx="14"/><rect x="230" y="640" width="330" height="80"/></g>
    <g font-family="sans-serif" font-size="42" fill="#2b3444"><text x="330" y="480">Living room</text><text x="1040" y="540">Bedroom</text><text x="330" y="800">Kitchen</text><text x="1050" y="730">Bath</text></g>`,
};
type Landscape = keyof typeof LANDSCAPES;
const drawn = new Map<Landscape, Promise<Buffer>>();
function picture(name: Landscape): Promise<Buffer> {
  const known = drawn.get(name);
  if (known) return known;
  const made = (async () => {
    const { default: sharp } = await import("sharp");
    return await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000">${LANDSCAPES[name]}</svg>`)).jpeg({ quality: 88 }).toBuffer();
  })();
  drawn.set(name, made);
  return made;
}

async function upload(ctx: SceneContext, pageId: string, name: string, mimeType: string, buffer: Buffer) {
  const response = await ctx.api.post("/api/upload", { headers: { origin: ctx.origin }, multipart: { pageId, file: { name, mimeType, buffer } } });
  if (!response.ok()) throw new Error(`upload ${name}: ${response.status()} ${(await response.text()).slice(0, 200)}`);
  return (await response.json()) as { id: string; url: string };
}
// The document's text from here on, as if someone had rewritten it.
async function rewrite(ctx: SceneContext, pageId: string, html: string) {
  const { htmlState } = await import("../../../lib/document-server");
  const { generation, state } = await (await ctx.api.get(`/api/pages/${pageId}`)).json();
  const doc = new Y.Doc();
  if (state) Y.applyUpdate(doc, Buffer.from(state, "base64"));
  const next = new Y.Doc();
  Y.applyUpdate(next, htmlState(html));
  const before = Y.encodeStateVector(doc);
  const text = doc.getXmlFragment("default");
  doc.transact(() => {
    text.delete(0, text.length);
    text.insert(0, next.getXmlFragment("default").toArray().map((node) => node.clone() as Y.XmlElement));
  });
  await ctx.command({ action: "document.sync", pageId, generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
}
async function openDocument(page: Page, ctx: SceneContext, id: string) {
  patient(page);
  await noRelatedPages(page);
  await ctx.open(`#page=${id}`);
  await editor(page).waitFor();
  await documentReady(page);
}
// A document of its own with files in it: `html` gets their addresses.
async function documentWithFiles(page: Page, ctx: SceneContext, title: string, files: { name: string; mime?: string; buffer: Buffer }[], html: (url: (name: string) => string) => string) {
  const id = await ctx.fixture({ title });
  const urls = new Map<string, string>();
  for (const file of files) urls.set(file.name, (await upload(ctx, id, file.name, file.mime ?? "application/octet-stream", file.buffer)).url);
  await rewrite(ctx, id, html((name) => urls.get(name)!));
  await openDocument(page, ctx, id);
  return id;
}
// A page's answer (GET /api/pages/<id>), changed on its way to the app.
async function withPage(page: Page, pageId: string, patch: (data: any) => Record<string, unknown>) {
  await page.route(
    (url) => url.pathname === `/api/pages/${pageId}`,
    async (route) => {
      const headers = { ...route.request().headers() };
      delete headers["if-none-match"];
      const response = await route.fetch({ headers });
      if (!response.ok()) return route.fulfill({ response });
      const data = await response.json();
      await route.fulfill({ response, json: { ...data, ...patch(data) } });
    },
  );
}

// ------------------------------------------------------------ media library

// The media library with files of its own, the same in every run: what other
// scenes upload does not show, and no file is dated the day of the run.
const FILES: [name: string, place: string, date: string, kb: number, picture: Landscape | null][] = [
  ["Harbour at dawn.jpg", "A week on the island", "2026-09-21", 2310, "harbour"],
  ["Mountain hut.jpg", "Hiking in the Dolomites", "2026-08-14", 1870, "hut"],
  ["Lighthouse.jpg", "A week on the island", "2026-09-22", 1540, "lighthouse"],
  ["Floor plan.png", "New flat", "2026-07-02", 420, "plan"],
  ["Lease 2026.pdf", "New flat", "2026-07-03", 268, null],
  ["Packing list.docx", "Hiking in the Dolomites", "2026-08-10", 38, null],
  ["IMG_2041.jpg", "Photo competition", "2026-10-02", 2310, "harbour"],
  ["Lease 2026 (1).pdf", "Insurance", "2026-08-19", 268, null],
  ["Team photo in front of the new building.jpg", "Press kit", "2026-06-11", 3120, "hut"],
  ["Team photo.jpg", "Company history", "2026-06-15", 3120, "hut"],
  ["Invoice.pdf", "Bookkeeping 2025", "2026-01-12", 91, null],
  ["Invoice.pdf", "Bookkeeping 2026", "2026-02-12", 91, null],
];
const mediaItem = (n: number): MediaItem => {
  const [name, pageTitle, date, kb, shown] = FILES[n];
  return {
    id: uuid(n), name, mime: shown ? "image/jpeg" : name.endsWith(".pdf") ? "application/pdf" : "application/octet-stream", size: kb * 1024, created_at: `${date} 09:30:00`,
    url: `/api/files/${uuid(n)}`, pageId: uuid(50 + n), pageTitle, kind: shown ? "image" : name.endsWith(".pdf") ? "pdf" : "other", unused: false, canDelete: true, canRename: true,
  };
};
const DUPLICATES: DuplicateGroup[] = [
  { key: "harbour", files: [mediaItem(0), mediaItem(6)], canMerge: true, keepId: uuid(0) },
  { key: "lease", files: [mediaItem(4), mediaItem(7)], canMerge: true, annotated: [uuid(4)], keepId: uuid(4) },
  {
    key: "team", files: [mediaItem(8), mediaItem(9)], canMerge: false,
    blockers: [{ pageId: uuid(58), title: "Press kit", reason: "locked" }, { reason: "unreadable" }],
  },
];
async function mediaLibrary(page: Page) {
  patient(page);
  await page.route((url) => url.pathname === "/api/media", (route) => {
    const q = new URL(route.request().url()).searchParams.get("q") ?? "";
    const items = FILES.map((_, n) => mediaItem(n)).filter((item) => item.name.toLowerCase().includes(q.toLowerCase()));
    return route.fulfill({ json: { items, total: items.length, bytes: items.reduce((sum, item) => sum + item.size, 0), unused: 0, unusedDeletable: 0, duplicates: DUPLICATES.length } });
  });
  await page.route((url) => url.pathname === "/api/media/duplicates", (route) =>
    route.fulfill({ json: { exact: DUPLICATES, maybe: [{ key: "invoice", files: [mediaItem(10), mediaItem(11)] }], duplicates: 3, bytes: (2310 + 268 + 3120) * 1024, maybeCount: 1 } }));
  for (const [n, file] of FILES.entries())
    if (file[4]) {
      const body = await picture(file[4]);
      await page.route((url) => url.pathname.startsWith(`/api/files/${uuid(n)}`), (route) => route.fulfill({ contentType: "image/jpeg", body }));
    }
}
async function openDuplicates(page: Page, ctx: SceneContext) {
  await mediaLibrary(page);
  await ctx.open("#media");
  await page.getByRole("radio", { name: "Duplicates (3)" }).click();
  await page.getByRole("group", { name: "Harbour at dawn.jpg" }).waitFor();
}

// ------------------------------------------------------------------- files

// A shelf bracket, 60 × 70 × 80 mm: a back plate, a shelf plate towards the
// viewer and two ribs – convex outlines in depth and height, drawn out along
// the width.
function shelfBracket(): Buffer {
  type P = [number, number, number];
  const parts: { from: number; to: number; outline: [number, number][] }[] = [
    { from: 0, to: 60, outline: [[0, 0], [8, 0], [8, 80], [0, 80]] },
    { from: 0, to: 60, outline: [[8, 0], [70, 0], [70, 8], [8, 8]] },
    { from: 8, to: 14, outline: [[8, 8], [60, 8], [8, 68]] },
    { from: 46, to: 52, outline: [[8, 8], [60, 8], [8, 68]] },
  ];
  const triangles: [P, P, P][] = [];
  for (const { from, to, outline } of parts) {
    const at = (x: number, i: number): P => {
      const [depth, height] = outline[i % outline.length];
      return [x, 70 - depth, height];
    };
    for (let i = 1; i < outline.length - 1; i++) triangles.push([at(to, 0), at(to, i + 1), at(to, i)], [at(from, 0), at(from, i), at(from, i + 1)]);
    for (let i = 0; i < outline.length; i++) triangles.push([at(from, i), at(to, i + 1), at(from, i + 1)], [at(from, i), at(to, i), at(to, i + 1)]);
  }
  const stl = Buffer.alloc(84 + triangles.length * 50);
  stl.write("Shelf bracket", 0, "latin1");
  stl.writeUInt32LE(triangles.length, 80);
  triangles.forEach(([a, b, c], t) => {
    const u = b.map((v, i) => v - a[i]), v = c.map((w, i) => w - a[i]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const length = Math.hypot(...n);
    [...n.map((x) => x / length), ...a, ...b, ...c].forEach((value, i) => stl.writeFloatLE(value, 84 + t * 50 + i * 4));
  });
  return stl;
}
// The ground floor of a small house as a DXF drawing, in millimetres.
function groundFloor(): Buffer {
  type Pair = [number, string | number];
  const layers: [string, number][] = [["Walls", 7], ["Doors", 30], ["Windows", 5], ["Furniture", 8], ["Room names", 3], ["Dimensions", 1], ["Electrics", -6]];
  const entity = (type: string, layer: string, ...rest: Pair[]): Pair[] => [[0, type], [8, layer], ...rest];
  const line = (layer: string, x1: number, y1: number, x2: number, y2: number) => entity("LINE", layer, [10, x1], [20, y1], [11, x2], [21, y2]);
  const box = (layer: string, x: number, y: number, w: number, h: number) =>
    entity("LWPOLYLINE", layer, [90, 4], [70, 1], [10, x], [20, y], [10, x + w], [20, y], [10, x + w], [20, y + h], [10, x], [20, y + h]);
  const text = (layer: string, x: number, y: number, height: number, value: string) => entity("TEXT", layer, [10, x], [20, y], [40, height], [1, value]);
  const door = (x: number, y: number, from: number, r = 850) => {
    const end = (deg: number): [number, number] => [x + r * Math.cos((deg * Math.PI) / 180), y + r * Math.sin((deg * Math.PI) / 180)];
    return [...line("Doors", x, y, ...end(from)), ...entity("ARC", "Doors", [10, x], [20, y], [40, r], [50, from], [51, from + 90])];
  };
  const pairs: Pair[] = [
    [0, "SECTION"], [2, "HEADER"], [9, "$ACADVER"], [1, "AC1015"], [9, "$INSUNITS"], [70, 4], [0, "ENDSEC"],
    [0, "SECTION"], [2, "TABLES"], [0, "TABLE"], [2, "LAYER"], [70, layers.length],
    ...layers.flatMap(([name, color]): Pair[] => [[0, "LAYER"], [2, name], [70, 0], [62, color], [6, "CONTINUOUS"]]),
    [0, "ENDTAB"], [0, "ENDSEC"], [0, "SECTION"], [2, "ENTITIES"],
    ...box("Walls", 0, 0, 9600, 7200), ...box("Walls", 300, 300, 5200, 6600), ...box("Walls", 5650, 3300, 3650, 3600), ...box("Walls", 5650, 300, 1700, 2850), ...box("Walls", 7500, 300, 1800, 2850),
    ...line("Windows", 1200, 7050, 3600, 7050), ...line("Windows", 6400, 7050, 8400, 7050), ...line("Windows", 150, 1200, 150, 3000), ...line("Windows", 9450, 1100, 9450, 2100),
    ...door(5650, 4700, 0), ...door(5650, 1500, 0), ...door(8600, 3150, 180), ...door(3200, 300, 90, 950),
    ...box("Furniture", 700, 4700, 2300, 950), ...box("Furniture", 1100, 6000, 1500, 500), ...box("Furniture", 400, 400, 600, 2600), ...box("Furniture", 7200, 4700, 1600, 2000), ...box("Furniture", 7300, 6200, 650, 400), ...box("Furniture", 8050, 6200, 650, 400),
    ...entity("CIRCLE", "Furniture", [10, 3900], [20, 2100], [40, 650]), ...entity("CIRCLE", "Furniture", [10, 3900], [20, 3050], [40, 220]), ...entity("CIRCLE", "Furniture", [10, 3900], [20, 1150], [40, 220]),
    ...box("Furniture", 7600, 400, 800, 1000), ...entity("ELLIPSE", "Furniture", [10, 8950], [20, 700], [11, 0], [21, 280], [40, 0.7], [41, 0], [42, 6.283185307]),
    ...text("Room names", 3300, 5200, 260, "Living room"), ...text("Room names", 5900, 4000, 260, "Bedroom"), ...text("Room names", 5850, 2600, 220, "Hall"), ...text("Room names", 7650, 1750, 220, "Bath"), ...text("Room names", 1200, 1400, 260, "Kitchen"),
    ...line("Dimensions", 0, -500, 9600, -500), ...line("Dimensions", 0, -650, 0, -350), ...line("Dimensions", 9600, -650, 9600, -350), ...text("Dimensions", 4300, -420, 240, "9600"),
    ...line("Electrics", 400, 6500, 5000, 6500),
    [0, "ENDSEC"], [0, "EOF"],
  ];
  return Buffer.from(`${pairs.map(([code, value]) => `${String(code).padStart(3)}\n${value}`).join("\n")}\n`);
}
// A report as a program exports it: one HTML file, a script draws the bars.
const ENERGY_REPORT = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Energy report</title><style>
body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#1d2736;background:#f4f6f3}main{max-width:820px;margin:0 auto;padding:36px 24px}h1{margin:0 0 4px;font-size:30px}p.sub{margin:0 0 24px;color:#5a6675}
.cards{display:flex;flex-wrap:wrap;gap:14px;margin-bottom:26px}.cards div{flex:1 1 150px;background:#fff;border:1px solid #dde3da;border-radius:10px;padding:14px 16px}.cards b{display:block;font-size:24px;color:#2c6e49}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #dde3da}th,td{padding:9px 14px;text-align:right;border-bottom:1px solid #e8ece6}th:first-child,td:first-child{text-align:left}
#chart{display:flex;align-items:flex-end;gap:14px;height:170px;margin:26px 0 0;padding:14px;background:#fff;border:1px solid #dde3da;border-radius:10px}#chart span{flex:1;background:#52a372;border-radius:5px 5px 0 0;text-align:center;color:#fff;font-size:13px}#chart em{margin:auto;color:#5a6675}
</style></head><body><main><h1>Energy report, office building</h1><p class="sub">January to September 2026</p>
<div class="cards"><div><b>41,300 kWh</b>Electricity</div><div><b>−12%</b>compared with 2025</div><div><b>9,800 kWh</b>from the roof</div></div>
<table><tr><th>Quarter</th><th>Used</th><th>Own solar power</th><th>Cost</th></tr><tr><td>First</td><td>16,900 kWh</td><td>1,900 kWh</td><td>€4,560</td></tr><tr><td>Second</td><td>12,300 kWh</td><td>4,100 kWh</td><td>€2,490</td></tr><tr><td>Third</td><td>12,100 kWh</td><td>3,800 kWh</td><td>€2,520</td></tr></table>
<div id="chart"><em>The monthly chart needs scripts.</em></div></main>
<script>document.getElementById("chart").innerHTML=[["Jan",62],["Feb",57],["Mar",50],["Apr",44],["May",40],["Jun",39],["Jul",38],["Aug",37],["Sep",46]].map(function(m){return "<span id=b"+m[0]+">"+m[0]+"</span>"}).join("");[62,57,50,44,40,39,38,37,46].forEach(function(h,i){document.getElementById("chart").children[i].style.height=h*1.55+"%"})</script></body></html>`;
const modelBlock = (url: string, name: string) => `<div data-model="${url}" data-title="${name}" class="model-block"><a href="${url}">${name}</a></div>`;
const htmlBlock = (url: string, name: string) => `<div data-html-file="true" data-title="${name}" class="html-block"><a href="${url}">${name}</a></div>`;
async function openBracket(page: Page, ctx: SceneContext) {
  await documentWithFiles(page, ctx, "Wall shelf for the workshop", [{ name: "Shelf bracket.stl", buffer: shelfBracket() }], (url) =>
    `<p>Two brackets per shelf, printed in PETG with four walls.</p>${modelBlock(url("Shelf bracket.stl"), "Shelf bracket.stl")}<p>Screws: 4 × 40 mm, countersunk.</p>`);
  await button(editor(page), /^Shelf bracket\.stl .*Open in 3D viewer/).click();
}
async function openReport(page: Page, ctx: SceneContext) {
  await documentWithFiles(page, ctx, "Office energy use", [{ name: "Energy report 2026.html", mime: "text/html", buffer: Buffer.from(ENERGY_REPORT) }], (url) =>
    `<p>The numbers for the third quarter are in:</p>${htmlBlock(url("Energy report 2026.html"), "Energy report 2026.html")}<p>We talk about them on Thursday.</p>`);
  await button(editor(page), /^Energy report 2026\.html .*Open preview/).click();
  return dialog(page, "Energy report 2026.html");
}
// Chromium draws a sandboxed frame in a corner of its place when it plays a
// phone (its page counts in device pixels). The same page in a plain frame
// looks as on a phone – without its scripts where the viewer runs none.
async function reportShown(page: Page, ctx: SceneContext, scripts = false) {
  const frame = page.locator("iframe.html-viewer-frame");
  await frame.contentFrame().getByRole("heading", { name: "Energy report, office building" }).waitFor();
  if (!ctx.phone) return;
  await page.route("**/gallery-report", (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: scripts ? ENERGY_REPORT : ENERGY_REPORT.replace(/<script>.*<\/script>/s, "") }));
  await frame.evaluate((shown: HTMLIFrameElement) => new Promise<void>((done) => {
    shown.addEventListener("load", () => done(), { once: true });
    shown.removeAttribute("sandbox");
    shown.src = "/gallery-report";
  }));
}

// ------------------------------------------------- versions, visits, offline

const item = (text: string) => `<li><p>${text}</p></li>`;
const OPEN_DAY = {
  // Not in its text: in every other variant's page it would be one more
  // "unlinked mention" of this one.
  title: "Open day 2026",
  before: `<h2>Open day in the community garden</h2><p>We open the gates on Saturday at 10 a.m. and close at 4 p.m.</p><h3>Programme</h3><ul>${item("11:00 Tour of the raised beds")}${item("13:00 Soup from our own vegetables")}${item("14:30 Plant swap")}</ul><p>Parking is available behind the school.</p><p>Questions go to Jonas.</p>`,
  after: `<h2>Open day in the community garden</h2><p>We open the gates on Saturday at 9 a.m. and close at 5 p.m.</p><h3>Programme</h3><ul>${item("9:30 Children build insect hotels")}${item("11:00 Tour of the raised beds")}${item("13:00 Soup from our own vegetables")}${item("14:30 Plant swap")}</ul><p>Questions go to Jonas and Priya.</p>`,
};
const paragraphs = (html: string) => [...html.matchAll(/<(?:h\d|p)>(.*?)<\/(?:h\d|p)>/g)].map((m) => m[1]);
// The versions are saved in the run: they show fixed times instead.
const versionTimes = (page: Page, pageId: string) =>
  withPage(page, pageId, (data) => ({ snapshots: data.snapshots.map((s: object, i: number) => ({ ...s, created_at: `2026-10-${String(14 - i * 3).padStart(2, "0")} 13:${10 + i * 12}:00` })) }));
// What changed since a saved version, counted from the newest: a document's
// oldest one is the empty page its scene began with.
async function changesSince(page: Page, version: number) {
  await button(page, "Page actions").click();
  await menu(page).waitFor();
  const more = menu(page).getByRole("menuitem", { name: "More …", exact: true });
  if (await more.count()) await more.click();
  await menu(page).getByRole("menuitem", { name: "Version history", exact: true }).click();
  await waitDialog(page, "Version history");
  await button(dialog(page, "Version history"), "Changes").nth(version).click();
  await waitDialog(page, /^Changes since /);
}
// A page others changed and read since one's own last visit: two more people
// than the gallery's one account has.
async function visitedPage(page: Page, ctx: SceneContext) {
  const id = await ctx.fixture({ title: OPEN_DAY.title, html: OPEN_DAY.after });
  const now = FIXED_TIME.getTime();
  const reader = (n: number, name: string, hours: number, current: boolean): Reader => ({ id: uuid(80 + n), name, seenAt: now - hours * HOUR, current, self: false });
  const readers = [reader(1, "Priya Nair", 0.4, true), reader(2, "Jonas Weber", 3, true), reader(3, "Anna Berg", 26, true), reader(4, "Samuel Okafor", 24 * 6, false), reader(5, "Linnea Sandström", 24 * 12, false)];
  const sinceVisit: SinceVisit = { seenAt: now - 50 * HOUR, editors: ["Priya Nair", "Jonas Weber", "Anna Berg"], changes: compareParagraphs(paragraphs(OPEN_DAY.before), paragraphs(OPEN_DAY.after)), rows: 0 };
  await withPage(page, id, () => ({ readers, sinceVisit, followers: 3 }));
  await openDocument(page, ctx, id);
  await page.getByText("Since your last visit (2 days ago)").waitFor();
  // On a computer "Sandbox" stands open in the sidebar, with the pages of
  // whatever scenes ran before.
  const sandbox = page.locator(`aside.sidebar [data-page-id="${ctx.ids.sandboxId}"]`);
  if (!ctx.phone) await button(sandbox, "Collapse sub-pages").click();
}
// A database of its own with these fields and records.
async function database(ctx: SceneContext, title: string, fields: Record<string, unknown>[], rows: Record<string, unknown>[]) {
  const id = await ctx.fixture({ kind: "database", title });
  const read = async () => (await (await ctx.api.get(`/api/pages/${id}`)).json()).database as { version: number; views: { id: string }[] };
  const { version, views } = await read();
  await ctx.command({ action: "database.update", pageId: id, version, fields, views: [{ id: views[0].id, name: "All", type: "table", filters: [], sorts: [] }] });
  const rowIds: string[] = [];
  for (const cells of rows) rowIds.push((await ctx.command({ action: "row.create", pageId: id, cells })).id as string);
  return { id, rowIds, read };
}
const SUPPLIES = [
  { id: "title", name: "Item", type: "text" },
  { id: "count", name: "Quantity", type: "number" },
  { id: "from", name: "Where from", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Needed", "Reserved", "Here"], optionColors: { Needed: "orange", Reserved: "blue", Here: "green" } },
];

export const fileScenes: Scene[] = [
  // The viewer of a document's pictures and diagrams (#1046).
  {
    id: "picture-viewer",
    group: "Documents & editor",
    title: "Picture viewer: the second of a document's pictures",
    covers: ["components/expand-viewer.tsx", "app/expand-viewer.css"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const names = { "Harbour at dawn.jpg": "harbour", "Lighthouse.jpg": "lighthouse", "Mountain hut.jpg": "hut" } as const;
      const files = await Promise.all(Object.entries(names).map(async ([name, look]) => ({ name, mime: "image/jpeg", buffer: await picture(look) })));
      await documentWithFiles(page, ctx, "A week on the island", files, (url) =>
        `<p>The ferry leaves at seven, so we were up before the sun.</p>${files.map(({ name }) => `<img src="${url(name)}" alt="${name}">`).join("<p></p>")}<p>Next year in May.</p>`);
      const shown = editor(page).getByRole("img", { name: "Lighthouse.jpg" });
      await shown.scrollIntoViewIfNeeded();
      if (ctx.phone) await shown.tap();
      else await shown.hover();
      await button(page.getByRole("toolbar", { name: "Image", exact: true }), "Expand image").click();
      const viewer = dialog(page, "Lighthouse.jpg");
      await viewer.getByText("2 / 3").waitFor();
      await viewer.locator("output").getByText("%").waitFor();
      // "Rename" and "Versions" come with an answer of the server.
      await button(viewer, "Versions").waitFor();
    },
  },
  {
    id: "diagram-viewer",
    group: "Documents & editor",
    title: "Diagram viewer: a Mermaid diagram, large",
    covers: ["components/expand-viewer.tsx", "app/expand-viewer.css"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const source = "graph TD; A[Parcel arrives] --> B{Name on the label?}; B -->|Yes| C[Message to the person]; B -->|No| D[Ask at the front desk]; D --> C; C --> E[Handed over]; C --> F[Reminder on day 4]; F --> E";
      const id = await ctx.fixture({ title: "Parcels at the front desk", html: `<h2>What happens to a parcel</h2><p>The same for letters that need a signature.</p><div data-mermaid="${source.replaceAll(">", "&gt;")}" class="mermaid-block"></div><p>Questions: front desk, extension 12.</p>` });
      await openDocument(page, ctx, id);
      const diagram = editor(page).locator('.mermaid-block[data-diagram-state="ready"]');
      await diagram.waitFor();
      await diagram.hover();
      await button(diagram, "Expand diagram").click();
      await button(dialog(page, "What happens to a parcel"), "Copy source").waitFor();
    },
  },
  // An HTML file from a document (#398): shown without its scripts, and with
  // them running for good (#425) – that answer is a stand-in, the account
  // remembers nothing.
  {
    id: "html-viewer",
    group: "Dialogs",
    title: "HTML file: preview without scripts",
    covers: ["components/html-viewer-dialog.tsx", "app/html-viewer.css"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const viewer = await openReport(page, ctx);
      await button(viewer, "Run scripts").waitFor();
      await reportShown(page, ctx);
    },
  },
  {
    id: "html-viewer-scripts",
    group: "Dialogs",
    title: "HTML file: its scripts always allowed",
    covers: ["components/html-viewer-dialog.tsx", "app/html-viewer.css"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await page.route("**/api/command", (route) => (route.request().postData()?.includes('"profile.htmlScripts"') ? route.fulfill({ json: { ok: true } }) : route.fallback()));
      const viewer = await openReport(page, ctx);
      await viewer.getByRole("checkbox", { name: "Always allow for this file" }).check();
      await button(viewer, "Stop scripts").waitFor();
      await reportShown(page, ctx, true);
      await page.frameLocator("iframe.html-viewer-frame").getByText("Sep", { exact: true }).waitFor();
    },
  },
  // 3D files and drawings (#384, #791).
  {
    id: "model-viewer",
    group: "Dialogs",
    title: "3D viewer: a printed part with its dimensions",
    covers: ["components/viewer3d/dialog.tsx", "app/viewer3d.css"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await openBracket(page, ctx);
      const viewer = dialog(page, "Shelf bracket.stl");
      await viewer.locator(".viewer3d-size").waitFor();
      await button(viewer, "Dimensions").click();
      await viewer.locator(".viewer3d-dimension").nth(2).waitFor();
      await pointerAway(page);
    },
  },
  {
    id: "model-viewer-views",
    group: "Dialogs",
    title: "3D viewer: the View menu",
    covers: ["components/viewer3d/dialog.tsx", "app/viewer3d.css"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await openBracket(page, ctx);
      const viewer = dialog(page, "Shelf bracket.stl");
      await viewer.locator(".viewer3d-size").waitFor();
      await button(viewer, "View").click();
      // On phones a sheet over the viewer.
      await page.getByRole("menuitemradio", { name: "Isometric" }).waitFor();
      await pointerAway(page);
    },
  },
  {
    id: "drawing-viewer",
    group: "Dialogs",
    title: "Drawing viewer: a floor plan and its layers",
    covers: ["components/viewer2d/dialog.tsx", "app/viewer2d.css", "app/viewer3d.css"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await documentWithFiles(page, ctx, "Holiday home by the lake", [{ name: "Ground floor.dxf", buffer: groundFloor() }], (url) =>
        `<p>The plan the architect sent on Monday:</p>${modelBlock(url("Ground floor.dxf"), "Ground floor.dxf")}<p>The bath still needs a window.</p>`);
      await button(editor(page), /^Ground floor\.dxf .*Open in drawing viewer/).click();
      const viewer = dialog(page, "Ground floor.dxf");
      await viewer.locator("canvas.viewer2d-canvas.is-ready").waitFor();
      await button(viewer, /^Layers \d/).click();
      await viewer.getByRole("checkbox", { name: /^Electrics/ }).waitFor();
      await pointerAway(page);
    },
  },
  // A viewer whose own code is not there (yet): its frame with the file's
  // name and a way out (#725).
  {
    id: "viewer-loading",
    group: "Errors",
    title: "File viewer still loading",
    covers: ["components/viewer-state.tsx", "app/viewer-state.css"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await documentWithFiles(page, ctx, "Office energy use", [{ name: "Energy report 2026.html", mime: "text/html", buffer: Buffer.from(ENERGY_REPORT) }], (url) =>
        `<p>The numbers for the third quarter are in:</p>${htmlBlock(url("Energy report 2026.html"), "Energy report 2026.html")}<p>We talk about them on Thursday.</p>`);
      // The viewer's files never arrive.
      await page.context().route(/\/_next\/static\/chunks\/.*\.js/, () => {});
      await button(editor(page), /^Energy report 2026\.html .*Open preview/).click();
      const spinner = dialog(page, "Energy report 2026.html").getByRole("status");
      await spinner.getByText("Loading …").waitFor();
      // It fades in a moment later, so that a quick load does not flash it.
      await spinner.evaluate((shown) => Promise.all(shown.getAnimations().map((a) => a.finished)).then(() => {}));
    },
  },
  {
    id: "viewer-unavailable",
    group: "Errors",
    title: "File viewer not available offline",
    covers: ["components/viewer-state.tsx", "components/load-view.tsx", "app/viewer-state.css"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await documentWithFiles(page, ctx, "Office energy use", [{ name: "Energy report 2026.html", mime: "text/html", buffer: Buffer.from(ENERGY_REPORT) }], (url) =>
        `<p>The numbers for the third quarter are in:</p>${htmlBlock(url("Energy report 2026.html"), "Energy report 2026.html")}<p>We talk about them on Thursday.</p>`);
      await page.context().route(/\/_next\/static\/chunks\/.*\.js/, (route) => route.abort("internetdisconnected"));
      await page.context().setOffline(true);
      await button(editor(page), /^Energy report 2026\.html .*Open preview/).click();
      await button(dialog(page, "Energy report 2026.html"), "Try again").waitFor();
    },
  },
  // Files of the media library used again (#947).
  {
    id: "media-duplicates",
    group: "Pages",
    title: "Media library: files that are there twice",
    covers: ["components/media-duplicates.tsx", "components/media-library.tsx", "app/media-reuse.css"],
    steps: async (page, ctx) => {
      // A window as high as the page: a pair to merge, one with an annotated
      // file, one that cannot be merged and "Maybe the same" at the end.
      await page.setViewportSize(ctx.phone ? { width: 390, height: 2000 } : { width: 1440, height: 1640 });
      await openDuplicates(page, ctx);
      await page.getByRole("heading", { name: "Maybe the same" }).waitFor();
      await pointerAway(page);
    },
  },
  {
    id: "media-duplicates-merge",
    group: "Dialogs",
    title: "Media library: merging identical files",
    covers: ["components/media-duplicates.tsx"],
    steps: async (page, ctx) => {
      await openDuplicates(page, ctx);
      await button(page.getByRole("group", { name: "Harbour at dawn.jpg" }), "Merge").click();
      await waitDialog(page, "Merge files");
    },
  },
  {
    id: "media-picker",
    group: "Dialogs",
    title: "A file from the media library for the document",
    covers: ["components/media-picker.tsx", "app/media-reuse.css"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await mediaLibrary(page);
      const id = await ctx.fixture({ title: "Travel report", html: "<h2>The island</h2><p>We took the first ferry.</p>" });
      await openDocument(page, ctx, id);
      const last = editor(page).getByText("We took the first ferry.", { exact: true });
      if (ctx.phone) await last.tap();
      else await last.click();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      await page.keyboard.type("/media library");
      await page.getByRole("option", { name: /^From the media library/ }).click();
      await dialog(page, "From the media library").getByRole("button", { name: /^Lighthouse\.jpg/ }).waitFor();
      await pointerAway(page);
    },
  },
  {
    id: "media-to-record",
    group: "Dialogs",
    title: "Media library: a file as a record in a database without a Files property",
    covers: ["components/media-target-dialog.tsx", "app/media-reuse.css"],
    steps: async (page, ctx) => {
      await mediaLibrary(page);
      await ctx.open("#media");
      // A page another scene makes now does not arrive: with a new list of
      // pages the dialog's list jumps to the chosen one.
      await page.route((url) => url.pathname === "/api/bootstrap", () => {});
      await page.getByRole("link", { name: "Open Lighthouse.jpg" }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "As a record in a database …" }).click();
      const target = dialog(page, "As a record in a database");
      await target.getByRole("option", { name: "Projects", exact: true }).click();
      const property = target.getByRole("checkbox", { name: "Add a Files property" });
      await property.waitFor();
      await property.scrollIntoViewIfNeeded();
    },
  },
  // A page's saved versions and what changed since (lib/version-history.ts).
  {
    id: "version-changes",
    group: "Dialogs",
    title: "Changes since a version of a document",
    covers: ["components/version-changes.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const id = await ctx.fixture({ title: OPEN_DAY.title, html: OPEN_DAY.before });
      await ctx.command({ action: "page.snapshot", pageId: id });
      await rewrite(ctx, id, OPEN_DAY.after);
      await ctx.command({ action: "page.snapshot", pageId: id });
      await versionTimes(page, id);
      await openDocument(page, ctx, id);
      await changesSince(page, 1);
      await page.getByRole("group", { name: "Text changes" }).getByText("Children build insect hotels").waitFor();
    },
  },
  {
    id: "version-changes-database",
    group: "Dialogs",
    title: "Changes since a version of a database",
    covers: ["components/version-changes.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const { id, rowIds, read } = await database(ctx, "Supplies for the open day", SUPPLIES, [
        { title: "Folding tables", count: 12, from: "Primary school", status: "Reserved" },
        { title: "Soup bowls", count: 80, from: "Kitchen", status: "Here" },
        { title: "Extension leads", count: 4, status: "Needed" },
      ]);
      await ctx.command({ action: "page.snapshot", pageId: id });
      const { version, views } = await read();
      await ctx.command({ action: "database.update", pageId: id, version, views, fields: [...SUPPLIES.map((f) => (f.id === "from" ? { ...f, name: "Borrowed from" } : f)), { id: "who", name: "Who brings it", type: "text" }] });
      await ctx.command({ action: "row.update", pageId: id, rowId: rowIds[0], version: 1, cells: { count: 14, status: "Here" } });
      await ctx.command({ action: "row.delete", pageId: id, rowId: rowIds[2] });
      for (const cells of [{ title: "Insect hotel kits", count: 25, status: "Needed", who: "Priya" }, { title: "Rain tent", count: 1, from: "Rowing club", status: "Reserved" }]) await ctx.command({ action: "row.create", pageId: id, cells });
      await versionTimes(page, id);
      patient(page);
      await noRelatedPages(page);
      await ctx.open(`#page=${id}`);
      await page.getByText("Rain tent").first().waitFor();
      await changesSince(page, 0);
      await page.getByRole("group", { name: "Database changes" }).waitFor();
    },
  },
  // What others did on a page: who read it, what changed since one's visit.
  {
    id: "page-readers",
    group: "Documents & editor",
    title: "Page changed since the last visit, and who has seen it",
    covers: ["components/page-activity.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await visitedPage(page, ctx);
      await button(page, "Seen by 5").click();
      await dialog(page, "Seen by 5").getByText("Linnea Sandström").waitFor();
    },
  },
  {
    id: "since-last-visit",
    group: "Dialogs",
    title: "What changed since the last visit",
    covers: ["components/page-activity.tsx", "components/version-changes.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await visitedPage(page, ctx);
      await button(page, "Show changes").click();
      await waitDialog(page, "Since your last visit");
    },
  },
  // A link to another site on a public page (#819).
  {
    id: "public-link-question",
    group: "Public",
    title: "Published page: the question before a link leaves",
    signedOut: true,
    covers: ["components/link-question.tsx", "components/external-link-guard.tsx", "app/link-question.css"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({
        title: "Class trip to the harbour",
        html: '<p>We meet on Friday at 8:15 in front of the school.</p><h2>What to bring</h2><ul><li><p>Rain jacket and good shoes</p></li><li><p>Lunch and something to drink</p></li></ul><h2>The museum</h2><p>The tour starts at ten. Prices and <a href="https://www.harbour-museum.example/visit/opening-hours?group=school&amp;lang=en">opening hours</a> are on the museum\'s own page.</p>',
      });
      await ctx.command({ action: "page.publish", pageId: id, enabled: true });
      const { page: published } = await (await ctx.api.get(`/api/pages/${id}`)).json();
      // Published in the run: the page says a fixed day instead.
      const day = Date.parse("2026-10-12T09:00:00Z");
      await page.route(
        (url) => url.pathname === `/share/${published.public_token}`,
        async (route) => {
          if (route.request().resourceType() !== "document") return route.fallback();
          const response = await route.fetch();
          const body = (await response.text())
            .replace(/(\\?"at\\?":)\d{13}/g, `$1${day}`)
            .replace(/<time dateTime="[^"]*">[^<]*<\/time>/g, `<time dateTime="${new Date(day).toISOString()}">October 12, 2026</time>`);
          await route.fulfill({ response, body });
        },
      );
      patient(page);
      await ctx.open(`/share/${published.public_token}`);
      await page.getByRole("link", { name: "opening hours" }).click();
      await page.getByRole("alertdialog", { name: "Open link: www.harbour-museum.example?" }).waitFor();
    },
  },
  // A record changed on this device without a connection and elsewhere
  // meanwhile: the change waits on the device, the server says no.
  {
    id: "offline-conflict",
    group: "Dialogs",
    title: "Offline change that conflicts with someone else's",
    covers: ["components/offline-queue.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const cells = { title: "Folding tables", count: 12, from: "Primary school", status: "Needed" };
      const { id, rowIds } = await database(ctx, "Supplies for the open day", SUPPLIES, [cells, { title: "Soup bowls", count: 80, from: "Kitchen", status: "Here" }, { title: "Extension leads", count: 4, from: "Workshop", status: "Reserved" }]);
      await ctx.command({ action: "row.update", pageId: id, rowId: rowIds[0], version: 1, cells: { count: 14, from: "Town hall", status: "Reserved" } });
      const mine: QueuedChange = {
        id: crypto.randomUUID(), kind: "update", pageId: id, rowId: rowIds[0], version: 1, at: FIXED_TIME.getTime() - HOUR,
        cells: { count: 20, from: "Rowing club, collected on Friday evening" }, base: { count: cells.count, from: cells.from }, snapshot: cells,
      };
      const { user } = await (await ctx.api.get("/api/bootstrap")).json();
      const device = new Map<string, string>();
      openList({ get length() { return device.size; }, key: (i) => [...device.keys()][i] ?? null, getItem: (k) => device.get(k) ?? null, setItem: (k, v) => void device.set(k, v), removeItem: (k) => void device.delete(k) }, user.id, "queue").write([], [mine]);
      await page.addInitScript((entries) => entries.forEach(([key, value]) => localStorage.setItem(key, value)), [...device]);
      patient(page);
      await noRelatedPages(page);
      await ctx.open(`#page=${id}`);
      // The waiting change goes out only once the page has loaded.
      await waitDialog(page, "Conflict with offline changes");
    },
  },
];
