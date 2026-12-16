import { parsedJson } from "../../modules/shared/json-value";
import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";

// Quick capture "As a task" into a page (#1111): the second task joins the
// task list the first one started instead of a task list of its own – also
// in an editor that has the page open (the change comes through Yjs), and
// after a reload. Undo takes back only the joined item.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const today = new Date().toISOString().slice(0, 10);

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return z.looseObject({}).parse(await response.json());
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const host = z.object({ id: z.string() }).parse(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: `Erfasst ${Date.now()}` }));
  const { htmlState } = await import("../../modules/document-model/document-server");
  const generation = (await (await page.request.get(`/api/pages/${host.id}`)).json()).generation;
  await command({ action: "document.sync", pageId: host.id, generation, update: Buffer.from(htmlState("<p>Notizen</p>")).toString("base64") });
  await page.addInitScript(() => {
    const hide = () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.append(style);
    };
    if (document.head) hide();
    else document.addEventListener("DOMContentLoaded", hide);
  });
  return host.id;
}
async function open(page: Page, pageId: string) {
  await page.goto(`/#page=${pageId}`);
  const welcome = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
  if (await welcome.waitFor({ timeout: 3000 }).then(() => true, () => false)) await page.keyboard.press("Escape");
  await expect(page.getByLabel("Dokumentinhalt", { exact: true }).getByText("Notizen")).toBeVisible({ timeout: 30_000 });
}
// Per task list of the document: its items' text.
const lists = (page: Page) =>
  page.getByLabel("Dokumentinhalt", { exact: true }).evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>('ul[data-type="taskList"]')].map((ul) =>
      [...ul.querySelectorAll<HTMLElement>(":scope > li[data-checked]")].map((li) => li.querySelector(":scope > div > p")?.textContent || ""),
    ),
  );
const capture = async (page: Page, pageId: string, text: string) => {
  const response = await page.request.post("/api/capture/save", { headers: { origin }, data: { targetId: pageId, text, task: true, today, timeZone: "UTC" } });
  expect(response.ok(), await response.text()).toBe(true);
  return z.looseObject({ kind: z.string(), pageId: z.string(), undo: z.record(z.string(), parsedJson.optional()) }).parse(await response.json());
};

test("quick capture twice into the same page: one task list with two items (#1111)", async ({ page }) => {
  const pageId = await setup(page);
  await open(page, pageId);
  await capture(page, pageId, "Erste Aufgabe");
  await expect.poll(() => lists(page), { timeout: 15_000 }).toEqual([["Erste Aufgabe"]]);
  const second = await capture(page, pageId, "Zweite Aufgabe");
  await expect.poll(() => lists(page), { timeout: 15_000 }).toEqual([["Erste Aufgabe", "Zweite Aufgabe"]]);
  await page.reload();
  await open(page, pageId);
  await expect.poll(() => lists(page)).toEqual([["Erste Aufgabe", "Zweite Aufgabe"]]);
  // Undo: only the joined item goes.
  const undone = await page.request.post("/api/capture/undo", { headers: { origin }, data: { kind: "append", pageId: second.pageId, ...second.undo } });
  expect(await undone.json()).toEqual({ undone: true });
  await expect.poll(() => lists(page), { timeout: 15_000 }).toEqual([["Erste Aufgabe"]]);
});

// #1116: the reminder shorthand of My tasks in quick capture – a chip in the
// preview, the token out of the task's text, a note left as typed.
test("quick capture reads the reminder shorthand of a task, not of a note (#1116)", async ({ page }) => {
  const pageId = await setup(page);
  await open(page, pageId);
  const preview = await (
    await page.request.post("/api/capture/preview", { headers: { origin }, data: { targetId: pageId, text: "Anrufen morgen 15 Uhr !30m", task: true, today, locale: "de" } })
  ).json();
  const chip = z.array(z.looseObject({ kind: z.string(), raw: z.string(), at: z.string().optional() })).parse(preview.chips).find((c) => c.kind === "reminder");
  expect(chip?.raw).toBe("!30m");
  expect(chip?.at).toMatch(/T14:30$/);
  expect(preview.title).toBe("Anrufen");
  const saved = await capture(page, pageId, "Anrufen morgen 15 Uhr !30m");
  expect(z.looseObject({ reminder: z.unknown().optional() }).parse(saved).reminder).toEqual(expect.any(String));
  await expect.poll(() => lists(page), { timeout: 15_000 }).toEqual([["Anrufen"]]);
  const note = await page.request.post("/api/capture/save", { headers: { origin }, data: { targetId: pageId, text: "Gedanke morgen !30m", task: false, today, timeZone: "UTC" } });
  expect(note.ok()).toBe(true);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true }).getByText("Gedanke morgen !30m")).toBeVisible({ timeout: 15_000 });
});
