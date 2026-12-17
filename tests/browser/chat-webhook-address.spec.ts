import { test, expect } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { z } from "zod";
import { createdResult } from "../helpers/created-result";
import { bootstrapId } from "../helpers/bootstrap-result";

// A channel's webhooks (#1234, modules/chat/ui/channel-settings.tsx,
// WebhooksSection): the address of a new or regenerated webhook is in the
// command's answer only. When the list's reload after the command fails,
// the address still shows, and it is the one that posts.
test("a webhook's new address shows even when the list's reload fails", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `chat-webhook:${uid}`, "Olga Ost", `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  await page.context().addInitScript(() => localStorage.setItem("flowplan-offline-offer", "never"));
  await page.goto(`${origin}/#home`);
  await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 60_000 });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const wid = bootstrapId(boot.workspace);
  const command = async <Input extends { action: string }>(data: Input) => {
    const answer = await page.request.post("/api/command", { headers: { origin }, data });
    expect(answer.ok(), await answer.text()).toBe(true);
    return await answer.json();
  };
  await command({ action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
  const space = z.array(z.looseObject({ id: z.string(), deleted_at: z.string().nullable().optional(), private: z.number().optional() })).parse(boot.spaces).find((s) => !s.deleted_at && !s.private)!;
  const channelId = createdResult(await command({ action: "chat.channel.create", spaceId: space.id, name: "alerts" })).id;

  await page.goto(`${origin}/#chat/${channelId}`);
  await page.reload();
  await page.getByRole("button", { name: "Einstellungen der Unterhaltung" }).click({ timeout: 60_000 });
  const dialog = page.getByRole("dialog", { name: /Kanaleinstellungen/ });
  await dialog.getByRole("tab", { name: "Webhooks" }).click();
  await expect(dialog.getByText("Noch keine Webhooks.")).toBeVisible();

  // From here on every reload of the list fails.
  let refused = 0;
  await page.route(
    (url) => url.pathname === "/api/chat/webhooks" && url.searchParams.has("channel"),
    async (route) => {
      refused++;
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Internal error" }) });
    },
  );
  const address = dialog.getByRole("textbox", { name: "Adresse des Webhooks" });
  const post = async (url: string, text: string) => (await page.request.post(url, { data: { text } })).status();

  // A new webhook: its address, though the list could not be reloaded.
  await dialog.getByLabel("Name", { exact: true }).fill("Alertmanager");
  await dialog.getByRole("button", { name: "Erstellen" }).click();
  await expect(address).toHaveValue(/\/api\/chat\/webhooks\/\S+$/);
  const first = await address.inputValue();
  await expect.poll(() => refused).toBeGreaterThanOrEqual(1);
  // The empty list from before is not kept beside the new address.
  await expect(dialog.getByText("Noch keine Webhooks.")).toHaveCount(0);

  // Regenerate (from a list that loads once more): the new address shows,
  // the old one stops, the new one posts.
  await page.unrouteAll();
  await dialog.getByRole("tab", { name: "Verlauf" }).click();
  await dialog.getByRole("tab", { name: "Webhooks" }).click();
  await expect(dialog.getByText("Alertmanager", { exact: true })).toBeVisible();
  refused = 0;
  await page.route(
    (url) => url.pathname === "/api/chat/webhooks" && url.searchParams.has("channel"),
    async (route) => {
      refused++;
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Internal error" }) });
    },
  );
  await dialog.getByRole("button", { name: "Neu erzeugen" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Neu erzeugen" }).click();
  await expect(address).not.toHaveValue(first);
  await expect(address).toHaveValue(/\/api\/chat\/webhooks\/\S+$/);
  await expect.poll(() => refused).toBeGreaterThanOrEqual(1);
  const second = await address.inputValue();
  expect(await post(first, "alt")).toBeGreaterThanOrEqual(400);
  expect(await post(second, "neu")).toBeLessThan(300);
  expect(errors).toEqual([]);
});
