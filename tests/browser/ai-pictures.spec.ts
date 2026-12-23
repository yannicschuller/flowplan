import { test, expect, type Browser, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { join } from "node:path";
import * as Y from "yjs";
import { z } from "zod";
import type { JsonMembers } from "../../modules/shared/json-value";
import { createdResult } from "../helpers/created-result";
import { tcpAddress } from "../helpers/tcp-address";
import { keepInstanceAi } from "./instance-ai";

keepInstanceAi();

// "Mit KI auswerten" (#1536, modules/editor-kit/ui/ai-picture.tsx) against a mock
// OpenAI-compatible provider, in its three places: an image of a document, a
// lasso selection in a notebook, a selection on a whiteboard. The picture
// that reaches the "model" is a PNG or JPEG data address; the answer is
// edited, then inserted as one undo step. A diagram that cannot be drawn is
// explained and asked again.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.AI_PICTURE_SCREENSHOTS || "";

type Asked = { system: string; prompt: string; image: string };
type Mock = { base: string; asked: Asked[]; answer: (asked: Asked) => string; close: () => Promise<void> };
const parts = z.array(z.object({ text: z.string().optional(), image_url: z.object({ url: z.string() }).optional() }));
const chat = z.object({ messages: z.array(z.object({ role: z.string(), content: z.union([z.string().transform((text) => [{ text }]), parts]) })) });
async function startMock() {
  const mock: Mock = { base: "", asked: [], answer: () => "ok", close: async () => {} };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (!req.url?.endsWith("/chat/completions")) {
        res.writeHead(404).end();
        return;
      }
      const { messages } = chat.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      const said = (role: string): z.infer<typeof parts> => messages.filter((m) => m.role === role).flatMap((m) => m.content);
      const asked = {
        system: said("system").map((p) => p.text || "").join(""),
        prompt: said("user").map((p) => p.text || "").join(""),
        image: said("user").find((p) => p.image_url)?.image_url?.url || "",
      };
      mock.asked.push(asked);
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: mock.answer(asked) } }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  mock.base = `http://127.0.0.1:${tcpAddress(server.address()).port}/v1`;
  mock.close = () => new Promise((resolve) => server.close(() => resolve()));
  return mock;
}

// An administrator of the instance with AI on (demo accounts have none).
async function setup(browser: Browser, base: string, mobile: boolean) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    locale: "de-DE",
    extraHTTPHeaders: { "Accept-Language": "de-DE,de;q=0.9" },
  });
  const page = await context.newPage();
  await page.request.post(`${origin}/api/auth/demo`, { headers: { origin } });
  const boot = await (await page.request.get(`${origin}/api/bootstrap`)).json();
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `ai-picture:${uid}`, "Ada Admin", `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, uid, "editor");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 3600_000);
  db.close();
  await context.clearCookies();
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const command = async (data: JsonMembers) => {
    const response = await page.request.post(`${origin}/api/command`, { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "admin.ai", settings: { enabled: true, provider: { kind: "openai", baseUrl: base, model: "mock-model", embeddingModel: "" } } });
  const create = async (kind: string, title: string) =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${randomUUID().slice(0, 8)}`, kind })).id;
  return { context, page, command, create };
}
const shoot = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};
const isPicture = (asked: Asked) => expect(asked.image).toMatch(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]{100,}$/);

