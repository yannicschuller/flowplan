import { test, expect, type Page } from "@playwright/test";
import { boardDraw, boardInsert, boardView } from "./whiteboard-ui";
import { startWriting } from "./phone-bar";
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const log = (name: string, v: unknown) => console.log(`PROBE ${test.info().project.name} ${name}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
test.describe.configure({ timeout: 90_000 });
async function setup(page: Page, kind = "document", title = `Probe ${Date.now()}`) {
  page.on("pageerror", (e) => log("pageerror", `${e.name}|${e.message}|${(e.stack || "").slice(0, 300)}`));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => (await page.request.post("/api/command", { headers: { origin }, data })).json();
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind });
  return { boot, command, p };
}
test("templates, the spec's title", async ({ page }, info) => {
  page.on("pageerror", (e) => log("error at", `${Date.now()} ${e.message}`));
  await page.addInitScript(() => {
    const w = window as unknown as { ro: string[] };
    w.ro = [];
    const Native = window.ResizeObserver;
    window.ResizeObserver = class extends Native {
      constructor(run: ResizeObserverCallback) {
        const by = (new Error().stack || "").split("\n").slice(1, 4).map((l) => l.replace(/https?:.*\//, "")).join("<");
        super((entries, self) => {
          w.ro.push(`${Date.now()} ${Math.round(performance.now() * 10) / 10} ${entries.map((e) => `${e.target.tagName}.${String((e.target as HTMLElement).className).slice(0, 40)} ${Math.round(e.contentRect.width * 100) / 100}x${Math.round(e.contentRect.height * 100) / 100}`).join(", ")} by ${by}`);
          run(entries, self);
        });
      }
    };
  });
  const { p: board } = await setup(page, "whiteboard", `Vorlagen ${info.project.name} ${Date.now()}`);
  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  // Templates wait in the "+" panel (phones: the sheet behind "Weitere Werkzeuge").
  log("step", "1 " + Date.now());
  const templates = () => boardInsert(wb, "Vorlagen");
  log("step", "2 " + Date.now());
  await templates();
  log("step", "3 " + Date.now());
  await page
    .getByRole("dialog", { name: "Vorlagen" })
    .locator('[data-template="mindmap"]')
    .click();
  log("step", "7 " + Date.now());
  await expect(wb.locator(".wb-shape")).toHaveCount(5);
  log("step", "8 " + Date.now());
  await expect(wb.locator(".wb-connector")).toHaveCount(4);
  log("step", "9 " + Date.now());
  await templates();
  log("step", "10 " + Date.now());
  await page
    .getByRole("dialog", { name: "Vorlagen" })
    .locator('[data-template="retro"]')
    .click();
  log("step", "14 " + Date.now());
  await expect(wb.locator(".wb-frame")).toHaveCount(3);
  log("step", "15 " + Date.now());
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/pages/${board.id}`)).json()).html,
    )
    .toContain("Zentrales Thema");
  // Presenting walks through the frames.
  log("step", "22 " + Date.now());
  await wb.getByRole("button", { name: "Präsentieren" }).click();
  log("step", "23 " + Date.now());
  const bar = wb.locator(".wb-present");
  log("step", "24 " + Date.now());
  await expect(bar).toContainText("1 / 3");
  log("step", "25 " + Date.now());
  await bar.getByRole("button", { name: "Nächster Rahmen" }).click();
  log("step", "26 " + Date.now());
  await expect(bar).toContainText("2 / 3");
  log("step", "27 " + Date.now());
  await page.keyboard.press("ArrowRight");
  log("step", "28 " + Date.now());
  await expect(bar).toContainText("Maßnahmen · 3 / 3");
  log("step", "29 " + Date.now());
  await page.keyboard.press("Escape");
  log("step", "30 " + Date.now());
  await expect(bar).toHaveCount(0);
  log("step", "31 " + Date.now());
  await page.screenshot({
    path: `test-results/whiteboard/templates-${info.project.name}.png`,
  });

  await page.waitForTimeout(500);
  for (const line of await page.evaluate(() => (window as unknown as { ro: string[] }).ro)) log("ro", line);
});
test("persist", async ({ page }) => {
  await setup(page);
  await page.goto("/#home");
  await page.waitForTimeout(1500);
  log("persist", await page.evaluate(async () => {
    const at = performance.now();
    const state = await navigator.permissions.query({ name: "persistent-storage" as PermissionName }).then((p) => p.state, String);
    const result = await Promise.race([navigator.storage.persist().then(String, String), new Promise((r) => setTimeout(() => r("pending"), 15_000))]);
    return { state, result, ms: Math.round(performance.now() - at) };
  }));
});
test("add a block on a phone", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile");
  const { p } = await setup(page);
  await page.goto(`/#page=${p.id}`);
  await startWriting(page);
  const state = async (when: string) => log(when, await page.evaluate(() => ({
    html: document.querySelector(".tiptap")?.innerHTML.slice(0, 600),
    editable: document.querySelector(".tiptap")?.getAttribute("contenteditable"),
    focus: `${document.activeElement?.tagName}.${document.activeElement?.className}`,
    dialogs: [...document.querySelectorAll("[role=dialog], .slash-menu")].map((d) => `${d.className}|${(d.textContent || "").slice(0, 80)}`),
    toasts: [...document.querySelectorAll("[role=alert], [role=status]")].map((d) => d.textContent).slice(0, 5),
  })));
  await state("writing");
  await page.getByRole("button", { name: "Block hinzufügen", exact: true }).click();
  await page.waitForTimeout(800);
  await state("menu");
  await page.evaluate(() => {
    const w = window as unknown as { ev: string[] };
    w.ev = [];
    const option = [...document.querySelectorAll<HTMLElement>(".slash-menu [role=option]")].find((o) => o.textContent!.startsWith("Code"))!;
    const at = () => {
      const sheet = option.closest<HTMLElement>(".modal")!;
      const box = sheet.getBoundingClientRect();
      return `option ${Math.round(option.getBoundingClientRect().top)} sheet ${Math.round(box.top)}+${Math.round(box.height)} scroll ${sheet.scrollTop}/${sheet.scrollHeight} html "${document.documentElement.className}" pad ${getComputedStyle(sheet).paddingBottom}`;
    };
    addEventListener("scroll", (e) => w.ev.push(`scroll ${(e.target as Element).className ?? "document"} ${at()}`), true);
    let last = "";
    const watch = () => {
      const now = at();
      if (now !== last) w.ev.push(`frame ${now}`);
      last = now;
      requestAnimationFrame(watch);
    };
    watch();
    for (const t of ["pointerdown", "mousedown", "pointerup", "click", "focusin", "focusout"]) addEventListener(t, (e) => w.ev.push(`${t} ${(e.target as Element).tagName}.${String((e.target as Element).className).slice(0, 40)} "${((e.target as Element).textContent || "").slice(0, 20)}" y ${(e as MouseEvent).clientY} ${at()}`), true);
  });
  await page.locator(".slash-menu").getByRole("option", { name: /^Code / }).first().click();
  for (const ms of [50, 500, 2000]) {
    await page.waitForTimeout(ms);
    await state(`picked +${ms}`);
  }
  log("events", await page.evaluate(() => (window as unknown as { ev: string[] }).ev));
});
void [boardDraw, boardInsert, boardView];
