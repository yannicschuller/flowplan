import { expect, test, type Page } from "@playwright/test";
import { routeSend, sendList } from "../../scripts/gallery/display-seed";
import { switchOn } from "./workspace-modules";

// "Send to a display" (#1518, components/calls/send-display.tsx) in a page's
// call: free rooms and one's own displays, the room somebody else took, and
// taking it back. The server under test has no media server, so the list and
// the answers are stand-ins (scripts/gallery/display-seed.ts); the server's
// side is tests/displays-send.test.ts.
test.use({ locale: "en-GB" });
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});

async function inCall(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, boot.workspace.id, ["calls"]);
  const command = async (body: object) => await (await page.request.post("/api/command", { headers: { origin }, data: body })).json();
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Weekly ${Date.now()}`, kind: "document" });
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".page-top-actions")).toBeVisible({ timeout: 30_000 });
  // Phones do not show the button (they join from a meeting or a chat).
  await page.locator(".call-start").first().dispatchEvent("click");
  await page.locator(".side-panel-call").getByRole("button", { name: "Join right away" }).click({ timeout: 15_000 });
}
const open = async (page: Page) => {
  await page.locator(".side-panel-call").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Send to a display" }).click();
};

test("a free room, one's own display, the room taken meanwhile, and out again", async ({ page }) => {
  const server = await routeSend(page, sendList());
  await inCall(page);
  // A list that cannot be loaded keeps the dialog, with another try.
  const list = /\/api\/displays\/send\?call=/;
  await page.route(list, (route) => route.fulfill({ status: 500, json: { error: "kaputt" } }));
  await open(page);
  const dialog = page.getByRole("dialog", { name: "Send to a display" });
  await expect(dialog.locator(".load-failed")).toContainText("Something went wrong on the server.");
  await page.unroute(list);
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog.getByRole("button", { name: /Alster/ })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Elbe/ })).toContainText("free until");
  await expect(dialog.getByRole("button", { name: /Living room/ })).toContainText("only watches and listens");

  // Somebody was faster: said, and the list is read again.
  server.refuse = "The room has just been taken. Choose another one.";
  server.list = { ...server.list, rooms: server.list.rooms.slice(1) };
  await dialog.getByRole("button", { name: /Alster/ }).click();
  await expect(dialog.getByRole("alert")).toHaveText(server.refuse);
  await expect(dialog.getByRole("button", { name: /Alster/ })).toHaveCount(0);

  server.refuse = "";
  server.list = { rooms: [], own: [], sent: [{ id: "sent", displayId: "elbe", name: "Elbe", own: false, by: "Me", joined: false, mayEnd: true }] };
  await dialog.getByRole("button", { name: /Elbe/ }).click();
  await expect(dialog.getByText("Joining in a moment …", { exact: false })).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  expect(server.requests.map((r) => [r.path, r.body.display])).toEqual([["send", "alster"], ["send", "elbe"]]);
  expect(server.requests[0].body).toMatchObject({ call: expect.any(String), client: expect.any(String) });

  server.list = { rooms: [], own: [], sent: [] };
  await dialog.getByRole("button", { name: "Take Elbe out of the call" }).click();
  await expect(dialog.getByText("No room with a display is free right now", { exact: false })).toBeVisible();
  expect(server.requests.at(-1)!.path).toBe("send/sent/end");
});
test("a call without a media server does not offer it", async ({ page }) => {
  await inCall(page);
  await page.locator(".side-panel-call").getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Tools" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Send to a display" })).toHaveCount(0);
});
