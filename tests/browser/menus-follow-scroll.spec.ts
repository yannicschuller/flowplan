// #1186, #1187: the text menu over a selection and a block's menu (⋮⋮)
// move with their text while the document scrolls – in the same frame,
// not a frame later. Placed fixed on the screen and moved by a scroll
// handler, they stayed put while the text scrolled on, covered other lines
// and then jumped back. Now a scroll-driven animation on the document's
// scroll timeline moves them (modules/ui/scroll-follow.ts), so the browser moves
// them with the text. Every
// step is measured in the first frame after the scroll, before any script
// of the page has run for it (as tests/browser/table-footer-scroll.spec.ts
// does): the menu's offset to its text stays the same (±1 px).
import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// Screenshots of the menus after scrolling, for the pull request.
const RESULTS = process.env.MENU_SCROLL_SHOTS || "test-results";

async function longDocument(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", {
      headers: { origin },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const host = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    kind: "document",
    title,
  });
  const read = async () =>
    (await page.request.get(`/api/pages/${host.id}`)).json();
  const { htmlState } = await import("../../modules/document-model/document-server");
  const html = Array.from(
    { length: 90 },
    (_, i) =>
      `<p>Absatz ${i + 1} mit etwas Text zum Markieren und Scrollen.</p>`,
  ).join("");
  await command({
    action: "document.sync",
    pageId: host.id,
    generation: (await read()).generation,
    update: Buffer.from(htmlState(html)).toString("base64"),
  });
  await page.goto(`/#page=${host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(
    editor.getByText("Absatz 90 mit", { exact: false }),
  ).toBeAttached({ timeout: 30_000 });
  return editor;
}

// Puts a paragraph at `share` of the pane's height.
async function bringTo(page: Page, n: number, share: number) {
  await page.evaluate(
    ([n, share]) => {
      const main = document.querySelector<HTMLElement>(".main-scroll")!;
      const p = [
        ...document.querySelectorAll<HTMLElement>(".ProseMirror p"),
      ].find((el) => el.textContent!.startsWith(`Absatz ${n} mit`))!;
      const m = main.getBoundingClientRect();
      main.scrollTop +=
        p.getBoundingClientRect().top - (m.top + main.clientHeight * share);
    },
    [n, share],
  );
  await page.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
}

type Step = {
  menuTop: number;
  menuLeft: number;
  textTop: number;
  textLeft: number;
  paneTop: number;
  paneBottom: number;
  menuBottom: number;
};

// Scrolls the pane by `by` and measures in the first frame after it: this
// frame callback was asked for before the scroll event, so it runs before
// any the page's scripts ask for on it. `text`: the selection, or the
// paragraph `block`.
function scrollAndMeasure(
  page: Page,
  by: number,
  menu: string,
  block?: number,
): Promise<Step> {
  return page.evaluate(
    ({ by, menu, block }) =>
      new Promise<Step>((resolve) => {
        const main = document.querySelector<HTMLElement>(".main-scroll")!;
        main.scrollBy(0, by);
        requestAnimationFrame(() => {
          const m = main.getBoundingClientRect();
          const el = document
            .querySelector<HTMLElement>(menu)!
            .getBoundingClientRect();
          const text = block
            ? [...document.querySelectorAll<HTMLElement>(".ProseMirror p")]
                .find((p) => p.textContent!.startsWith(`Absatz ${block} mit`))!
                .getBoundingClientRect()
            : document.getSelection()!.getRangeAt(0).getBoundingClientRect();
          resolve({
            menuTop: el.top,
            menuLeft: el.left,
            menuBottom: el.bottom,
            textTop: text.top,
            textLeft: text.left,
            paneTop: m.top + main.clientTop,
            paneBottom: m.top + main.clientTop + main.clientHeight,
          });
        });
      }),
    { by, menu, block: block ?? 0 },
  );
}

function follows(steps: Step[], label: string) {
  const [first] = steps;
  steps.forEach((s, i) => {
    expect(
      Math.abs(s.menuTop - s.textTop - (first.menuTop - first.textTop)),
      `${label} step ${i}: menu moved against its text ${JSON.stringify(s)}`,
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(s.menuLeft - s.textLeft - (first.menuLeft - first.textLeft)),
      `${label} step ${i}: sideways`,
    ).toBeLessThanOrEqual(1);
  });
  // The text did scroll a good way.
  expect(
    Math.max(...steps.map((s) => Math.abs(s.textTop - first.textTop))),
  ).toBeGreaterThan(100);
}

test("the text menu moves with its selection while the document scrolls (#1186)", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop", "selecting with a mouse");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const editor = await longDocument(page, `Textmenü scrollt ${Date.now()}`);
  await bringTo(page, 40, 0.6);
  const word = await editor
    .locator("p", { hasText: "Absatz 40 mit" })
    .evaluate((p) => {
      const text = p.firstChild!;
      const i = text.textContent!.indexOf("Markieren");
      const range = document.createRange();
      range.setStart(text, i);
      range.setEnd(text, i + "Markieren".length);
      const r = range.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
  await page.mouse.dblclick(word.x, word.y);
  const menu = page.locator(".text-menu.selection");
  await expect(menu).toBeVisible();
  await expect(
    menu.getByRole("menuitem", { name: "Kommentieren" }),
  ).toBeVisible();
  await page.waitForTimeout(400); // the opening animation
  // Chromium moves it itself (scroll-driven animation, modules/ui/scroll-follow.ts).
  expect(await menu.evaluate((el) => el.getAnimations().some((a) => a.timeline && a.timeline !== document.timeline))).toBe(true);
  const steps: Step[] = [
    await scrollAndMeasure(page, 0, ".text-menu.selection"),
  ];
  for (let i = 0; i < 8; i++)
    steps.push(await scrollAndMeasure(page, 37, ".text-menu.selection"));
  for (let i = 0; i < 8; i++)
    steps.push(await scrollAndMeasure(page, -29, ".text-menu.selection"));
  follows(steps, "text menu");
  await page.screenshot({ path: `${RESULTS}/text-menu-scrolled.png` });
  // Settled, it is still where it opened: the compact panel below the
  // selection (the gap from the text's top to the menu's top kept).
  const settled = await scrollAndMeasure(page, 0, ".text-menu.selection");
  expect(Math.abs(settled.menuTop - settled.textTop - (steps[0].menuTop - steps[0].textTop))).toBeLessThan(1.5);
  expect(settled.menuTop).toBeGreaterThan(settled.textTop);
  expect(settled.menuTop - settled.textTop).toBeLessThan(40);
  // Its actions still work after scrolling.
  await menu.getByLabel("Fett", { exact: true }).click();
  await expect(
    editor.locator("p", { hasText: "Absatz 40 mit" }).locator("strong"),
  ).toHaveText("Markieren");

  // Scrolled far away, the selection and its menu leave the visible area
  // together: nothing of the menu shows over other lines.
  await page.mouse.dblclick(word.x, word.y);
  await bringTo(page, 40, 0.6);
  await page.mouse.dblclick(word.x, word.y);
  await expect(menu).toBeVisible();
  await page.waitForTimeout(400);
  const away = await scrollAndMeasure(page, 900, ".text-menu.selection");
  const visible = await menu.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(
      r.left + r.width / 2,
      Math.max(r.top + 2, 2),
    );
    return (
      getComputedStyle(el).visibility !== "hidden" && !!hit && el.contains(hit)
    );
  });
  expect(
    away.menuBottom <= away.paneTop || !visible,
    JSON.stringify(away),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test("a block's menu moves with its block while the document scrolls (#1187)", async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== "desktop",
    "phones show the block menu as a sheet",
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const editor = await longDocument(page, `Blockmenü scrollt ${Date.now()}`);
  await bringTo(page, 30, 0.45);
  await editor.locator("p", { hasText: "Absatz 30 mit" }).hover();
  const handle = page.getByRole("button", {
    name: /^Blockaktionen: Absatz · Absatz 30 mit/,
  });
  await handle.click();
  const menu = page.locator(".block-menu[data-flyout-level='0']");
  await expect(menu).toBeVisible();
  expect(await menu.evaluate((el) => el.getAnimations().some((a) => a.timeline && a.timeline !== document.timeline))).toBe(true);
  await page.waitForTimeout(400);
  const steps: Step[] = [
    await scrollAndMeasure(page, 0, ".block-menu[data-flyout-level='0']", 30),
  ];
  for (let i = 0; i < 8; i++)
    steps.push(
      await scrollAndMeasure(
        page,
        31,
        ".block-menu[data-flyout-level='0']",
        30,
      ),
    );
  for (let i = 0; i < 8; i++)
    steps.push(
      await scrollAndMeasure(
        page,
        -23,
        ".block-menu[data-flyout-level='0']",
        30,
      ),
    );
  follows(steps, "block menu");

  // A level beside its entry moves along too.
  await menu.getByRole("menuitem", { name: "Umwandeln in …" }).hover();
  const flyout = page.locator(".block-menu-flyout[data-flyout-level='1']");
  await expect(flyout).toBeVisible();
  await page.waitForTimeout(400);
  const levels: Step[] = [
    await scrollAndMeasure(
      page,
      0,
      ".block-menu-flyout[data-flyout-level='1']",
      30,
    ),
  ];
  for (let i = 0; i < 6; i++)
    levels.push(
      await scrollAndMeasure(
        page,
        33,
        ".block-menu-flyout[data-flyout-level='1']",
        30,
      ),
    );
  follows(levels, "flyout");
  await page.screenshot({ path: `${RESULTS}/block-menu-scrolled.png` });
  // And it still does what it says. (The menu moved under the resting
  // pointer while scrolling: "Umwandeln in …" is pointed at again first.)
  await menu.getByRole("menuitem", { name: "Umwandeln in …" }).hover();
  await flyout.getByRole("menuitemradio", { name: "Überschrift 2", exact: true }).click();
  await expect(
    editor.locator("h2", { hasText: "Absatz 30 mit" }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