test("an image of a document: its text, then a diagram that is first broken", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the isolated test data directory");
  const mobile = info.project.name === "mobile";
  const mock = await startMock();
  const { context, page, command, create } = await setup(browser, mock.base, mobile);
  try {
    const pageId = await create("document", "Tafelbild");
    const { diagramPng } = await import("../helpers/png");
    const upload = await page.request.post(`${origin}/api/upload`, { headers: { origin }, multipart: { pageId, file: { name: "tafel.png", mimeType: "image/png", buffer: diagramPng() } } });
    const src = z.object({ url: z.string() }).parse(await upload.json()).url;
    const { htmlState } = await import("../../modules/document-model/document-server");
    const { generation } = await (await page.request.get(`${origin}/api/pages/${pageId}`)).json();
    await command({ action: "document.sync", pageId, generation, update: Buffer.from(htmlState(`<p>Vorher.</p><img src="${src}" alt="Tafel"><p>Danach.</p>`)).toString("base64") });
    await page.goto(`${origin}/#page=${pageId}`);
    const editor = page.getByLabel("Dokumentinhalt", { exact: true });
    const image = editor.locator("img").first();
    await expect(image).toBeVisible({ timeout: 60_000 });
    const open = async () => {
      const toolbar = page.getByRole("toolbar", { name: "Bild", exact: true });
      // (A second tap soon after the first would open "Bild markieren".)
      if (!mobile) await image.hover();
      else if (!(await toolbar.isVisible())) await image.tap();
      await toolbar.getByRole("button", { name: "Weitere Bildaktionen" }).click();
      await page.getByRole("menuitem", { name: "Mit KI auswerten …" }).click();
      const dialog = page.getByRole("dialog", { name: "Bild mit KI auswerten" });
      await expect(dialog.getByRole("img", { name: "Tafel" })).toBeVisible();
      return dialog;
    };

    // The text, corrected before it goes below the image – as plain text.
    mock.answer = () => "Einkauf **heute**\nMilhc";
    let dialog = await open();
    await shoot(page, `document-${info.project.name}`);
    await dialog.getByRole("button", { name: "Text erkennen" }).click();
    const field = dialog.getByLabel("Erkannter Text");
    await expect(field).toHaveValue("Einkauf **heute**\nMilhc", { timeout: 45_000 });
    isPicture(mock.asked[0]);
    await field.fill("Einkauf **heute**\nMilch");
    await dialog.getByRole("button", { name: "Unter dem Bild einfügen" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(editor.locator("p", { hasText: "Milch" })).toContainText("Einkauf **heute**");
    await expect(editor.locator("strong")).toHaveCount(0);

    // An own instruction: a diagram Mermaid cannot draw, then one it can.
    mock.answer = () => (mock.asked.length === 2 ? "```mermaid\nflowchart TD\n  a[\"Start\" --> ]]\n```" : '```mermaid\nflowchart TD\n  a["Start"] --> b["Ende"]\n```');
    dialog = await open();
    await dialog.getByText("Eigene Anweisung", { exact: true }).click();
    await expect(dialog.getByRole("button", { name: "KI fragen" })).toBeDisabled();
    await dialog.getByLabel("Was soll die KI mit dem Bild tun?").fill("Zeichne das als Diagramm nach");
    await dialog.getByRole("button", { name: "KI fragen" }).click();
    await expect(dialog.getByRole("alert")).toContainText("lässt sich nicht zeichnen", { timeout: 30_000 });
    await expect(dialog.getByRole("button", { name: "Unter dem Bild einfügen" })).toBeDisabled();
    await shoot(page, `document-invalid-${info.project.name}`);
    expect(mock.asked[1].prompt).toContain("Zeichne das als Diagramm nach");
    await dialog.getByRole("button", { name: "Erneut versuchen" }).click();
    await expect(dialog.getByRole("img", { name: "Vorschau des Diagramms" })).toBeVisible({ timeout: 30_000 });
    await shoot(page, `document-diagram-${info.project.name}`);
    await dialog.getByRole("button", { name: "Unter dem Bild einfügen" }).click();
    await expect(dialog).toHaveCount(0);
    const saved = async () => JSON.stringify(await (await page.request.get(`${origin}/api/pages/${pageId}`)).json());
    await expect(editor.locator(".mermaid-block").first()).toBeVisible();
    await expect.poll(async () => (await saved()).includes("Milch"), { timeout: 15_000 }).toBe(true);
    // One step back takes the diagram, the text stays.
    if (!mobile) {
      await editor.press("ControlOrMeta+z");
      await expect(editor.locator(".mermaid-block")).toHaveCount(0);
      await expect(editor.locator("p", { hasText: "Milch" })).toHaveCount(1);
    }
  } finally {
    await context.close();
    await mock.close();
  }
});

test("a lasso selection in a notebook: an answer next to it, a diagram as a picture on the sheet", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the isolated test data directory");
  test.skip(info.project.name !== "desktop", "Pen input runs on the desktop project.");
  const mock = await startMock();
  const { context, page, create } = await setup(browser, mock.base, false);
  try {
    const id = await create("notebook", "Heft");
    await page.goto(`${origin}/#page=${id}`);
    const sheet = page.locator(".notebook-sheet").first();
    await expect(sheet).toBeVisible({ timeout: 60_000 });
    const tools = page.getByRole("toolbar", { name: "Schreibwerkzeuge" });
    const box = (await sheet.boundingBox())!;
    const cdp = await context.newCDPSession(page);
    const pen = { pointerType: "pen" as const, button: "left" as const, buttons: 1 };
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x + 100, y: box.y + 150, clickCount: 1, force: 0.4, ...pen });
    for (let i = 1; i <= 14; i++) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x + 100 + i * 12, y: box.y + 150 + Math.sin(i) * 6, force: 0.4, ...pen });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x + 268, y: box.y + 150, clickCount: 1, ...pen });
    const lasso = async () => {
      await tools.getByRole("radio", { name: "Lasso", exact: true }).click();
      await page.mouse.move(box.x + 80, box.y + 120);
      await page.mouse.down();
      for (const [x, y] of [[300, 120], [300, 185], [80, 185], [80, 121]]) await page.mouse.move(box.x + x, box.y + y, { steps: 5 });
      await page.mouse.up();
      await page.getByRole("toolbar", { name: "Auswahl" }).getByRole("button", { name: "Mit KI auswerten" }).click();
      return page.getByRole("dialog", { name: "Auswahl mit KI auswerten" });
    };
    const ask = async (dialog: ReturnType<Page["locator"]>, prompt: string) => {
      await dialog.getByText("Eigene Anweisung", { exact: true }).click();
      await dialog.getByLabel("Was soll die KI mit dem Bild tun?").fill(prompt);
      await dialog.getByRole("button", { name: "KI fragen" }).click();
    };
    mock.answer = () => "Eine Welle.";
    let dialog = await lasso();
    await ask(dialog, "Was ist das?");
    await expect(dialog.getByLabel("Antwort")).toHaveValue("Eine Welle.", { timeout: 45_000 });
    isPicture(mock.asked[0]);
    await shoot(page, "notebook-answer");
    await dialog.getByRole("button", { name: "Neben die Auswahl" }).click();
    await expect(sheet.locator(".ink-strokes text")).toHaveText("Eine Welle.");
    await tools.getByRole("button", { name: "Rückgängig" }).click();
    await expect(sheet.locator(".ink-strokes text")).toHaveCount(0);

    mock.answer = () => '```mermaid\nflowchart LR\n  a["Eins"] --> b["Zwei"]\n```';
    dialog = await lasso();
    await ask(dialog, "Als Diagramm");
    await dialog.getByRole("button", { name: "Als Bild aufs Blatt" }).click({ timeout: 45_000 });
    await expect(dialog).toHaveCount(0);
    await expect(sheet.locator("image")).toHaveCount(1);
    await shoot(page, "notebook-diagram");
  } finally {
    await context.close();
    await mock.close();
  }
});

