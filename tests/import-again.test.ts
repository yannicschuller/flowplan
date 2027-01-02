// An import that broke off, started again in the same tab (#2081): the person
// says whether only the rest comes in or everything again
// (components/import-again.ts), and the import's own messages name what was
// there already and what may still come in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, mount, pass, until, win } from "./helpers/react-page";

const { createElement: h } = await import("react");
const { ConfirmHost } = await import("../components/confirm-dialog");
const { default: ImportMapping } = await import("../components/import-mapping");
const { StudyImport } = await import("../components/study/import");
const { importRun } = await import("../lib/upload-retry");
const { recordsDeleted, rowsImport } = await import("../lib/unfinished-imports");

const host = mount();
await host.draw(h(ConfirmHost));
test.after(() => host.end());
const question = () => document.querySelector<HTMLElement>("[data-confirm-dialog]");
const named = (name: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
async function press(name: string, within: ParentNode = document) {
  const button = named(name, within);
  assert.ok(button, `the button "${name}"`);
  await act(async () => button!.click());
  await pass();
}

test("the same file after an import that broke off: cancelled nothing starts, only the rest keeps what is in, everything again forgets it", async () => {
  const { draw, end } = mount();
  // What each start found of the first batch.
  const starts: string[] = [];
  let stays = 0;
  await draw(
    h(ImportMapping, {
      pageId: "p1",
      data: { columns: ["Name", "Farbe"], rows: [{ Name: "Zeile", Farbe: "Rot" }] },
      fields: [{ id: "title", name: "Name", type: "text" }],
      canCreate: true,
      onImport: async (_mapped, _progress, _signal, _askUnread, identity) => {
        const run = importRun(rowsImport("p1", identity));
        let found = "sent";
        await run.send({ rows: 1 }, async () => ({ imported: 1 }), { onKnown: () => (found = "known") });
        starts.push(found);
        run.end(false);
        throw new Error("broke off");
      },
      onClose: () => assert.fail("closed"),
      onError: () => void stays++,
    }),
  );
  const start = async () => {
    await act(async () => document.querySelector<HTMLFormElement>("form.import-mapping")!.requestSubmit());
    await pass();
  };
  await start();
  assert.deepEqual([starts, question()], [["sent"], null]);

  await start();
  assert.match(question()!.textContent!, /Dieser Import ist schon einmal abgebrochen/);
  assert.deepEqual([...question()!.querySelectorAll("button")].map((b) => b.textContent), ["Abbrechen", "Alles noch einmal", "Nur den Rest"]);
  assert.match(named("Nur den Rest", question()!)!.className, /\bprimary\b/);
  await press("Abbrechen", question()!);
  assert.deepEqual([starts, question()], [["sent"], null]);

  await start();
  await press("Nur den Rest", question()!);
  assert.deepEqual(starts, ["sent", "known"]);
  await start();
  await press("Alles noch einmal", question()!);
  assert.deepEqual(starts, ["sent", "known", "sent"]);
  assert.equal(stays, 3);
  await end();
});

test("cards: cancelled while the server is still at it, the dialog says what may come in; only new cards are counted", async () => {
  const { draw, end } = mount();
  const fields = [
    { id: "title", name: "Begriff", type: "text" as const },
    { id: "back", name: "Antwort", type: "text" as const },
  ];
  let answer: (() => void) | null = null;
  let closed = 0;
  const done: number[] = [];
  const show = (open: boolean) =>
    draw(
      h(StudyImport, {
        open,
        onClose: () => void closed++,
        database: { page_id: "deck", fields, views: [], version: 1 } as never,
        settings: { version: 1, type: { fixed: "basic" }, front: { field: "title" }, back: { field: "back" } } as never,
        send: async () => (await new Promise<void>((ready) => (answer = ready)), { imported: 2 }),
        onDone: (count) => void done.push(count),
      }),
    );
  const wizard = () => document.querySelector<HTMLElement>(".study-import")!;
  const fill = async () => {
    const area = wizard().querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")!.set!.call(area, "hola\thallo\nperro\tHund");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await until(() => assert.ok(named("2 Karten importieren", wizard())));
  };
  await show(true);
  await fill();
  await press("2 Karten importieren", wizard());
  await press("Abbrechen", wizard());
  await until(() => assert.match(wizard().querySelector('[role="alert"]')?.textContent ?? "", /Die Einträge 1–2 können noch dazukommen\./));
  assert.equal(closed, 0);

  // The late answer: they are in, so the next try asks, and counts none.
  await act(async () => answer!());
  await show(false);
  await show(true);
  await fill();
  await press("2 Karten importieren", wizard());
  await press("Nur den Rest", question()!);
  await until(() => assert.deepEqual(done, [0]));

  // Nothing known to be in: asked only after records were deleted there.
  await fill();
  await press("2 Karten importieren", wizard());
  await press("Abbrechen", wizard());
  await until(() => assert.match(wizard().querySelector('[role="alert"]')?.textContent ?? "", /können noch dazukommen/));
  await press("2 Karten importieren", wizard());
  assert.equal(question(), null);
  await press("Abbrechen", wizard());
  await until(() => assert.equal(named("Abbrechen", wizard())?.disabled, false));
  recordsDeleted({ action: "row.delete", pageId: "deck" });
  await press("2 Karten importieren", wizard());
  assert.ok(question());
  await press("Abbrechen", question()!);
  await end();
});
