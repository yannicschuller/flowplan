import { z } from "zod";
import { test, expect, type APIRequestContext } from "@playwright/test";
import { openPageMenu, phoneTopBar } from "./page-top-bar";
import { createdResult } from "../helpers/created-result";

// Idempotency keys (modules/platform/idempotency.ts): a double submit – the same request
// with the same key, also at the same time – applies the change once.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(request: APIRequestContext, title: string) {
  await request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await request.get("/api/bootstrap")).json();
  const created = await request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title },
  });
  expect(created.ok(), await created.text()).toBe(true);
  return createdResult(await created.json());
}
const comments = async (request: APIRequestContext, pageId: string) =>
  z.array(z.looseObject({ body: z.string() })).nullish().parse((await (await request.get(`/api/pages/${pageId}`)).json()).comments) || [];

test("the same comment sent twice at once with one key: one comment, the same answer twice", async ({ request }, testInfo) => {
  const page = await setup(request, `Idempotenz ${testInfo.project.name} ${Date.now()}`);
  const key = `e2e-${Date.now()}-${testInfo.project.name}`;
  const send = () =>
    request.post("/api/command", {
      headers: { origin, "Idempotency-Key": key },
      data: { action: "comment.create", pageId: page.id, body: "Nur einmal" },
    });
  const [a, b] = await Promise.all([send(), send()]);
  expect(a.status()).toBe(200);
  expect(b.status()).toBe(200);
  expect(await a.text()).toBe(await b.text());
  const replayed = [a, b].filter((r) => r.headers()["idempotent-replayed"] === "true");
  expect(replayed).toHaveLength(1);
  // Later with the same key: still the stored answer; another body: 422.
  const later = await send();
  expect(later.headers()["idempotent-replayed"]).toBe("true");
  const other = await request.post("/api/command", {
    headers: { origin, "Idempotency-Key": key },
    data: { action: "comment.create", pageId: page.id, body: "Anders" },
  });
  expect(other.status()).toBe(422);
  expect((await comments(request, page.id)).filter((c) => c.body === "Nur einmal")).toHaveLength(1);
});

test("double submit in the comment form posts the comment once", async ({ page }, testInfo) => {
  const created = await setup(page.request, `Doppelt ${testInfo.project.name} ${Date.now()}`);
  await page.goto(`/#page=${created.id}`);
  // The page's own button (pages of other specs may be called "Kommentare …");
  // on phones "Kommentare" is in the ⋯ menu until there is a comment.
  if (phoneTopBar(page)) await (await openPageMenu(page)).getByRole("menuitem", { name: "Kommentare", exact: true }).click();
  else {
    await page.getByRole("button", { name: "Kommentare", exact: true }).click();
    await page.getByRole("menuitem", { name: "Alle anzeigen" }).click();
  }
  // Typing into the field opens the comment's editor (#450) with the text.
  await page.getByPlaceholder("Kommentar hinzufügen …").fill("Doppelklick");
  const field = page.locator(".comments-panel .comment-input");
  await expect(field).toBeFocused();
  await expect(field).toHaveText("Doppelklick");
  // Ctrl+Enter twice right after each other, before the answer.
  await field.press("Control+Enter");
  await field.press("Control+Enter");
  await expect(field).toHaveText("");
  await expect.poll(async () => (await comments(page.request, created.id)).filter((c) => c.body === "Doppelklick").length).toBe(1);
});
