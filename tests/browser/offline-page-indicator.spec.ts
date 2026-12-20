import { z } from "zod";
import { test, expect } from "@playwright/test";

// Issue #332: offline on an open page, the top bar showed the offline icon
// twice (the offline status and the save badge's own), and a red "Keine
// Verbindung" toast with "Erneut versuchen" came up while the page kept
// working offline – from opening a page whose kept copy was showing (its
// fresh copy could not be fetched). Offline is one indicator; a kept copy
// opens without a toast, edits are kept for later. A page without a copy
// still says that it cannot open.
const origin = () => process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.OFFLINE_SHOTS;

test("offline on an open page: one indicator, no connection toast (#332)", async ({ page, context }, info) => {
  await page.request.post("/api/auth/demo", { headers: { origin: origin() } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin: origin() }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = (title: string) =>
    command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${info.project.name} ${Date.now()}` });
  const note = await create("Test note"),
    other = await create("Andere Seite"),
    unseen = await create("Nie geöffnet");
  // A page like the report's: a task and a paragraph.
  const read = async () => (await page.request.get(`/api/pages/${note.id}`)).json();
  const { htmlState } = await import("../../modules/document-model/document-server");
  const html = '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Task 2</p></li></ul><p>Online geschrieben.</p>';
  await command({ action: "document.sync", pageId: note.id, generation: (await read()).generation, update: Buffer.from(htmlState(html)).toString("base64") });

  // Every error toast or alert that shows up, for the assertion below.
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { __alerts: seen });
    new MutationObserver(() => {
      for (const el of document.querySelectorAll(".toast-error, .error-alert[role=alert]")) {
        const text = el.textContent || "";
        if (text && !seen.includes(text)) seen.push(text);
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  const alerts = () => page.evaluate(() => {
    const w: Window & { __alerts?: string[] } = window;
    if (w.__alerts === undefined) throw new Error("Missing __alerts");
    return w.__alerts.filter((text) => /Keine Verbindung/.test(text));
  });
  const editor = page.locator(".page-content .ProseMirror").first();
  const go = (id: string) => page.evaluate((id) => (location.hash = `page=${id}`), id);
  // Both pages opened once online: this tab keeps a copy of each.
  await page.goto(`/#page=${other.id}`);
  await expect(page.locator("textarea.page-title")).toHaveValue(/^Andere Seite/, { timeout: 30_000 });
  await go(note.id);
  await expect(editor).toContainText("Task 2", { timeout: 30_000 });
  // At the end of the paragraph, with the keyboard (and on phones the
  // docked formatting bar) open.
  await editor.getByText("Online geschrieben.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Weiter.");
  const topbar = page.locator(".topbar");
  const offlineIcon = topbar.locator(".offline-status-button");

  await context.setOffline(true);
  await expect(offlineIcon).toBeVisible({ timeout: 15_000 }); // After a few seconds offline (#1354).
  await page.keyboard.press("Enter");
  await page.keyboard.type("Offline weitergeschrieben.");
  // Over to the other page and back, from their kept copies.
  await go(other.id);
  await expect(page.locator("textarea.page-title")).toHaveValue(/^Andere Seite/);
  await page.goBack();
  await expect(editor).toContainText("Offline weitergeschrieben.");
  // End stops at the visible line break when this paragraph wraps.
  const paragraph = editor.getByText("Offline weitergeschrieben.");
  await paragraph.click();
  // A deferred focus update on touch devices can put the caret back where
  // the paragraph was tapped. Check the entire paragraph after it settles.
  await expect(async () => {
    await paragraph.evaluate((el) => window.getSelection()!.collapse(el, el.childNodes.length));
    await page.waitForTimeout(50);
    const atEnd = await paragraph.evaluate((el) => {
      const selection = window.getSelection();
      if (!selection?.isCollapsed || !selection.anchorNode || !el.contains(selection.anchorNode)) return false;
      const remaining = selection.getRangeAt(0).cloneRange();
      remaining.setEnd(el, el.childNodes.length);
      return remaining.toString() === "";
    });
    expect(atEnd).toBe(true);
  }).toPass({ timeout: 5_000 });
  await page.keyboard.type(" Noch mehr.");
  // Past the save delay, the 10 s refresh and the comments' 5 s check.
  await page.waitForTimeout(12_000);

  // Exactly one offline indicator in the top bar, on screen and for
  // screen readers alike.
  const visibleIcons = await topbar.locator("svg").evaluateAll(
    (icons) =>
      icons.filter((icon) => {
        const box = icon.getBoundingClientRect();
        for (let el: Element | null = icon; el; el = el.parentElement) {
          const s = getComputedStyle(el);
          if (s.display === "none" || s.visibility === "hidden" || s.clipPath === "inset(50%)" || Number(s.opacity) === 0) return false;
        }
        // Phosphor's WifiSlash (bold and regular weight).
        return box.width > 4 && box.height > 4 && /M216\.88,207\.93|M213\.92,210\.62/.test(icon.innerHTML);
      }).length,
  );
  expect(visibleIcons).toBe(1);
  await expect(offlineIcon).toBeVisible();
  await expect(topbar.getByRole("status").filter({ hasText: /^Offline$/ })).toHaveCount(1);
  // The page actions leave less room than Home on a compact phone.
  if (info.project.name === "mobile") await page.setViewportSize({ width: 320, height: 844 });
  await offlineIcon.click();
  const notePopup = topbar.locator(".offline-status-note");
  await expect(notePopup).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(notePopup).toHaveCount(0);
  await expect(editor).toContainText("Offline weitergeschrieben. Noch mehr.");
  expect(await alerts()).toEqual([]);
  await expect(page.locator(".toast-error")).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/offline-page-indicator-${info.project.name}.png` });

  // A page this tab has no copy of cannot open offline: that is said.
  await go(unseen.id);
  await expect(page.locator(".toast-error")).toContainText("Keine Verbindung");
  await expect(page.locator(".toast-error").getByRole("button", { name: "Erneut versuchen" })).toBeVisible();
  await page.goBack();
  await expect(editor).toContainText("Offline weitergeschrieben. Noch mehr.");

  await context.setOffline(false);
  await expect(offlineIcon).toHaveCount(0, { timeout: 15_000 });
  // The text written offline reaches the server.
  await expect
    .poll(async () => z.string().nullish().parse((await read()).html) || "", { timeout: 20_000 })
    .toContain("Offline weitergeschrieben. Noch mehr.");
});
