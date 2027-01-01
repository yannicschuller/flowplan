import { test, expect } from "@playwright/test";

// The gallery's faults in dialogs (#2060): a dialog over a dialog left the
// one behind as bright as itself, a long dialog's buttons scrolled out of
// view on computers, and an editor that is no sheet was a card with a margin
// on phones.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("a dialog over a dialog: the veil covers the one behind, the buttons stay in view, an editor fills the phone", async ({ page }, info) => {
  test.setTimeout(90_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Dialoge ${info.project.name} ${Date.now()}` });
  await command({ action: "page.update", pageId: id, patch: { cover: "#cdded8" } });
  await page.goto(`/#page=${id}`);
  await page.getByRole("button", { name: "Cover ändern", exact: true }).click();
  await page.getByRole("dialog", { name: "Cover auswählen", exact: true }).getByRole("button", { name: "Zeichnen", exact: true }).click();
  const draw = page.getByRole("dialog", { name: "Cover zeichnen", exact: true });
  const cancel = draw.getByRole("button", { name: "Abbrechen", exact: true });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  if (info.project.name === "mobile") {
    const { width, height } = page.viewportSize()!;
    // Once it has grown to its size (it opens with a movement).
    await expect.poll(() => draw.boundingBox()).toEqual({ x: 0, y: 0, width, height });
    return;
  }
  // (Hidden from the accessibility tree by now.)
  const behind = page.locator(".cover-dialog > .modal-heading h2");
  const title = (await behind.boundingBox())!;
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, [title.x + title.width / 2, title.y + title.height / 2])).toContain("modal-overlay");
  // A low window: the dialog scrolls, its buttons stay.
  await page.setViewportSize({ width: 1280, height: 420 });
  await expect.poll(() => draw.evaluate((el) => el.scrollHeight > el.clientHeight + 20)).toBe(true);
  await expect(cancel).toBeInViewport({ ratio: 1 });
});
