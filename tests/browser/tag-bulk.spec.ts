import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";

// Several tags at once (#1874): chosen in Settings → Tags & Eigenschaften,
// merged and deleted in dialogs with where they are used, and the unused
// ones listed before anything goes. A person and a workspace of their own:
// deleting unused tags goes over the whole workspace.
async function setup(page: Page) {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout=5000;");
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `tag-bulk:${uid}`, "Tina Tag", `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  } finally {
    db.close();
  }
  await page.addInitScript(() => localStorage.setItem("flowplan-offline-offer", "never"));
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const send = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const workspaceId = (await send({ action: "workspace.create", name: "Agentur" })).id as string;
  const command = (data: Record<string, unknown>) => send({ workspaceId, ...data });
  const boot = await (await page.request.get(`/api/bootstrap?workspace=${workspaceId}`)).json();
  const spaceId = boot.spaces[0].id as string;
  const ids: Record<string, string> = {};
  for (const name of ["Kunde", "kunde alt", "Kunden", "Import 1", "Import 2", "Idee"]) ids[name] = (await command({ action: "tag.save", name })).id;
  const doc = (await command({ action: "page.create", spaceId, title: "Angebot", kind: "document" })).id as string;
  await command({ action: "page.properties", pageId: doc, tags: [ids.Kunden, ids.Idee] });
  const names = async () => ((await (await page.request.get(`/api/tags?workspace=${workspaceId}`)).json()) as { tags: { name: string }[] }).tags.map((x) => x.name).sort();
  await page.goto("/#settings/tags");
  await expect(page.locator(".tag-settings-row")).toHaveCount(6);
  return { names };
}
const bar = (page: Page) => page.getByRole("region", { name: "Aktionen für mehrere Tags" });
const pick = async (page: Page, ...names: string[]) => {
  for (const name of names) await page.getByRole("checkbox", { name: `${name} auswählen`, exact: true }).check();
};

test("several tags become one, others are deleted together", async ({ page }) => {
  const { names } = await setup(page);
  await pick(page, "kunde alt", "Kunden");
  await expect(bar(page)).toContainText("2 ausgewählt");
  await bar(page).getByRole("button", { name: "Zusammenführen …" }).click();
  const merge = page.getByRole("dialog", { name: "2 Tags zusammenführen" });
  await expect(merge.getByRole("list", { name: "Betroffene Tags" })).toContainText("1 Seite");
  await merge.getByRole("searchbox", { name: "Ziel-Tag suchen" }).fill("kunde");
  await merge.getByRole("radio", { name: /^Kunde A/ }).check();
  await merge.getByRole("button", { name: "In „Kunde“ zusammenführen" }).click();
  await expect(merge).toHaveCount(0);
  await expect(page.locator(".tag-settings-row")).toHaveCount(4);
  expect(await names()).toEqual(["Idee", "Import 1", "Import 2", "Kunde"]);

  // "Alle auswählen" takes what the search shows.
  await page.getByRole("searchbox", { name: "Tags suchen" }).fill("import");
  await expect(page.locator(".tag-settings-row")).toHaveCount(2);
  await bar(page).getByRole("checkbox", { name: "Alle auswählen (2)" }).check();
  await bar(page).getByRole("button", { name: "Löschen …" }).click();
  const remove = page.getByRole("dialog", { name: "2 Tags löschen" });
  await expect(remove).toContainText("Keiner dieser Tags wird benutzt.");
  await remove.getByRole("button", { name: "2 Tags löschen" }).click();
  await expect(remove).toHaveCount(0);
  await expect.poll(names).toEqual(["Idee", "Kunde"]);
});

test("unused tags are listed before they go, and one can stay", async ({ page }) => {
  const { names } = await setup(page);
  await bar(page).getByRole("button", { name: "Unbenutzte Tags löschen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Unbenutzte Tags löschen" });
  await expect(dialog.getByRole("checkbox")).toHaveCount(4);
  await expect(dialog).not.toContainText("Idee");
  await dialog.getByRole("checkbox", { name: /^Import 1/ }).uncheck();
  await dialog.getByRole("button", { name: "3 Tags löschen" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(names).toEqual(["Idee", "Import 1", "Kunden"]);
});
