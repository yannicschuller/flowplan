import { z } from "zod";
import { fixedToolbarTest } from "./fixed-toolbar";
import { test, expect, type Page } from "@playwright/test";
import { startWriting, wholeBar } from "./phone-bar";
import { animationsDone } from "./frame-signals";

// draw.io diagrams (#110): inserted from the slash menu, edited in draw.io's
// embed mode, stored as diagram and cleaned picture, edited again, undone
// and deleted. draw.io itself is not asked: a stand-in page at the editor's
// address (the shipped copy's or embed.diagrams.net, #454) speaks its
// postMessage protocol (init → load → save → export). The shipped draw.io
// itself: drawio-offline.spec.ts.
const FIRST = '<mxfile><diagram id="a" name="Seite-1">erste</diagram></mxfile>';
const SECOND = '<mxfile><diagram id="a" name="Seite-1">zweite</diagram></mxfile>';
const picture = (label: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80" viewBox="0 0 200 80" onload="window.parent.pwned=1"><script>window.parent.pwned=2</script><rect width="200" height="80" fill="#dde"/><text x="20" y="45">${label}</text><image href="https://tracker.example/x.png"/></svg>`;

// The stand-in for draw.io: answers load and export like draw.io does.
const js = (value: string) => JSON.stringify(value).replaceAll("<", "\\u003c");
const STAND_IN = `<!doctype html><meta charset="utf-8"><body>
<p id="loaded"></p><button id="save">Speichern und beenden</button><button id="exit">Beenden</button><button id="change">Ändern</button>
<script>
const FIRST = ${js(FIRST)}, SECOND = ${js(SECOND)};
const PICTURES = { [FIRST]: ${js(picture("Erste Fassung"))}, [SECOND]: ${js(picture("Zweite Fassung"))} };
let current = "";
const send = (message) => parent.postMessage(JSON.stringify(message), "*");
addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (message.action === "load") {
    current = message.xml ? SECOND : FIRST;
    document.getElementById("loaded").textContent = message.xml ? "geladen: " + message.xml : "neu";
    send({ event: "load" });
  }
  if (message.action === "export" && message.format === "xmlsvg") {
    const svg = PICTURES[current];
    send({ event: "export", format: "xmlsvg", xml: current, data: "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svg))) });
  }
});
document.getElementById("save").onclick = () => send({ event: "save", xml: current, exit: true });
document.getElementById("exit").onclick = () => send({ event: "exit", modified: false });
document.getElementById("change").onclick = () => send({ event: "autosave", xml: current });
send({ event: "init" });
</script>`;

async function fixture(page: Page, title: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const host = await created.json();
  return { host, drawio: boot.instance?.drawio, read: async () => (await page.request.get(`/api/pages/${host.id}`)).json() };
}
// The editor's addresses: the shipped copy's path is on this server.
const editorPattern = (drawio: { url: string }) => `${new URL(drawio.url, process.env.TEST_BASE_URL || "http://127.0.0.1:3000").href}**`;

// (The short bar of a phone lacks some of the buttons used here.)
test.afterEach(({ page }) => wholeBar(page, false));

fixedToolbarTest("draw.io diagrams: insert, show the cleaned picture, edit, undo and delete", async ({ page }, info) => {
  const f = await fixture(page, `draw.io ${info.project.name} ${Date.now()}`);
  test.skip(!f.drawio, "DRAWIO_URL is not usable on this server.");
  const opened: string[] = [];
  await page.route(editorPattern(f.drawio), (route) => {
    opened.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: STAND_IN });
  });
  // Nothing of a diagram may load from elsewhere.
  const tracked: string[] = [];
  await page.route("https://tracker.example/**", (route) => {
    tracked.push(route.request().url());
    return route.abort();
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // The development server's badge covers the phone toolbar's undo button.
  await page.addInitScript(() =>
    addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.append(style);
    }),
  );
  await wholeBar(page, true);
  await page.goto(`/#page=${f.host.id}`);

  await startWriting(page);
  await page.getByRole("button", { name: "Block hinzufügen", exact: true }).click();
  await page.locator(".slash-menu").getByRole("option", { name: /^draw\.io-Diagramm/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "draw.io-Diagramm", exact: true });
  await expect(dialog).toBeVisible();
  if (f.drawio.external) await expect(dialog.locator(".drawio-privacy")).toContainText("diagrams.net");
  const frame = dialog.frameLocator("iframe");
  await expect(frame.locator("#loaded")).toHaveText("neu");
  // A click into the frame while the dialog still grows misses its button.
  await animationsDone(dialog);
  const address = new URL(opened[0]);
  for (const [key, value] of Object.entries({ embed: "1", proto: "json", ui: "kennedy", lang: "de" })) expect(address.searchParams.get(key)).toBe(value);
  await frame.getByRole("button", { name: "Speichern und beenden" }).click();
  await expect(dialog).toHaveCount(0);

  const block = page.getByLabel("Dokumentinhalt", { exact: true }).locator(".drawio-block");
  await expect(block).toHaveAttribute("data-drawio-state", "ready");
  const source = async () => decodeURIComponent((await block.locator("img").getAttribute("src"))!.replace(/^data:image\/svg\+xml;charset=utf-8,/, ""));
  expect(await source()).toContain("Erste Fassung");
  expect(await source()).not.toMatch(/onload|<script|tracker\.example/);
  await expect.poll(async () => (await f.read()).html, { timeout: 20_000 }).toContain("erste");
  const stored = z.string().parse((await f.read()).html);
  expect(stored).toContain("data-drawio-svg=");
  expect(stored).not.toMatch(/pwned|tracker\.example/);

  // Edit again (double-click): draw.io gets the stored diagram.
  await block.dblclick();
  await expect(frame.locator("#loaded")).toHaveText(`geladen: ${FIRST}`);
  await animationsDone(dialog);
  await frame.getByRole("button", { name: "Speichern und beenden" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(source).toContain("Zweite Fassung");
  // One step back, then forward.
  await page.getByTitle("Rückgängig", { exact: true }).click();
  await expect.poll(source).toContain("Erste Fassung");
  await page.getByTitle("Wiederholen", { exact: true }).click();
  await expect.poll(source).toContain("Zweite Fassung");
  // Leaving draw.io without saving changes nothing.
  await block.focus();
  await block.press("Enter");
  await expect(frame.locator("#loaded")).toHaveText(`geladen: ${SECOND}`);
  await animationsDone(dialog);
  await frame.getByRole("button", { name: "Beenden", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(source).toContain("Zweite Fassung");

  // After a reload the picture comes from the page, without draw.io.
  const before = opened.length;
  await page.reload();
  await expect(block).toHaveAttribute("data-drawio-state", "ready");
  expect(await source()).toContain("Zweite Fassung");
  expect(opened.length).toBe(before);

  await block.hover();
  await block.getByRole("button", { name: "Diagramm löschen" }).click();
  await expect(block).toHaveCount(0);
  await expect.poll(async () => (await f.read()).html, { timeout: 20_000 }).not.toContain("data-drawio");
  expect(tracked).toEqual([]);
  expect(await page.evaluate(() => "pwned" in window ? window.pwned : undefined)).toBeUndefined();
  expect(errors).toEqual([]);
});

// draw.io at the default address answers with the stand-in.
async function standIn(page: Page, drawio: { url: string }) {
  const opened: string[] = [];
  await page.route(editorPattern(drawio), (route) => {
    opened.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: STAND_IN });
  });
  // The development server's badge covers buttons at the bottom on phones.
  await page.addInitScript(() =>
    addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.append(style);
    }),
  );
  return opened;
}

