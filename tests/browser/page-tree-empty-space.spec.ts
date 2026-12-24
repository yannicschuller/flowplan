import { test, expect, type Page } from "@playwright/test";
import { holdToShowHandles } from "./tree-handles";

// #1534: a page can be dragged into a space or sub-space without pages: onto
// its name or "Noch keine Seiten". #1535: Shift-click with nothing selected
// takes the pages from the open one to the clicked one.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function fixture(page: Page, tag: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = boot.workspace.id;
  // "Erste Schritte" would lie over the lower rows of the sidebar.
  if (boot.gettingStarted && !boot.gettingStarted.hidden) await command({ action: "gettingStarted.hide", workspaceId, hidden: true });
  const space = async (name: string, parentId?: string) => (await command({ action: "space.create", workspaceId, name, ...(parentId ? { parentId } : {}) })).id as string;
  const from = await space(`Quelle ${tag}`);
  const create = async (title: string) => (await command({ action: "page.create", workspaceId, spaceId: from, title })).id as string;
  const pageRow = async (id: string) => (await (await page.request.get(`/api/pages/${id}`)).json()).page as { space_id: string; parent_id: string | null };
  return { space, from, create, pageRow };
}

test("a page dragged onto an empty space, its hint or an empty sub-space moves there", async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now()}`;
  const f = await fixture(page, tag);
  const [open, a, b, c] = [await f.create(`Offen ${tag}`), await f.create(`Alpha ${tag}`), await f.create(`Beta ${tag}`), await f.create(`Gamma ${tag}`)];
  const empty = await f.space(`Leer ${tag}`);
  const hinted = await f.space(`Hinweis ${tag}`);
  const sub = await f.space(`Unter ${tag}`, f.from);
  await page.goto(`/#page=${open}`);
  await expect(page.locator(".tiptap")).toBeVisible();
  const mobile = info.project.name === "mobile";
  if (mobile) await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen" }).click();
  const nav = page.locator(".sidebar");
  const row = (id: string) => nav.locator(`.page-nav[data-page-id="${id}"]`);
  const title = (id: string) => nav.locator(`.nav-section-title[data-drop-space="${id}"]`);

  if (mobile) {
    // By the handle, which shows once the page was held.
    await row(a).scrollIntoViewIfNeeded();
    await expect.poll(async () => (await row(a).boundingBox())?.x).toBeGreaterThanOrEqual(0);
    await holdToShowHandles(page, row(a));
    const handle = nav.getByRole("button", { name: `Alpha ${tag} ziehen` });
    const dest = nav.locator(`.subspace-row[data-drop-space="${sub}"]`);
    // The drawer opens with the open page just in view: the sub-space below
    // its pages may still be under the drawer's end.
    await dest.scrollIntoViewIfNeeded();
    await expect(handle).toBeInViewport({ ratio: 1 });
    const at = (await handle.boundingBox())!,
      to = (await dest.boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await expect(dest).toHaveClass(/drop-inside/);
    await page.mouse.up();
    await expect.poll(async () => (await f.pageRow(a)).space_id).toBe(sub);
    await expect(dest).not.toHaveClass(/drop-inside/);
    return;
  }

  // The browser's drag, dispatched at the elements (see page-tree-drag-render.spec.ts).
  const drag = async (source: string, target: string, drop: boolean) =>
    page.evaluate(
      ({ source, target, drop }) => {
        const from = document.querySelector(source)!,
          to = document.querySelector(target)!,
          dataTransfer = new DataTransfer();
        const fire = (el: Element, type: string) => {
          const r = el.getBoundingClientRect();
          return el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, dataTransfer }));
        };
        fire(from, "dragstart");
        const taken = !fire(to, "dragover");
        const marked = to.classList.contains("drop-inside");
        if (drop) fire(to, "drop");
        fire(from, "dragend");
        return { taken, marked, left: to.classList.contains("drop-inside") };
      },
      { source, target, drop },
    );
  const at = (id: string) => `.page-nav[data-page-id="${id}"]`;
  await expect(title(empty)).toBeVisible();
  expect(await drag(at(a), `.nav-section-title[data-drop-space="${empty}"]`, true)).toEqual({ taken: true, marked: true, left: false });
  await expect.poll(async () => (await f.pageRow(a)).space_id).toBe(empty);
  expect((await f.pageRow(a)).parent_id).toBeNull();
  expect((await drag(at(b), `.sidebar-empty[data-drop-space="${hinted}"]`, true)).taken).toBe(true);
  await expect.poll(async () => (await f.pageRow(b)).space_id).toBe(hinted);
  expect((await drag(at(c), `.subspace-row[data-drop-space="${sub}"]`, true)).taken).toBe(true);
  await expect.poll(async () => (await f.pageRow(c)).space_id).toBe(sub);
  // Already there: nothing to drop.
  expect(await drag(at(open), `.nav-section-title[data-drop-space="${f.from}"]`, false)).toEqual({ taken: false, marked: false, left: false });
});

test("Shift-click selects from the open page to the clicked one, within a space", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Shift needs a keyboard.");
  const tag = `${info.project.name}${Date.now()}`;
  const f = await fixture(page, tag);
  const pages = [];
  for (const name of ["Eins", "Zwei", "Drei"]) pages.push(await f.create(`${name} ${tag}`));
  await page.goto(`/#page=${pages[0]}`);
  await expect(page.locator(".tiptap")).toBeVisible();
  const nav = page.locator(".sidebar");
  const bar = nav.getByRole("toolbar", { name: "Seitenauswahl" });
  await nav.locator(`.page-nav[data-page-id="${pages[2]}"] .page-nav-title`).click({ modifiers: ["Shift"] });
  await expect(bar).toContainText("3 ausgewählt");
  // The open page is in the range: clicked with Shift, nothing changes.
  await nav.locator(`.page-nav[data-page-id="${pages[1]}"] .page-nav-title`).click({ modifiers: ["Shift"] });
  await expect(bar).toContainText("3 ausgewählt");
});
