import { test, expect, type Locator, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { press } from "./phone-bar";
import { holdRequests } from "./held-upload";

// The general channel of a workspace of a new person.
async function openChat(page: Page) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout=5000;");
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `chat-paste:${uid}`, "Petra Paste", `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  } finally {
    db.close();
  }
  await page.addInitScript(() => localStorage.setItem("flowplan-offline-offer", "never"));
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const command = async (data: object) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  // A new person has no workspace before opening the app: one of their own.
  const wid = (await command({ action: "workspace.create", name: "Chat mit Bildern" })).id as string;
  await command({ action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
  const list = await (await page.request.get(`/api/chat/channels?workspace=${wid}`)).json();
  const general = list.channels.find((c: { general: boolean }) => c.general);
  await page.goto(`/#chat/${general.id}`);
  const field = page.locator(".chat-composer textarea").first();
  await expect(field).toBeEnabled({ timeout: 60_000 });
  return { field, command, general };
}

// Files from the clipboard and dropped files in the chat's field (#1670):
// a pasted picture becomes an attachment and goes out with the message;
// text with a picture of itself (spreadsheet cells) stays text.
test("chat: a pasted picture and a dropped file are attached", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(120_000);
  const { field, command, general } = await openChat(page);

  const files = page.locator(".chat-composer-files");
  const send = (kind: "paste" | "drop", name: string, text = "") =>
    field.evaluate(
      (el, [kind, name, text]) => {
        const data = new DataTransfer();
        const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
        data.items.add(new File([png], name, { type: "image/png" }));
        if (text) data.setData("text/plain", text);
        const event = kind === "paste" ? new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }) : new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true });
        el.dispatchEvent(event);
        return event.defaultPrevented;
      },
      [kind, name, text] as const,
    );
  // Cells of a spreadsheet: the browser pastes the text.
  expect(await send("paste", "cells.png", "A1\tB1")).toBe(false);
  await expect(files).toHaveCount(0);
  expect(await send("paste", "bild.png")).toBe(true);
  await expect(files.getByRole("button", { name: "bild.png entfernen" })).toBeVisible({ timeout: 30_000 });
  expect(await send("drop", "gezogen.png")).toBe(true);
  await expect(files.getByRole("button", { name: "gezogen.png entfernen" })).toBeVisible({ timeout: 30_000 });
  // Small previews (#1692); a click opens the viewer, not a tab.
  await expect(files.locator("img")).toHaveCount(2);
  await files.getByRole("link", { name: "bild.png" }).click();
  const viewer = page.locator(".image-viewer");
  await expect(viewer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(files.locator("img")).toHaveCount(2);
  await field.fill("Mit Bildern");
  await press(page.locator(".chat-composer").first().getByRole("button", { name: "Senden", exact: true }));
  const message = page.locator("[data-chat-message]").filter({ hasText: "Mit Bildern" });
  await expect(message.locator("img[src*='/api/files/']")).toHaveCount(2, { timeout: 30_000 });
  await expect(files).toHaveCount(0);

  // Opened again with the pictures arriving late: the newest message is in
  // view, not cut off by as much as the pictures grew the list.
  for (let i = 0; i < 12; i++) await command({ action: "chat.send", channelId: general.id, messageId: randomUUID(), text: `Nachricht ${i}` });
  await page.route("**/api/files/**", async (route) => {
    await new Promise((done) => setTimeout(done, 1500));
    await route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="teal"/></svg>' });
  });
  await page.reload();
  await expect(message.locator("img[src*='/api/files/']").first()).toBeAttached({ timeout: 30_000 });
  await expect.poll(() => message.locator("img").first().evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 20_000 }).toBeGreaterThan(100);
  await expect.poll(() => page.locator(".chat-messages").evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))).toBeLessThanOrEqual(1);

  // Pictures further up, short messages after them: opening ends at the
  // last message also when several pictures arrive within a few frames.
  await page.unroute("**/api/files/**");
  for (let i = 0; i < 6; i++) {
    expect(await send("paste", `foto-${i}.png`)).toBe(true);
    await expect(files.getByRole("button", { name: `foto-${i}.png entfernen` })).toBeVisible({ timeout: 30_000 });
    await field.fill(`Foto ${i}`);
    await press(page.locator(".chat-composer").first().getByRole("button", { name: "Senden", exact: true }));
    await expect(page.locator("[data-chat-message]").filter({ hasText: `Foto ${i}` }).locator("img[src*='/api/files/']")).toHaveCount(1, { timeout: 30_000 });
  }
  for (let i = 0; i < 5; i++) await command({ action: "chat.send", channelId: general.id, messageId: randomUUID(), text: `kurz ${i}` });
  let late = 0;
  await page.route("**/api/files/**", async (route) => {
    await new Promise((done) => setTimeout(done, 60 + 15 * late++));
    await route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="teal"/></svg>' });
  });
  for (let round = 0; round < 6; round++) {
    late = 0;
    await page.reload();
    const photo = page.locator("[data-chat-message]").filter({ hasText: "Foto 5" }).locator("img").first();
    await expect.poll(() => photo.evaluate((el: HTMLImageElement) => el.naturalWidth), { timeout: 20_000 }).toBeGreaterThan(100);
    await page.waitForTimeout(1500);
    expect(await page.locator(".chat-messages").evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))).toBeLessThanOrEqual(1);
    await expect(page.getByText("kurz 4", { exact: true })).toBeInViewport();
  }
});

