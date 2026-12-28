import { expect, test, type Page } from "@playwright/test";
import { commandSaves, createPage, dataLossTests, goTo, keptOrSaved, type Editor, type Server } from "./data-loss";

// What waits is sent again after 10 to 30 s, and a test waits for that more than once.
test.describe.configure({ timeout: 180_000 });

// The draft of a workflow (modules/workflows/ui/use-draft.ts): a node's note
// in its panel. The shared table of disturbances: ./data-loss.ts.
const node = (page: Page, label: string) => page.locator(".react-flow__node", { hasText: label });
const status = (page: Page) => page.locator(".wf-draft-state [role=status]");

async function workflow(server: Server): Promise<Editor> {
  const { id } = await createPage(server, "workflow", "Verlust Workflow");
  const start = (n: number, label: string, note: string) => ({ id: `n_start00${n}`, type: "trigger.manual", typeVersion: 1, label, note, position: { x: 0, y: n * 160 }, disabled: false, config: {} });
  const draft = (first: string) => server.command({ action: "workflow.draft", pageId: id, graph: { nodes: [start(1, first, "Eins"), start(2, "Zweiter", "Zwei")], edges: [] } });
  await draft("Erster");
  const nodes = async (): Promise<{ label: string; note: string }[]> => (await (await server.request.get(`/api/pages/${id}`)).json()).workflow.draft.graph.nodes;
  const notes = async () => (await nodes()).map((n) => n.note);
  // The panel of a node, opened if it is not.
  const note = async (page: Page, label: string) => {
    const panel = page.locator(".wf-panel"),
      field = panel.getByLabel("Notiz", { exact: true });
    if (!(await panel.getByLabel("Bezeichnung", { exact: true }).inputValue({ timeout: 500 }).catch(() => "")).startsWith(label)) await node(page, label).click();
    await expect(panel.getByLabel("Bezeichnung", { exact: true })).toHaveValue(label);
    return field;
  };
  const write = async (page: Page, label: string, text: string) => {
    const field = await note(page, label);
    await field.focus();
    // Not with a key: "End" does not move the caret on macOS.
    await field.evaluate((el) => el instanceof HTMLTextAreaElement && el.setSelectionRange(el.value.length, el.value.length));
    await page.keyboard.type(` ${text}`);
  };
  let first = "Erster";
  const editor: Editor = {
    isSave: (request) => commandSaves("workflow.sync")(request) && (request.postData() || "").includes('"update"'),
    open: async (page) => {
      await goTo(page, `#page=${id}`);
      await expect(node(page, "Zweiter")).toBeVisible({ timeout: 30_000 });
    },
    type: async (page, text, typed) => {
      await write(page, first, text);
      if (typed === "done") await page.keyboard.press("Tab");
    },
    shows: async (page, text) => expect(await note(page, first)).toHaveValue(new RegExp(text), { timeout: 20_000 }),
    waiting: (page) => expect(status(page)).toHaveText(/^(Offline|Speichern fehlgeschlagen)$/, { timeout: 20_000 }),
    saved: (page) => expect(status(page)).toHaveText("Gespeichert", { timeout: 40_000 }),
    arrived: (text, timeout) => expect.poll(async () => (await notes()).join("|").split(text).length - 1, { timeout }).toBe(1),
    unsent: "kept",
    held: (page) => keptOrSaved(page, status(page).filter({ hasText: /^Gespeichert$/ })),
    together: async (page, other) => {
      // Two nodes: both.
      await Promise.all([write(page, "Erster", "links"), write(other, "Zweiter", "rechts")]);
      await expect.poll(async () => (await notes()).sort(), { timeout: 30_000 }).toEqual(["Eins links", "Zwei rechts"]);
      await expect(await note(other, "Erster")).toHaveValue("Eins links", { timeout: 20_000 });
      // The same note at the same moment – today's behaviour, an open
      // question: one text stays, the same for everybody, and nobody is told.
      await Promise.all([write(page, "Erster", "A"), write(other, "Erster", "B")]);
      await Promise.all([editor.saved(page), editor.saved(other)]);
      await expect(async () => {
        const winner = (await notes()).find((n) => n.startsWith("Eins links "))!;
        expect(winner).toMatch(/^Eins links [AB]( [AB])?$/);
        for (const tab of [page, other]) expect(await (await note(tab, "Erster")).inputValue()).toBe(winner);
      }).toPass({ timeout: 20_000 });
    },
    // An earlier version brought back goes into the same draft: what is not
    // sent yet comes on top.
    replaced: async (page, text, back) => {
      await draft((first = "Ersetzt"));
      await back();
      await editor.arrived(text, 60_000);
      expect((await nodes()).map((n) => n.label).sort()).toEqual(["Ersetzt", "Zweiter"]);
      await editor.shows(page, text);
    },
  };
  return editor;
}

for (const [title, run] of dataLossTests("Workflow", workflow)) test(title, run);
