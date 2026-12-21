import { test, expect } from "@playwright/test";
// Temporary probe (removed again): what lies above the outline toggle.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test("probe: above the outline toggle on an iPad", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile", "once");
  const context = await browser.newContext({ viewport: { width: 810, height: 1080 }, isMobile: true, hasTouch: true, locale: "de-DE", storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] } });
  const page = await context.newPage();
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const doc = (boot.pages as { id: string; kind: string; title: string }[]).find((p) => p.kind === "document" && /Willkommen|Welcome/.test(p.title))!;
  await page.goto("/#home");
  await expect(page.locator(".home-grid")).toBeVisible();
  await page.waitForTimeout(4000);
  const chunks = await page.evaluate(() => performance.getEntriesByName("flowplan:editor-idle-preload").length);
  await page.goto(`/#page=${doc.id}`);
  await expect(page.locator(".ProseMirror li[data-checked]").first()).toBeVisible({ timeout: 30_000 });
  const look = () =>
    page.evaluate(() => {
      const t = document.querySelector<HTMLElement>(".outline-toggle");
      if (!t) return "no toggle";
      const r = t.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const desc = (el: Element | null) => (el ? `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).split(" ").join(".")}` : "-");
      const above = [1, 4, 8, 12, 16, 20].map((d) => `${d}:${desc(document.elementFromPoint(cx, r.top - d))}`);
      const tb = document.querySelector(".editor-toolbar")?.getBoundingClientRect();
      const before = getComputedStyle(t, "::before");
      return `toggle ${Math.round(r.top)}-${Math.round(r.bottom)} parent ${desc(t.parentElement)} toolbar ${tb ? `${Math.round(tb.top)}-${Math.round(tb.bottom)}` : "-"} before ${before.content} ${before.inset} ${before.top} | ${above.join(" ")}`;
    });
  console.log(`PROBE idle-mark=${chunks} at once: ${await look()}`);
  await page.waitForTimeout(3000);
  console.log(`PROBE later: ${await look()}`);
  await context.close();
});