const drop = (field: Locator, files: { name: string; type: string; size: number }[]) =>
  field.evaluate((el, files) => {
    const data = new DataTransfer();
    for (const { name, type, size } of files) data.items.add(new File([new Uint8Array(size)], name, { type }));
    el.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  }, files);

test("chat: a file on its way shows its share and can be given up, a refused one stays with its reason", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(120_000);
  const { field } = await openChat(page);
  const composer = page.locator(".chat-composer").first();
  const files = composer.locator(".chat-composer-files");
  const uploads = await holdRequests(page, "**/api/upload");
  await drop(field, [
    { name: "film.mp4", type: "video/mp4", size: 200_000 },
    { name: "notizen.txt", type: "text/plain", size: 20 },
  ]);
  const film = files.getByRole("listitem").filter({ hasText: "film.mp4" });
  await expect(film.getByRole("progressbar", { name: "Hochladen von „film.mp4“" })).toBeVisible();
  await expect(files.getByRole("listitem").filter({ hasText: "notizen.txt" })).toContainText("Wartet");
  await uploads.arrived(1);

  // Enter while it is on its way: nothing goes out, and the composer says why.
  await field.fill("Mit Anhang");
  await field.press("Enter");
  await expect(composer.getByText("Bitte warte, bis die Anhänge hochgeladen sind.")).toBeVisible();
  await expect(field).toHaveValue("Mit Anhang");

  // Given up: the request ends, the next one starts.
  const cancel = film.getByRole("button", { name: "Hochladen von „film.mp4“ abbrechen" });
  const box = (await cancel.boundingBox())!;
  if (test.info().project.name === "mobile") expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await cancel.click();
  await expect(film).toHaveCount(0);
  await uploads.ended(1);
  await uploads.arrived(2);
  await uploads.release();
  await expect(files.getByRole("button", { name: "notizen.txt entfernen" })).toBeVisible({ timeout: 30_000 });
  await expect(files.getByRole("listitem")).toHaveCount(1);
  await expect(composer.getByText("Bitte warte, bis die Anhänge hochgeladen sind.")).toHaveCount(0);

  // Refused: stays with its reason, does not hold up the message, and is
  // not sent with it.
  await page.route("**/api/upload", (route) => route.fulfill({ status: 400, json: { error: "Dieser Dateityp ist nicht erlaubt." } }));
  await drop(field, [{ name: "setup.exe", type: "application/octet-stream", size: 20 }]);
  const refused = files.getByRole("listitem").filter({ hasText: "setup.exe" });
  await expect(refused.getByRole("alert")).toHaveText("Dieser Dateityp ist nicht erlaubt.");
  await expect(refused.getByRole("button", { name: "Erneut versuchen" })).toHaveCount(0);
  // The server could not take it: once more from here.
  await page.route("**/api/upload", (route) => route.fulfill({ status: 500, body: "" }));
  await drop(field, [{ name: "plan.txt", type: "text/plain", size: 20 }]);
  const failed = files.getByRole("listitem").filter({ hasText: "plan.txt" });
  await expect(failed.getByRole("button", { name: "Erneut versuchen" })).toBeVisible({ timeout: 30_000 });
  await page.unroute("**/api/upload");
  await failed.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(files.getByRole("button", { name: "plan.txt entfernen" })).toBeVisible({ timeout: 30_000 });
  await refused.getByRole("button", { name: "setup.exe entfernen" }).click();
  await expect(refused).toHaveCount(0);

  await composer.getByRole("button", { name: "Senden", exact: true }).click();
  const message = page.locator("[data-chat-message]").filter({ hasText: "Mit Anhang" });
  await expect(message).toContainText("notizen.txt", { timeout: 30_000 });
  await expect(message).toContainText("plan.txt");
  await expect(message).not.toContainText("film.mp4");
});