// Follow-up to #110: the editor's dialog fills the window on request and
// stays so on this device; phones always show it that way (no toggle).
fixedToolbarTest("draw.io editor: maximize and restore, remembered on the device, changes kept", async ({ page }, info) => {
  const f = await fixture(page, `draw.io groß ${info.project.name} ${Date.now()}`);
  test.skip(!f.drawio, "DRAWIO_URL is not usable on this server.");
  const opened = await standIn(page, f.drawio);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`/#page=${f.host.id}`);
  await startWriting(page);
  await page.getByRole("button", { name: "Block hinzufügen", exact: true }).click();
  await page.locator(".slash-menu").getByRole("option", { name: /^draw\.io-Diagramm/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "draw.io-Diagramm", exact: true });
  const frame = dialog.frameLocator("iframe");
  await expect(frame.locator("#loaded")).toHaveText("neu");
  await animationsDone(dialog);
  const viewport = page.viewportSize()!;
  const box = async () => (await dialog.boundingBox())!;
  const toggle = dialog.getByRole("button", { name: "Maximieren", exact: true });

  if (info.project.name === "mobile") {
    // A phone shows draw.io on the whole screen already: no toggle.
    await expect(toggle).toBeHidden();
    expect((await box()).width).toBeGreaterThanOrEqual(viewport.width - 1);
    expect((await box()).height).toBeGreaterThanOrEqual(viewport.height - 1);
    await frame.getByRole("button", { name: "Speichern und beenden" }).click();
    await expect(dialog).toHaveCount(0);
    expect(errors).toEqual([]);
    return;
  }

  // Not maximized at first: a margin around the dialog.
  expect((await box()).width).toBeLessThan(viewport.width - 20);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  // Unsaved changes in draw.io …
  await frame.getByRole("button", { name: "Ändern" }).click();
  // … the keyboard toggles: the whole window, draw.io is not reloaded.
  await toggle.focus();
  await page.keyboard.press("Enter");
  const restore = dialog.getByRole("button", { name: "Verkleinern", exact: true });
  await expect(restore).toHaveAttribute("aria-pressed", "true");
  await expect(dialog).toHaveClass(/drawio-maximized/);
  await expect.poll(async () => (await box()).width).toBeGreaterThanOrEqual(viewport.width - 1);
  expect((await box()).height).toBeGreaterThanOrEqual(viewport.height - 1);
  expect((await box()).x).toBeLessThanOrEqual(0.5);
  expect(opened.length).toBe(1);
  await expect(frame.locator("#loaded")).toHaveText("neu");
  expect(await page.evaluate(() => localStorage.getItem("flowplan.drawio-maximized"))).toBe("1");
  // Esc still asks before throwing the changes away (the themed question,
  // #696); Escape there cancels, and staying keeps them.
  await restore.focus();
  await page.keyboard.press("Escape");
  const question = page.getByRole("alertdialog", { name: "Änderungen am Diagramm verwerfen?" });
  await expect(question).toBeVisible();
  await expect(question.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(restore).toBeFocused();
  await expect(dialog).toBeVisible();
  await expect(frame.locator("#loaded")).toHaveText("neu");
  // The question's closing overlay still lies over the frame.
  await animationsDone(page);
  await frame.getByRole("button", { name: "Speichern und beenden" }).click();
  await expect(dialog).toHaveCount(0);
  const block = page.getByLabel("Dokumentinhalt", { exact: true }).locator(".drawio-block");
  await expect(block).toHaveAttribute("data-drawio-state", "ready");

  // The next diagram opens maximized, also after a reload; restoring sticks too.
  await page.reload();
  await block.dblclick();
  await expect(frame.locator("#loaded")).toHaveText(`geladen: ${FIRST}`);
  await expect(dialog).toHaveClass(/drawio-maximized/);
  await restore.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await box()).width).toBeLessThan(viewport.width - 20);
  expect(await page.evaluate(() => localStorage.getItem("flowplan.drawio-maximized"))).toBeNull();
  await frame.getByRole("button", { name: "Beenden", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});

