import { parsedJson } from "../../modules/shared/json-value";
import { z } from "zod";
// The record's activity beside its comments (#1091, modules/screens/ui/record-activity.tsx):
// "Aktivität" lists the property changes (old → new) and the creation,
// grouped by day; "Verlauf" adds the comments (#1440: and the rest of the
// record's history); the choice stays on reload.
import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.TEST_SHOTS || "";
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { command, boot };
}

test("Aktivität: changes and comments of a record, by day", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await signIn(page);
  const stamp = `${Date.now()}`;
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Aktivität ${stamp}`, kind: "database" });
  const read = async () => z.looseObject({ database: z.looseObject({ version: z.number(), fields: z.array(parsedJson), views: z.array(parsedJson) }), rows: z.array(z.looseObject({ id: z.string(), version: z.number() })) }).parse(await (await page.request.get(`/api/pages/${db.id}`)).json());
  const { database } = await read();
  await command({
    action: "database.update",
    pageId: db.id,
    version: database.version,
    fields: [...database.fields, { id: "state", name: "Stand", type: "select", options: ["Geplant", "Läuft"] }, { id: "notes", name: "Notizen", type: "text" }],
    views: database.views,
  });
  const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Pressemitteilung", state: "Geplant" } });
  const update = async (cells: Record<string, JsonValue>) => {
    const version = (await read()).rows.find((r) => r.id === row.id)!.version;
    await command({ action: "row.update", pageId: db.id, rowId: row.id, version, cells });
  };
  await update({ notes: "Zitate der Testenden fehlen noch; bitte beim Support zwei kurze Aussagen anfragen, am besten noch vor Freitag, damit der Text rechtzeitig fertig wird." });
  await update({ state: "Läuft" });
  await command({ action: "comment.create", pageId: db.id, rowId: row.id, body: "Entwurf liegt bereit." });

  await page.goto(`/#page=${db.id}&row=${row.id}`);
  const record = page.getByRole("dialog", { name: "Eintrag" });
  await expect(record).toBeVisible();
  await expect(record.getByText("Entwurf liegt bereit.")).toBeVisible();
  await record.getByRole("button", { name: "Aktivität", exact: true }).click();
  const feed = record.locator(".record-feed");
  await expect(feed.locator(".record-feed-day h4").first()).toHaveText("Heute");
  // Oldest first, also within one second (modules/databases/record-feed.ts): the notes, then the state.
  await expect(feed.locator(".activity-change").first()).toContainText("Zitate der Testenden");
  await expect(feed.locator(".activity-change").last()).toContainText("Geplant");
  await expect(feed.locator(".activity-change").last()).toContainText("Läuft");
  await expect(feed.locator(".activity-entry").first()).toContainText("hat den Eintrag erstellt");
  await expect(feed.getByText("hat den Eintrag erstellt")).toBeVisible();
  // One row each: the icon, the text wrapping beside it, the time at the right edge.
  const rows = await feed.locator(".activity-entry").evaluateAll((entries) =>
    entries.map((entry) => {
      const box = (selector: string) => entry.querySelector(selector)!.getBoundingClientRect();
      const [icon, line, time] = [box(".activity-icon"), box(".activity-line"), box("time")];
      return { beside: icon.right <= line.left && line.right <= time.left, sameTop: Math.abs(icon.top - line.top) < 8 && Math.abs(time.top - line.top) < 8, toEdge: entry.getBoundingClientRect().right - time.right };
    }),
  );
  expect(rows).toHaveLength(3);
  for (const r of rows) {
    expect(r.beside && r.sameTop, JSON.stringify(rows)).toBe(true);
    expect(r.toEdge).toBeLessThan(2);
  }
  // Activity alone: no comments, no composer.
  await expect(feed.getByText("Entwurf liegt bereit.")).toHaveCount(0);
  await record.getByRole("button", { name: "Verlauf", exact: true }).click();
  await expect(feed.getByText("Entwurf liegt bereit.")).toBeVisible();
  await expect(feed.locator(".activity-entry").first()).toBeVisible();
  if (shots) await feed.screenshot({ path: `${shots}/1091-activity.png` });
  // Remembered on this device.
  await page.reload();
  await expect(page.getByRole("dialog", { name: "Eintrag" }).getByRole("button", { name: "Verlauf", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});
