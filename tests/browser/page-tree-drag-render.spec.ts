import { test, expect, type CDPSession, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { nextFrame } from "./frame-signals";
import { holdToShowHandles } from "./tree-handles";

// #777: dragging a page in the sidebar's tree. A new drop target re-renders
// only the row it leaves and the row it enters (modules/app-shell/ui/page-tree-row.tsx:
// memoized rows that read the target from a store; by the handle the target
// is marked on the element without a render at all), the copy of the row
// follows the finger while the row stays behind faded, the hints switch
// between before / inside / after, and in the app the phone ticks once per
// new target and confirms the drop.
//
// A row re-rendered by React gets a new props object on its element
// (`__reactProps$…`), so comparing those before and after a drag tells which
// rows rendered – without React's profiler, also in the production build.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// A tap before the workspace has hydrated reaches no handler (as in
// database-drop.spec.ts): the drawer or the sidebar would stay as it was.
async function hydrated(page: Page) {
  await expect
    .poll(() => page.evaluate(() => (window as { __flowplanWorkspaceRenders?: number }).__flowplanWorkspaceRenders ?? -1), { timeout: 20_000 })
    .toBeGreaterThan(0);
}

async function fixture(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  // The demo account is shared by the specs: after the introduction
  // (onboarding.spec.ts) its checklist "Erste Schritte" sits over the lower
  // rows of the sidebar, where the drag points (elementFromPoint).
  if (boot.gettingStarted && !boot.gettingStarted.hidden)
    await page.request.post("/api/command", { headers: { origin }, data: { action: "gettingStarted.hide", workspaceId: boot.workspace.id, hidden: true } });
  const create = async (title: string) => {
    const response = await page.request.post("/api/command", {
      headers: { origin },
      data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return createdResult(await response.json()).id;
  };
  const parentOf = async (id: string) => (await (await page.request.get(`/api/pages/${id}`)).json()).page.parent_id as string | null;
  return { create, parentOf };
}

// The browser's drag and drop, dispatched step by step: Playwright's mouse
// drag sends Chromium no dragover once the pointer has left the first row.
// Like the browser: dragenter on the new element, dragleave on the old one,
// then dragover; drop and dragend at the end.
async function htmlDrag(page: Page, action: "start" | "move" | "drop", x: number, y: number) {
  await page.evaluate(
    ({ action, x, y }) => {
      const w: Window & { __dt?: DataTransfer; __over?: Element | null; __source?: Element | null } = window;
      const fire = (el: Element | null | undefined, type: string, related: Element | null = null) =>
        el?.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: w.__dt, relatedTarget: related }));
      const el = document.elementFromPoint(x, y);
      if (action === "start") {
        w.__dt = new DataTransfer();
        w.__source = el;
        w.__over = null;
        fire(el, "dragstart");
        return;
      }
      if (el !== w.__over) {
        fire(el, "dragenter", w.__over);
        fire(w.__over, "dragleave", el);
        w.__over = el;
      }
      fire(el, "dragover");
      if (action === "drop") {
        fire(el, "drop");
        fire(w.__source, "dragend");
      }
    },
    { action, x, y },
  );
}
async function glide(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 4) {
  for (let i = 1; i <= steps; i++) {
    await htmlDrag(page, "move", from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
    await nextFrame(page);
  }
  return to;
}
const row = (id: string) => `.page-nav[data-page-id="${id}"]`;
async function boxOf(page: Page, id: string) {
  // A row that just moved also stays in its old place while that folds away.
  await expect(page.locator(row(id))).toHaveCount(1);
  return (await page.locator(row(id)).boundingBox())!;
}
// Where to point at a row: its upper edge (before), middle (inside) or lower edge (after).
async function spot(page: Page, id: string, at: "before" | "inside" | "after") {
  const box = await boxOf(page, id);
  const ratio = at === "before" ? 0.12 : at === "after" ? 0.88 : 0.5;
  return { x: box.x + box.width / 2, y: box.y + box.height * ratio };
}
// The page rows in the order of the tree.
const order = (page: Page) =>
  page.locator(".page-nav[data-page-id]").evaluateAll((rows) => rows.map((el) => el.dataset.pageId!));

// Notes each row's React props object and every DOM change in each row.
async function watchRows(page: Page) {
  await page.evaluate(() => {
    const w: Window & { __observer?: MutationObserver } = window;
    const propsOf = (el: Element) => {
      const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
      if (!key) return undefined;
      const props: TypedPropertyDescriptor<unknown> | undefined = Object.getOwnPropertyDescriptor(el, key);
      return props?.get ? props.get.call(el) : props?.value;
    };
    const rows = new Map<string, unknown>();
    Object.assign(window, { __rows: rows });
    for (const el of document.querySelectorAll<HTMLElement>(".page-nav[data-page-id]")) {
      const id = el.dataset.pageId;
      if (id === undefined) throw new Error("Missing page ID");
      rows.set(id, propsOf(el));
    }
    const log = Object.assign(window, { __mutated: new Set<string>(), __classes: new Array<[string, string]>() });
    w.__observer?.disconnect();
    const note = (records: MutationRecord[]) => {
      for (const r of records) {
        const el = (r.target instanceof Element ? r.target : r.target.parentElement)?.closest<HTMLElement>(".page-nav[data-page-id]");
        if (!el) continue;
        const id = el.dataset.pageId;
        if (id === undefined) throw new Error("Missing page ID");
        log.__mutated.add(id);
        if (r.target === el && r.attributeName === "class") log.__classes.push([id, r.oldValue || ""]);
      }
    };
    const observer = Object.assign(window, { __note: note });
    w.__observer = new MutationObserver((records) => observer.__note(records));
    w.__observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true });
  });
}
// The rows React rendered again since watchRows, and the rows whose DOM changed.
async function rowChanges(page: Page) {
  return page.evaluate(() => {
    const w: Window & {
      __rows?: Map<string, unknown>;
      __mutated?: Set<string>;
      __classes?: [string, string][];
      __observer?: MutationObserver;
      __note?: (records: MutationRecord[]) => void;
    } = window;
    const { __rows, __mutated, __classes } = w;
    if (!__rows || !__mutated || !__classes || !w.__note) throw new Error("Missing row observer");
    if (w.__observer) w.__note(w.__observer.takeRecords());
    w.__observer?.disconnect();
    // How often a row took a new drop hint: each class change, with the
    // class after it (the next change's old class, or the current one).
    const hint = (cls: string) => /\bdrop-(before|after|inside)\b/.exec(cls)?.[1] ?? "";
    let targets = 0;
    __classes.forEach(([id, old], i) => {
      const next = __classes.slice(i + 1).find(([other]) => other === id);
      const now = next ? next[1] : document.querySelector(`.page-nav[data-page-id="${id}"]`)?.className || "";
      if (hint(now) && hint(now) !== hint(old)) targets++;
    });
    const rendered: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(".page-nav[data-page-id]")) {
      const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
      const id = el.dataset.pageId;
      if (id === undefined) throw new Error("Missing page ID");
      const was = __rows.get(id);
      if (!key || was === undefined) continue;
      const props: TypedPropertyDescriptor<unknown> | undefined = Object.getOwnPropertyDescriptor(el, key);
      if ((props?.get ? props.get.call(el) : props?.value) !== was) rendered.push(id);
    }
    return { rendered, mutated: [...__mutated], rows: __rows.size, targets };
  });
}

