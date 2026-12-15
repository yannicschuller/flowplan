import { boardInsert } from "./whiteboard-ui";
import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import type { JsonValue } from "../../modules/shared/json-value";

// "Relationen als Diagramm" (#1073, #1075, #1076): a family database with
// Eltern ⇄ Kinder and Partner; the board gets the records as live cards
// with connectors in a frame named after the start record, and
// "Aktualisieren" on the frame adds a child created afterwards.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.onboarded", workspaceId: boot.workspace.id });
  const space = boot.spaces[0].id;
  // page.create answers with the id only; the title is the one sent.
  const title = `Familie ${Date.now()}`;
  const people = { ...createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: space, title, kind: "database" })), title };
  const database = async () => (await (await page.request.get(`/api/pages/${people.id}`)).json()).database;
  let d = await database();
  await command({
    action: "database.update",
    pageId: people.id,
    version: d.version,
    views: d.views,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "parents", name: "Eltern", type: "relation", relationPage: people.id },
      { id: "partner", name: "Partner", type: "relation", relationPage: people.id },
    ],
  });
  d = await database();
  await command({ action: "database.update", pageId: people.id, version: d.version, views: d.views, fields: d.fields, relation: { fieldId: "parents", enabled: true, name: "Kinder", targetVersion: d.version } });
  const row = async (cells: Record<string, JsonValue | undefined>) => createdResult(await command({ action: "row.create", pageId: people.id, cells })).id;
  const oma = await row({ title: "Oma" });
  const opa = await row({ title: "Opa", partner: [oma] });
  const anna = await row({ title: "Anna", parents: [oma, opa] });
  await row({ title: "Ben", parents: [anna] });
  const board = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: space, title: `Stammbaum ${Date.now()}`, kind: "whiteboard" });
  return { people, board, row, anna };
}

test("relations as diagram: a family tree of live record cards, refreshed from its frame", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Desktop panels");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { people, board, row, anna } = await setup(page);
  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  await expect(wb.locator(".wb-canvas")).toBeVisible();

  await boardInsert(wb, "Relationen als Diagramm …");
  const dialog = page.getByRole("dialog", { name: "Relationen als Diagramm" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Datenbanken suchen" }).fill(people.title);
  await dialog.getByRole("button", { name: new RegExp(people.title) }).click();
  await dialog.getByRole("button", { name: /^Anna/ }).click();
  await expect(dialog.getByText("Anna", { exact: true })).toBeVisible();
  // Relations of the start database are offered; Eltern leads up, Kinder down, Partner beside.
  const props = dialog.getByRole("group", { name: "Relationen folgen" });
  await expect(props.getByRole("checkbox", { name: /Eltern/ })).toBeChecked();
  await expect(props.getByRole("checkbox", { name: /Kinder/ })).toBeChecked();
  await expect(props.getByRole("checkbox", { name: /Partner/ })).toBeChecked();
  await expect(dialog.getByRole("combobox", { name: "Richtung von „Eltern“" })).toHaveValue("up");
  await expect(dialog.getByRole("combobox", { name: "Richtung von „Kinder“" })).toHaveValue("down");
  await expect(dialog.getByRole("combobox", { name: "Richtung von „Partner“" })).toHaveValue("beside");
  await dialog.getByRole("checkbox", { name: "Linien beschriften" }).check();
  await dialog.getByRole("button", { name: "Einfügen" }).click();
  await expect(dialog).toHaveCount(0);

  // Four records, each once; Eltern ⇄ Kinder drawn once per link, plus the partners.
  await expect(wb.locator(".wb-card")).toHaveCount(4);
  for (const name of ["Oma", "Opa", "Anna", "Ben"]) await expect(wb.locator(".wb-card", { hasText: name })).toHaveCount(1);
  await expect(wb.locator(".wb-connector")).toHaveCount(4);
  await expect(page.getByText(/Diagramm eingefügt: 4 Einträge, 4 Verbindungen/)).toBeVisible();
  // Parents above the start record, its child below. All tops read at
  // once: the view may still be moving to fit the new frame in.
  const tops: Record<string, number> = await wb.evaluate((board) =>
    Object.fromEntries(
      [...board.querySelectorAll(".wb-card")].map((card) => [
        ["Oma", "Opa", "Anna", "Ben"].find((name) => card.textContent?.includes(name)) ?? "",
        card.getBoundingClientRect().top,
      ]),
    ),
  );
  expect(tops.Oma).toBeLessThan(tops.Anna);
  expect(tops.Anna).toBeLessThan(tops.Ben);
  expect(Math.abs(tops.Oma - tops.Opa)).toBeLessThan(2);
  // A child added afterwards …
  await row({ title: "Clara", parents: [anna] });

  // The frame, named after the start record, re-runs the graph.
  // The inserted diagram is still selected as a whole: Escape, then the
  // frame alone by its title bar (the caret at its start folds the frame).
  await page.keyboard.press("Escape");
  await wb.locator(".wb-frame-title", { hasText: "Anna" }).first().click();
  await wb.getByRole("button", { name: "Aktualisieren" }).click();
  await expect(wb.locator(".wb-card", { hasText: "Clara" })).toHaveCount(1);
  await expect(wb.locator(".wb-card")).toHaveCount(5);
  await expect(page.getByText("1 neuer Eintrag hinzugefügt")).toBeVisible();
  await wb.getByRole("button", { name: "Neu anordnen" }).click();
  await expect(wb.locator(".wb-card")).toHaveCount(5);
  expect(errors).toEqual([]);
});