test("a whiteboard selection: only what is selected goes along; a diagram becomes shapes", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the isolated test data directory");
  test.skip(info.project.name === "mobile", "The selection bar of the desktop.");
  const mock = await startMock();
  const { context, page, command, create } = await setup(browser, mock.base, false);
  try {
    const id = await create("whiteboard", "Skizzen");
    const { whiteboard } = await (await page.request.get(`${origin}/api/pages/${id}`)).json();
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(whiteboard.state, "base64"));
    const before = Y.encodeStateVector(doc);
    const add = (values: JsonMembers) => {
      const m = new Y.Map<JsonMembers[string]>();
      for (const [key, value] of Object.entries(values)) m.set(key, value);
      doc.getMap("items").set(randomUUID(), m);
    };
    doc.transact(() => {
      add({ type: "sticky", text: "Antrag prüfen", fill: "#fff6b6", x: 0, y: 0, w: 160, h: 120, z: 1 });
      add({ type: "sticky", text: "Bleibt draußen", fill: "#ffc9c9", x: 220, y: 0, w: 160, h: 120, z: 2 });
    });
    await command({ action: "whiteboard.sync", pageId: id, generation: whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
    await page.goto(`${origin}/#page=${id}`);
    const board = page.getByLabel("Whiteboard", { exact: true });
    const note = board.locator(".wb-sticky", { hasText: "Antrag prüfen" });
    await expect(note).toBeVisible({ timeout: 60_000 });

    mock.answer = () => '```mermaid\nflowchart LR\n  a["Antrag"] --> b["Geprüft"]\n```';
    await note.click();
    await board.getByRole("button", { name: "Mit KI auswerten" }).click();
    const dialog = page.getByRole("dialog", { name: "Auswahl mit KI auswerten" });
    const preview = dialog.getByRole("img", { name: "Die Auswahl als Bild" });
    await expect(preview).toBeVisible();
    // The note alone: its size with a margin, not the two of them.
    const ratio = await preview.evaluate((img: HTMLImageElement) => img.naturalWidth / img.naturalHeight);
    expect(ratio).toBeLessThan(1.6);
    await shoot(page, "whiteboard");
    await dialog.getByText("Eigene Anweisung", { exact: true }).click();
    await dialog.getByLabel("Was soll die KI mit dem Bild tun?").fill("Als Ablauf");
    await dialog.getByRole("button", { name: "KI fragen" }).click();
    await dialog.getByRole("button", { name: "Als Formen einfügen" }).click({ timeout: 45_000 });
    await expect(dialog).toHaveCount(0);
    isPicture(mock.asked[0]);
    await expect(board.locator("g.wb-item.wb-shape")).toHaveCount(2);
    await expect(board.locator("g.wb-item.wb-connector")).toHaveCount(1);
    await shoot(page, "whiteboard-shapes");
    await board.getByRole("button", { name: "Rückgängig", exact: true }).click();
    await expect(board.locator("g.wb-item.wb-shape")).toHaveCount(0);
    await expect(board.locator("g.wb-item.wb-sticky")).toHaveCount(2);
  } finally {
    await context.close();
    await mock.close();
  }
});