test("desktop: the browser's drag moves a page before, into and after other pages; only the rows it passes render", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Mouse.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { create, parentOf } = await fixture(page);
  const stamp = Date.now();
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) ids.push(await create(`Baum ${stamp} ${i}`));
  const [a, b, c, d, e, source] = ids;
  await page.goto(`/#page=${a}`);
  await expect(page.locator(row(source))).toBeVisible();
  await page.locator(row(c)).evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.waitForTimeout(300);
  await watchRows(page);

  // Over b (before), c (inside), d (after), then into e.
  const from = await spot(page, source, "inside");
  await htmlDrag(page, "start", from.x, from.y);
  let at0 = await glide(page, from, { x: from.x, y: from.y - 12 }, 3);
  const pass = async (id: string, at: "before" | "inside" | "after") => {
    at0 = await glide(page, at0, await spot(page, id, at));
    await expect(page.locator(row(id))).toHaveClass(new RegExp(`\\bdrop-${at}\\b`));
    await expect(page.locator(".page-nav.drop-before, .page-nav.drop-inside, .page-nav.drop-after")).toHaveCount(1);
  };
  await pass(b, "before");
  await pass(c, "inside");
  await pass(d, "after");
  await pass(e, "inside");
  // The hint is drawn: the tint and ring of "inside".
  expect(await page.locator(row(e)).evaluate((el) => getComputedStyle(el).boxShadow)).toMatch(/inset/);
  const changes = await rowChanges(page);
  await htmlDrag(page, "drop", at0.x, at0.y);
  // Of all rows, only those that held the hint rendered (or changed).
  expect(changes.rows).toBeGreaterThan(6);
  for (const id of changes.rendered) expect([b, c, d, e]).toContain(id);
  for (const id of changes.mutated) expect([b, c, d, e]).toContain(id);
  await expect.poll(() => parentOf(source)).toBe(e);
  await expect(page.locator(".page-nav.drop-before, .page-nav.drop-inside, .page-nav.drop-after")).toHaveCount(0);

  // Back out next to the others: before b, then after c.
  const drag = async (id: string, at: "before" | "after") => {
    // Rows that unfold or make room glide there first (Collapse, FLIP).
    await page.waitForTimeout(500);
    const start = await spot(page, source, "inside");
    await htmlDrag(page, "start", start.x, start.y);
    const moved = await glide(page, start, { x: start.x, y: start.y + 12 }, 3);
    const end = await glide(page, moved, await spot(page, id, at), 5);
    await expect(page.locator(row(id))).toHaveClass(new RegExp(`\\bdrop-${at}\\b`));
    await htmlDrag(page, "drop", end.x, end.y);
  };
  const unfold = page.locator(row(e)).getByRole("button", { name: "Unterseiten öffnen" });
  if (await unfold.count()) await unfold.click();
  await expect(page.locator(row(source))).toBeVisible();
  await drag(b, "before");
  await expect.poll(() => parentOf(source)).toBeNull();
  await expect.poll(async () => { const o = await order(page); return o.indexOf(b) - o.indexOf(source); }).toBe(1);
  await drag(c, "after");
  await expect.poll(async () => { const o = await order(page); return o.indexOf(source) - o.indexOf(c); }).toBe(1);
  expect(await parentOf(source)).toBeNull();
  expect(errors).toEqual([]);
});

