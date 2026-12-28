import { expect, type Page } from "@playwright/test";
import * as Y from "yjs";
import { commandSaves, createPage, dataLossTests, saves, goTo, keptOrSaved, toldOverwritten, type Editor, type Server } from "./data-loss";

// A whiteboard (components/whiteboard/whiteboard.tsx): the text of a sticky
// note. The shared table of disturbances: ./data-loss.ts.
const board = (page: Page) => page.getByLabel("Whiteboard", { exact: true });
const note = (page: Page, n = 0) => board(page).locator(".wb-sticky").nth(n);

async function whiteboard(server: Server): Promise<Editor> {
  const { id } = await createPage(server, "whiteboard", "Verlust Whiteboard");
  const read = async () => {
    const { whiteboard: stored, snapshots } = await (await server.request.get(`/api/pages/${id}`)).json();
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(stored.state, "base64"));
    return { doc, generation: stored.generation as string, snapshots: snapshots as { id: string; kind?: string; title: string }[] };
  };
  const texts = async () => [...(await read()).doc.getMap<Y.Map<unknown>>("items").values()].map((item) => String(item.get("text") ?? ""));
  const { doc, generation } = await read();
  const sticky = (x: number, text: string) => new Y.Map<unknown>(Object.entries({ type: "sticky", x, y: 60, w: 160, h: 160, z: 1, text }));
  doc.getMap("items").set("note-1", sticky(60, "Eins"));
  doc.getMap("items").set("note-2", sticky(320, "Zwei"));
  await server.command({ action: "whiteboard.sync", pageId: id, generation, update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64") });
  await server.command({ action: "page.snapshot", pageId: id });
  const at = (page: Page, text: string) => board(page).locator(".wb-sticky", { hasText: text });
  const write = async (page: Page, into: string, text: string) => {
    // Enter opens the selected note's text, as for every element.
    await at(page, into).click();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("textbox", { name: "Text bearbeiten" })).toBeFocused();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.type(` ${text}`);
  };
  const editor: Editor = {
    isSave: (request) => commandSaves("whiteboard.sync")(request) && (request.postData() || "").includes('"update"'),
    open: async (page) => {
      await goTo(page, `#page=${id}`);
      await expect(at(page, "Eins")).toBeVisible({ timeout: 30_000 });
      await expect(at(page, "Zwei")).toBeVisible();
    },
    type: async (page, text, typed) => {
      await write(page, "Eins", text);
      if (typed === "done") await page.keyboard.press("Escape");
    },
    shows: (page, text) => expect(at(page, text)).toHaveCount(1, { timeout: 20_000 }),
    waiting: (page) => expect(board(page).getByText(/^(Offline|Nicht gespeichert|Verbindung unterbrochen – wird wiederholt …)$/).first()).toBeAttached({ timeout: 20_000 }),
    saved: (page) => expect(board(page).getByText("Gespeichert", { exact: true }).first()).toBeAttached({ timeout: 40_000 }),
    arrived: (text, timeout) => expect.poll(async () => (await texts()).join("|").split(text).length - 1, { timeout }).toBe(1),
    unsent: "kept",
    // Kept a fifth of a second after the last key.
    held: (page) => keptOrSaved(page, board(page).getByText("Gespeichert", { exact: true })),
    together: async (page, other) => {
      // Two notes: both.
      await Promise.all([write(page, "Eins", "links"), write(other, "Zwei", "rechts")]);
      await expect.poll(async () => (await texts()).sort(), { timeout: 30_000 }).toEqual(["Eins links", "Zwei rechts"]);
      await Promise.all([page.keyboard.press("Escape"), other.keyboard.press("Escape")]);
      await expect(note(other, 0)).toContainText("links");
      // The same note at the same moment: one text stays, the same for
      // everybody, and the one whose text went is told. The text of an
      // element is one value, not letters.
      // Neither hears of the other before both have written.
      const lines = await Promise.all([page, other].map((tab) => saves(tab.context(), editor, "lose")));
      await Promise.all([write(page, "Eins", "A"), write(other, "Eins", "B")]);
      await Promise.all([page.keyboard.press("Escape"), other.keyboard.press("Escape")]);
      await Promise.all(lines.map((line) => line.back()));
      await Promise.all([editor.saved(page), editor.saved(other)]);
      await expect.poll(async () => (await texts()).filter((t) => t.startsWith("Eins links ")).map((t) => t.slice(11)).join("|"), { timeout: 20_000 }).toMatch(/^(A|B)$/);
      const winner = (await texts()).find((t) => t.startsWith("Eins links "))!;
      for (const tab of [page, other]) await expect(at(tab, winner)).toHaveCount(1, { timeout: 20_000 });
      await toldOverwritten(winner, [[page, "Eins links A"], [other, "Eins links B"]]);
    },
    replaced: async (page, text, back) => {
      await server.command({ action: "snapshot.restore", pageId: id, snapshotId: (await read()).snapshots.at(-1)!.id });
      await back();
      // Kept as a version, and told; the board stays as it was restored.
      await expect(page.getByText("Nicht gesendete Änderungen als Version gesichert")).toBeVisible({ timeout: 60_000 });
      await expect(page.locator(".topbar .unsent-note-button")).toHaveCount(0, { timeout: 20_000 });
      expect((await texts()).join()).not.toContain(text);
      const kept = (await read()).snapshots.find((s) => s.kind === "unsent")!;
      expect(kept.title).toContain("Nicht gesendete Änderungen von");
      // Restored, it is back.
      await server.command({ action: "snapshot.restore", pageId: id, snapshotId: kept.id });
      await editor.arrived(text, 20_000);
    },
  };
  return editor;
}

dataLossTests("Whiteboard", whiteboard);
