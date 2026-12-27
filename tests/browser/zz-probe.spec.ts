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
test("env", async ({ page }) => {
  await setup(page);
  await page.goto("/#home");
  log("env", await page.evaluate(() => ({ ua: navigator.userAgent, platform: navigator.platform, vendor: navigator.vendor, touch: navigator.maxTouchPoints, ontouchend: "ontouchend" in document, inner: [innerWidth, innerHeight], screen: [screen.width, screen.height], coarse: matchMedia("(pointer: coarse)").matches, Touch: typeof Touch })));
});
test("keys", async ({ page }) => {
  await setup(page);
  await page.goto("/#home");
  await page.waitForTimeout(4000);
  for (const combo of ["Control+k", "Meta+k"]) {
    await page.keyboard.press(combo);
    await page.waitForTimeout(1500);
    log(combo, await page.getByRole("dialog", { name: "Schnellsuche", exact: true }).count());
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
  }
});
for (const mode of ["allow", "block"] as const)
  test.describe(`sw ${mode}`, () => {
    test.use({ serviceWorkers: mode });
    test(`route ${mode}`, async ({ page, context }) => {
      await setup(page);
      const seen: string[] = [];
      await page.goto("/#home");
      await page.waitForTimeout(6000);
      await page.route("**/api/command", (route) => (seen.push("page"), route.fulfill({ status: 418, body: "{}" })));
      const ask = () => page.evaluate(async () => ({ controlled: !!navigator.serviceWorker?.controller, status: (await fetch("/api/command", { method: "POST", body: "{}" })).status }));
      log(`sw ${mode} page.route`, { ...(await ask()), seen });
      await page.unroute("**/api/command");
      await context.route("**/api/command", (route) => (seen.push("context"), route.fulfill({ status: 418, body: "{}" })));
      log(`sw ${mode} context.route`, { ...(await ask()), seen });
    });
  });