async function touch(cdp: CDPSession, type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) {
  await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
}

test("phone: a held page follows the finger as a copy, the hints switch without a render, the app ticks per target", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Touch screens.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // The app's bridge, recording the haptics (modules/ui/native-app.ts).
  await page.addInitScript(() => {
    const haptics: string[] = [];
    Object.assign(window, { __haptics: haptics });
    Object.assign(window, { FlowplanApp: { platform: "ios", version: "1.2.0", haptic: (kind: string) => haptics.push(kind) } });
  });
  const { create, parentOf } = await fixture(page);
  const stamp = Date.now();
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) ids.push(await create(`Baum ${stamp} ${i}`));
  const [a, b, c, d, e, source] = ids;
  await page.goto(`/#page=${a}`);
  await hydrated(page);
  await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen" }).click();
  await page.locator(row(c)).evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.waitForTimeout(400);
  // The handle shows once the page was held (the compact drawer, #1082).
  await holdToShowHandles(page, page.locator(row(source)));
  await page.locator(row(c)).evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await page.waitForTimeout(300);
  const handle = page.locator(`${row(source)} .nav-drag`);
  await expect(handle).toBeVisible();
  const cdp = await page.context().newCDPSession(page);

  const drag = async (path: [string, "before" | "inside" | "after"][], check?: () => Promise<void>) => {
    // The finger lands on the handle itself: not while an unfolding level
    // (Collapse, modules/ui/ui/motion.tsx) still lets the row below cover it.
    await expect
      .poll(() =>
        handle.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }),
      )
      .toBe(true);
    const hbox = (await handle.boundingBox())!;
    const x = hbox.x + hbox.width / 2;
    let y = hbox.y + hbox.height / 2;
    await touch(cdp, "touchStart", x, y);
    await page.waitForTimeout(550);
    await expect(page.locator(`${row(source)}[data-drag-source]`)).toHaveCount(1);
    await expect(page.locator(".pointer-drag-preview")).toHaveCount(1);
    for (const [id, at] of path) {
      const to = await spot(page, id, at);
      // Along the handle's column: the finger stays on the handle's x.
      for (let i = 1; i <= 6; i++) {
        await touch(cdp, "touchMove", x, y + ((to.y - y) * i) / 6);
        await nextFrame(page);
      }
      y = to.y;
      await expect(page.locator(row(id))).toHaveClass(new RegExp(`\\bdrop-${at}\\b`));
      await expect(page.locator(".page-nav.drop-before, .page-nav.drop-inside, .page-nav.drop-after")).toHaveCount(1);
      // The copy follows the finger: its middle stays the same distance
      // from it as where it was lifted.
      const preview = (await page.locator(".pointer-drag-preview").boundingBox())!;
      const sourceBox = await boxOf(page, source);
      expect(Math.abs(preview.y + preview.height / 2 - (y - (hbox.y + hbox.height / 2) + sourceBox.y + sourceBox.height / 2))).toBeLessThan(6);
    }
    await check?.();
    await touch(cdp, "touchEnd");
    await expect(page.locator("[data-drag-lifted], [data-drag-source], .pointer-drag-preview")).toHaveCount(0);
    await expect(page.locator(".page-nav.drop-before, .page-nav.drop-inside, .page-nav.drop-after")).toHaveCount(0);
  };

  await watchRows(page);
  await page.evaluate(() => {
    const w: Window & { __haptics?: string[] } = window;
    if (w.__haptics === undefined) throw new Error("Missing __haptics");
    return (w.__haptics.length = 0);
  });
  let targets = 0;
  await drag(
    [
      [d, "after"],
      [c, "inside"],
      [b, "before"],
      [b, "inside"],
    ],
    async () => {
      const changes = await rowChanges(page);
      // By the handle no row renders; only the targets' classes and the
      // dragged row's marks change.
      expect(changes.rows).toBeGreaterThan(6);
      expect(changes.rendered).toEqual([]);
      for (const id of changes.mutated) expect([b, c, d, e, source]).toContain(id);
      targets = changes.targets;
    },
  );
  await expect.poll(() => parentOf(source)).toBe(b);
  // The lift, one tick per new target (at least the four aimed at; the
  // rows between them on the way count too), then the move confirmed.
  expect(targets).toBeGreaterThanOrEqual(4);
  await expect
    .poll(() => page.evaluate(() => {
      const w: Window & { __haptics?: string[] } = window;
      return w.__haptics;
    }))
    .toEqual([...Array(1 + targets).fill("light"), "success"]);

  const unfold = page.locator(row(b)).getByRole("button", { name: "Unterseiten öffnen" });
  if (await unfold.count()) await unfold.click();
  await expect(handle).toBeVisible();
  await drag([[d, "before"]]);
  await expect.poll(() => parentOf(source)).toBeNull();
  await expect.poll(async () => { const o = await order(page); return o.indexOf(d) - o.indexOf(source); }).toBe(1);
  await drag([[d, "after"]]);
  await expect.poll(async () => { const o = await order(page); return o.indexOf(source) - o.indexOf(d); }).toBe(1);
  expect(await parentOf(source)).toBeNull();
  expect(errors).toEqual([]);
});