// The template "Diagramm-Seite": a full-width page with one empty diagram;
// draw.io opens right away for it.
test("the Diagramm-Seite template creates a full-width page with a diagram and opens draw.io", async ({ page }, info) => {
  const f = await fixture(page, `draw.io Vorlage ${info.project.name} ${Date.now()}`);
  test.skip(!f.drawio, "DRAWIO_URL is not usable on this server.");
  await standIn(page, f.drawio);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const title = `Ablauf ${info.project.name} ${Date.now()}`;
  if (info.project.name === "desktop") {
    await page.goto("/#home");
    await page.locator(".sidebar-new-page").click({ modifiers: ["Shift"] });
    const create = page.getByRole("dialog", { name: "Neue Seite" });
    await create.getByRole("radio", { name: /Aus Vorlage/ }).click();
    const gallery = page.getByRole("dialog", { name: "Vorlagen" });
    await gallery.getByRole("button", { name: "Wissen & Dokumentation", exact: true }).click();
    await gallery.locator(".template-grid > button", { hasText: "Diagramm-Seite" }).click();
    await create.getByPlaceholder("Wie heißt deine Seite?").fill(title);
    await create.getByRole("button", { name: "Seite erstellen" }).click();
  } else {
    // From the public gallery ("In meinem Arbeitsbereich verwenden"): "Neue
    // Seite" with the template chosen (#213).
    await page.goto("/?useTemplate=starter:diagram");
    const create = page.getByRole("dialog", { name: "Neue Seite" });
    await create.getByPlaceholder("Wie heißt deine Seite?").fill(title);
    await create.getByRole("button", { name: "Seite erstellen" }).click();
  }
  const dialog = page.getByRole("dialog", { name: "draw.io-Diagramm", exact: true });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  const frame = dialog.frameLocator("iframe");
  // The page's own empty diagram, not a new one below it.
  await expect(frame.locator("#loaded")).toHaveText("neu");
  await frame.getByRole("button", { name: "Speichern und beenden" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".page-content.full-width")).toBeVisible();
  const blocks = page.getByLabel("Dokumentinhalt", { exact: true }).locator(".drawio-block");
  await expect(blocks).toHaveCount(1);
  await expect(blocks).toHaveAttribute("data-drawio-state", "ready");
  const shown = /page=([^&]+)/.exec(page.url())![1];
  const read = async () => (await page.request.get(`/api/pages/${shown}`)).json();
  await expect.poll(async () => z.string().parse((await read()).html).match(/data-drawio=/g)?.length, { timeout: 20_000 }).toBe(1);
  // Saved shortly after (at most once a second while alone, #515).
  await expect.poll(async () => z.string().parse((await read()).html), { timeout: 10_000 }).toContain("erste");
  expect((await read()).page.full_width).toBe(1);
  expect((await read()).page.title).toBe(title);
  // Opening the page again does not open draw.io again.
  await page.reload();
  await expect(blocks).toHaveAttribute("data-drawio-state", "ready", { timeout: 30_000 }); // The editor loads anew.
  await page.waitForTimeout(1000);
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});