test("clipboard", async ({ page }) => {
  await setup(page);
  await page.goto("/#home");
  await page.waitForTimeout(2000);
  const field = async (value: string) => {
    await page.evaluate((v) => {
      document.getElementById("probe-clip")?.remove();
      const t = document.createElement("textarea");
      t.id = "probe-clip";
      t.style.cssText = "position:fixed;top:0;left:0;z-index:99999";
      t.value = v;
      document.body.append(t);
      t.focus();
      t.select();
    }, value);
  };
  await field("eins\nzwei");
  await page.keyboard.press("Control+c");
  await field("");
  await page.keyboard.press("Control+v");
  log("native copy+paste", await page.locator("#probe-clip").inputValue());
  log("writeText", await page.evaluate(() => Promise.race([navigator.clipboard.writeText("drei").then(() => "ok", (e) => String(e)), new Promise((r) => setTimeout(() => r("hangs"), 3000))])));
  await field("");
  await page.keyboard.press("Control+v");
  log("after writeText", await page.locator("#probe-clip").inputValue());
  log("readText", await page.evaluate(() => Promise.race([navigator.clipboard.readText().catch((e) => String(e)), new Promise((r) => setTimeout(() => r("hangs"), 3000))])));
});
test("reload with a request under way", async ({ page }) => {
  await setup(page);
  await page.route("**/api/slow-probe", () => {});
  await page.goto("/login?probe=1");
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    addEventListener("error", (e) => localStorage.setItem("probe-e", String(e.message)));
    addEventListener("unhandledrejection", (e) => localStorage.setItem("probe-r", String(e.reason)));
    fetch("/api/live?probe=1").catch((e) => localStorage.setItem("probe-c", String(e)));
  });
  log("before reload", "-");
  await page.reload();
  log("after reload", await page.evaluate(() => [localStorage.getItem("probe-e"), localStorage.getItem("probe-r"), localStorage.getItem("probe-c")]));
});
test("frame drag", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  const { p } = await setup(page, "whiteboard");
  await page.goto(`/#page=${p.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  const canvas = wb.locator(".wb-canvas");
  const box = (await canvas.boundingBox())!;
  log("canvas", box);
  const at = (x: number, y: number) => ({ x: box.x + box.width / 2 + x, y: box.y + box.height / 2 + y });
  const drag = async (a: { x: number; y: number }, b: { x: number; y: number }) => {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();
  };
  await page.evaluate(() => {
    const w = window as unknown as { ev: string[] };
    w.ev = [];
    for (const t of ["pointerdown", "pointerup", "pointercancel", "dragstart", "click", "selectstart", "lostpointercapture", "gotpointercapture", "scroll"])
      addEventListener(t, (e) => {
        const m = e as PointerEvent, el = e.target as Element;
        w.ev.push(`${t}@${Math.round(m.clientX ?? 0)},${Math.round(m.clientY ?? 0)} ${el.tagName}.${el.getAttribute?.("class")} in ${el.closest?.("[data-item]")?.getAttribute("class")}`);
      }, true);
  });
  const boxes = async (when: string) =>
    log(when, await page.evaluate(() => ({
      canvas: document.querySelector(".wb-canvas")!.getBoundingClientRect().toJSON(),
      frame: document.querySelector(".wb-frame rect")?.getBoundingClientRect().toJSON(),
      sticky: document.querySelector(".wb-sticky rect")?.getBoundingClientRect().toJSON(),
      world: document.querySelector("[data-world]")?.getAttribute("transform"),
      selected: [...document.querySelectorAll(".wb-item.selected")].map((e) => e.getAttribute("class")),
      focus: document.activeElement?.className,
      ev: (window as unknown as { ev: string[] }).ev.splice(0),
    })));
  await wb.getByRole("button", { name: "Rahmen", exact: true }).click();
  await drag(at(-300, -150), at(0, 150));
  await expect(wb.locator(".wb-frame")).toHaveCount(1);
  await boxes("frame drawn");
  await wb.getByRole("button", { name: "Notizzettel", exact: true }).click();
  await page.mouse.click(at(-150, 0).x, at(-150, 0).y);
  await page.keyboard.type("Im Rahmen");
  await page.keyboard.press("Escape");
  await boxes("note written");
  await page.keyboard.press("Escape");
  await boxes("escaped");
  log("hit", await page.evaluate(({ x, y }) => document.elementsFromPoint(x, y).slice(0, 5).map((e) => `${e.tagName}.${e.getAttribute("class")}`), at(-290, -140)));
  await drag(at(-290, -140), at(-240, -140));
  await page.waitForTimeout(500);
  await boxes("dragged");
  log("bounding", await wb.locator(".wb-sticky").boundingBox());
});
test("resize observer", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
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
          w.ro.push(before.map((el) => `${el.tagName}.${String(el.getAttribute("class")).slice(0, 60)} ${Math.round(el.getBoundingClientRect().width * 100) / 100}x${Math.round(el.getBoundingClientRect().height * 100) / 100}`).join(","));
        });
      }
    } as typeof ResizeObserver;
  });
  const { p } = await setup(page, "whiteboard");
  await page.goto(`/#page=${p.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  const errs = async (when: string) => log(when, await page.evaluate(() => (window as unknown as { roErr: string[] }).roErr.splice(0)));
  for (const kind of ["mindmap", "retro"]) {
    await boardInsert(wb, "Vorlagen");
    await errs(`${kind} open`);
    await page.getByRole("dialog", { name: "Vorlagen" }).locator(`[data-template="${kind}"]`).click();
    await page.waitForTimeout(800);
    await errs(`${kind} placed`);
  }
  await wb.getByRole("button", { name: "Präsentieren" }).click();
  await page.waitForTimeout(800);
  await errs("presenting");
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(600);
    await errs(`slide ${i}`);
  }
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
  await errs("ended");
});
test("full screen", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  const { p } = await setup(page, "whiteboard");
  await page.goto(`/#page=${p.id}`);
  const wb = page.getByLabel("Whiteboard", { exact: true });
  const size = () => page.evaluate(() => ({ inner: [innerWidth, innerHeight], screen: [screen.width, screen.height], full: !!document.fullscreenElement, wb: document.querySelector(".whiteboard")!.getBoundingClientRect().toJSON() }));
  log("window", await size());
  await boardView(wb, "Vollbild");
  await page.waitForTimeout(1500);
  log("full", await size());
});
test("task menu", async ({ page }) => {
  const { command, boot } = await setup(page);
  const text = `Kartons ${Date.now()}`;
  await command({ action: "page.import", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Umzug", content: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2020-01-01"><p>${text}</p></li></ul>`, format: "html" });
  await page.goto("/#tasks");
  const row = page.locator("li", { hasText: text }).locator(".my-task-text").first();
  await expect(row).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { ev: string[] };
    w.ev = [];
    const at = performance.now();
    for (const t of ["pointerdown", "pointerup", "pointercancel", "mousedown", "mouseup", "click", "auxclick", "contextmenu", "touchstart", "touchend", "focusin", "focusout", "blur", "keydown", "scroll", "resize"])
      addEventListener(t, (e) => {
        const m = e as PointerEvent, el = e.target as Element;
        w.ev.push(`${Math.round(performance.now() - at)} ${t} ${m.pointerType ?? ""} b${m.button ?? ""} d${m.detail ?? ""} trusted=${e.isTrusted} ${el.tagName ?? "window"}.${String(el.getAttribute?.("class")).slice(0, 40)}`);
      }, true);
    new MutationObserver((list) => {
      for (const r of list) {
        for (const n of r.addedNodes) if ((n as Element).querySelector?.(".my-task-menu") || (n as Element).matches?.(".my-task-menu")) w.ev.push(`${Math.round(performance.now() - at)} MENU ADDED`);
        for (const n of r.removedNodes) if ((n as Element).querySelector?.(".my-task-menu") || (n as Element).matches?.(".my-task-menu")) w.ev.push(`${Math.round(performance.now() - at)} MENU REMOVED`);
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  await row.click({ button: "right" });
  await page.waitForTimeout(1500);
  log("right click", await page.evaluate(() => (window as unknown as { ev: string[] }).ev));
  log("menus", await page.locator(".my-task-menu").count());
});
void boardDraw;
