import { test, expect } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// Files from the clipboard and dropped files in the chat's field (#1670):
// a pasted picture becomes an attachment and goes out with the message;
// text with a picture of itself (spreadsheet cells) stays text.
test("chat: a pasted picture and a dropped file are attached", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(120_000);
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
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: object) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "workspace.modules", workspaceId: boot.workspace.id, turnOn: ["chat"] });
  // A space of its own: its "Allgemein" comes with the list of channels.
  const spaceId = (await command({ action: "space.create", workspaceId: boot.workspace.id, name: `Bilder ${uid.slice(0, 8)}` })).id as string;
  const list = await (await page.request.get(`/api/chat/channels?workspace=${boot.workspace.id}`)).json();
  const general = list.channels.find((c: { general: boolean; spaceId: string }) => c.general && c.spaceId === spaceId);
  await page.goto(`/#chat/${general.id}`);
  const field = page.locator(".chat-composer textarea").first();
  await expect(field).toBeEnabled({ timeout: 60_000 });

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
  await field.fill("Mit Bildern");
  await page.locator(".chat-composer").first().getByRole("button", { name: "Senden", exact: true }).click();
  const message = page.locator("[data-chat-message]").filter({ hasText: "Mit Bildern" });
  await expect(message.locator("img[src*='/api/files/']")).toHaveCount(2, { timeout: 30_000 });
  await expect(files).toHaveCount(0);
});
