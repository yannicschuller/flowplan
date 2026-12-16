import { z } from "zod";
import { test, expect } from "@playwright/test";
import * as Y from "yjs";
import { boardInsert } from "./whiteboard-ui";
import { createdResult } from "../helpers/created-result";

// #1086: "Seite verknüpfen" on a whiteboard finds a database record by its
// title (with its database and icon) and inserts it as a record card; a
// mention of a page and of a record in a sticky note shows the target's
// icon before the title. SHOT_DIR=<folder>: screenshots (light and dark).

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("a record found by search becomes a card; mentions show their icon", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const tag = `${info.project.name}${Date.now()}`;
  const create = async (title: string, kind = "document") =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind })).id;
  const plan = await create(`Plan ${tag}`);
  await command({ action: "page.update", pageId: plan, patch: { icon: "🚀" } });
  const db = await create(`Orte ${tag}`, "database");
  const created = await command({ action: "row.create", pageId: db, cells: { title: `Heizraum ${tag}` } });
  const rowId = z.string().parse(created.id ?? created.row?.id);
  const rows = z.array(z.looseObject({ id: z.string(), version: z.number() })).parse((await (await page.request.get(`/api/pages/${db}`)).json()).rows);
  await command({ action: "row.appearance", pageId: db, rowId, version: rows.find((r) => r.id === rowId)!.version, icon: "🔥" });
  const board = await create(`Board ${tag}`, "whiteboard");
  // A note with a mention of the page and of the record.
  const data = await (await page.request.get(`/api/pages/${board}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  const note = new Y.Map<unknown>();
  const text = `Siehe [Plan](/#page=${plan}) und [Heizraum](/#page=${db}&row=${rowId})`;
  for (const [k, v] of Object.entries({ type: "sticky", x: -330, y: -90, w: 260, h: 180, z: 1, text, fill: "#fff6b6" })) note.set(k, v);
  doc.getMap("items").set("note", note);
  await command({ action: "whiteboard.sync", pageId: board, generation: data.whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });

  await page.goto(`/#page=${board}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  const sticky = wb.locator(".wb-sticky", { hasText: "Siehe" });
  await expect(sticky).toBeVisible();
  // The mentions show the page's and the record's own icon, no style attribute.
  const pageIcon = sticky.getByRole("link", { name: "Plan" }).locator(".wb-mention-icon");
  const recordIcon = sticky.getByRole("link", { name: "Heizraum" }).locator(".wb-mention-icon");
  await expect(pageIcon).toHaveAttribute("data-link-icon", "🚀", { timeout: 15_000 });
  await expect(recordIcon).toHaveAttribute("data-link-icon", "🔥", { timeout: 15_000 });
  await expect(recordIcon).toHaveText("🔥");
  expect(await recordIcon.getAttribute("style")).toBeNull();
  // As large as the text around it (both scaled by the board's zoom).
  const ratio = await recordIcon.evaluate((el) => {
    const glyph = el.querySelector(".page-link-glyph")!.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el.parentElement!.lastChild!);
    return glyph.height / range.getBoundingClientRect().height;
  });
  expect(ratio).toBeGreaterThan(0.6);
  expect(ratio).toBeLessThan(1.2);

  const shots = process.env.SHOT_DIR;
  if (shots) {
    await page.screenshot({ path: `${shots}/1086-mention-light-${info.project.name}.png` });
    await page.emulateMedia({ colorScheme: "dark" });
    // The mention keeps the note's text colour on the dark canvas.
    const link = sticky.getByRole("link", { name: "Heizraum" });
    await expect.poll(() => link.evaluate((el) => getComputedStyle(el).color === getComputedStyle(el.parentElement!).color)).toBe(true);
    await page.screenshot({ path: `${shots}/1086-mention-dark-${info.project.name}.png` });
    await page.emulateMedia({ colorScheme: "light" });
  }

  // "Seite verknüpfen" finds the record by its title.
  await boardInsert(wb, "Seite verknüpfen");
  const dialog = page.getByRole("dialog", { name: "Seite verknüpfen" });
  const search = dialog.getByLabel("Seiten und Einträge suchen");
  await expect(search).toHaveAttribute("placeholder", "Seite, Datenbank, Whiteboard oder Eintrag suchen …");
  await search.fill(`Heizraum ${tag}`);
  const hit = dialog.locator(".wb-card-record", { hasText: `Heizraum ${tag}` });
  await expect(hit).toBeVisible({ timeout: 15_000 });
  await expect(hit).toContainText(`Eintrag in „Orte ${tag}“`);
  await expect(hit).toContainText("🔥");
  if (shots) await page.screenshot({ path: `${shots}/1086-search-${info.project.name}.png` });
  await hit.click();
  await expect(dialog).toBeHidden();
  // The same record card as through its database.
  const card = wb.locator(".wb-row-card", { hasText: `Heizraum ${tag}` });
  await expect(card).toBeVisible({ timeout: 15_000 });
  // Stored: the same card as through its database.
  const storedCards = async () => {
    const stored = await (await page.request.get(`/api/pages/${board}`)).json();
    const after = new Y.Doc();
    Y.applyUpdate(after, Buffer.from(stored.whiteboard.state, "base64"));
    return [...after.getMap<Y.Map<unknown>>("items").values()].filter((i) => i.get("type") === "card").map((c) => [c.get("pageId"), c.get("rowId")]);
  };
  await expect.poll(storedCards, { timeout: 15_000 }).toEqual([[db, rowId]]);

  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: board });
});
