import { test, expect, type Page } from "@playwright/test";
import { boardDraw, boardInsert, boardView } from "./whiteboard-ui";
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
test("resize observer, exact flow", async ({ page }) => {
  await page.addInitScript(() => {
    const Own = ResizeObserver, w = window as unknown as { ro: string[]; roErr: string[] };
    w.ro = [];
    w.roErr = [];
    addEventListener("error", (e) => w.roErr.push(`${e.message} after ${w.ro.slice(-6).join(" ; ")}`));
    window.ResizeObserver = class extends Own {
      constructor(run: ResizeObserverCallback) {
        super((entries, self) => {
          const before = entries.map((e) => e.target);
          run(entries, self);
          w.ro.push(`${Math.round(performance.now())} ` + before.map((el) => `${el.tagName}.${String(el.getAttribute("class")).slice(0, 60)} ${Math.round(el.getBoundingClientRect().width * 100) / 100}x${Math.round(el.getBoundingClientRect().height * 100) / 100}`).join(","));
        });
      }
    } as typeof ResizeObserver;
  });
  page.on("pageerror", (e) => void page.evaluate(() => ({ now: performance.now(), ro: (window as unknown as { ro: string[] }).ro.slice(-10), err: (window as unknown as { roErr: string[] }).roErr })).then((v) => log("ro at error " + e.message, v)));
  const { p: board } = await setup(page, "whiteboard");
  await page.goto(`/#page=${board.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  // Templates wait in the "+" panel (phones: the sheet behind "Weitere Werkzeuge").
  const templates = () => boardInsert(wb, "Vorlagen");
  await templates();
  await page
    .getByRole("dialog", { name: "Vorlagen" })
    .locator('[data-template="mindmap"]')
    .click();
  await expect(wb.locator(".wb-shape")).toHaveCount(5);
  await expect(wb.locator(".wb-connector")).toHaveCount(4);
  await templates();
  await page
    .getByRole("dialog", { name: "Vorlagen" })
    .locator('[data-template="retro"]')
    .click();
  await expect(wb.locator(".wb-frame")).toHaveCount(3);
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/pages/${board.id}`)).json()).html,
    )
    .toContain("Zentrales Thema");
  // Presenting walks through the frames.
  await wb.getByRole("button", { name: "Präsentieren" }).click();
  const bar = wb.locator(".wb-present");
  await expect(bar).toContainText("1 / 3");
  await bar.getByRole("button", { name: "Nächster Rahmen" }).click();
  await expect(bar).toContainText("2 / 3");
  await page.keyboard.press("ArrowRight");
  await expect(bar).toContainText("Maßnahmen · 3 / 3");
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await page.waitForTimeout(500);
});
test.describe("cut off", () => {
  test.use({ serviceWorkers: "block" });
  test("requests cut off by a reload", async ({ page }) => {
    await setup(page);
    await page.route("**/api/slow-probe", () => {});
    await page.goto("/login?probe=1");
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      addEventListener("error", (e) => localStorage.setItem("probe-e", String(e.message)));
      addEventListener("unhandledrejection", (e) => localStorage.setItem("probe-r", String(e.reason)));
      fetch("/api/slow-probe").catch((e) => localStorage.setItem("probe-c", String(e)));
    });
    await page.waitForTimeout(300);
    log("reload now", "-");
    await page.reload();
    log("seen by scripts", await page.evaluate(() => [localStorage.getItem("probe-e"), localStorage.getItem("probe-r"), localStorage.getItem("probe-c")]));
  });
});
test("requests cut off in the app", async ({ page }) => {
  await setup(page);
  await page.goto("/#home");
  await page.evaluate(() => {
    addEventListener("error", (e) => localStorage.setItem("probe-e", String(e.message)));
    addEventListener("unhandledrejection", (e) => localStorage.setItem("probe-r", String(e.reason)));
  });
  for (let i = 0; i < 3; i++) {
    log("app reload", i);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(400 * i);
  }
  log("seen by scripts", await page.evaluate(() => [localStorage.getItem("probe-e"), localStorage.getItem("probe-r")]));
});
test("where the button is let go", async ({ page }) => {
  const { command } = await setup(page);
  const other = await command({ action: "workspace.create", name: `Privat ${Date.now()}` });
  const boot = await (await page.request.get(`/api/bootstrap?workspace=${other.id}`)).json();
  const text = `Kartons ${Date.now()}`;
  await command({ action: "page.import", workspaceId: other.id, spaceId: boot.spaces[0].id, title: "Umzug", content: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2020-01-01"><p>${text}</p></li></ul>`, format: "html" });
  await page.goto("/#tasks");
  const row = page.locator("li", { hasText: text }).locator(".my-task-text").first();
  await expect(row).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { ev: string[] };
    w.ev = [];
    for (const t of ["pointerdown", "pointerup", "contextmenu", "click"])
      addEventListener(t, (e) => {
        const m = e as PointerEvent, el = e.target as Element;
        w.ev.push(`${t}@${Math.round(m.clientX)},${Math.round(m.clientY)} trusted=${e.isTrusted} ${el.tagName}.${el.getAttribute("class")} "${(el.textContent || "").slice(0, 30)}" menu=${document.querySelectorAll(".my-task-menu").length}`);
      }, true);
  });
  await row.click({ button: "right", delay: 400 });
  await page.waitForTimeout(800);
  log("held right click", await page.evaluate(() => (window as unknown as { ev: string[] }).ev));
  log("menus after", await page.locator(".my-task-menu").count());
});
void [boardDraw, boardInsert, boardView];
