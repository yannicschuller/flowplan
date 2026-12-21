import { test, expect, type Page } from "@playwright/test";
// Temporary probe (removed again).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function documentPage(page: Page, html: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => (await page.request.post("/api/command", { headers: { origin }, data })).json();
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: `Probe ${Date.now()}` });
  const { htmlState } = await import("../../lib/document-server");
  const generation = (await (await page.request.get(`/api/pages/${id}`)).json()).generation;
  await command({ action: "document.sync", pageId: id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  return id as string;
}
test("probe: print labels", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "once");
  const context = await browser.newContext({ baseURL: origin, viewport: { width: 1440, height: 1000 } });
  await context.addCookies([{ name: "flowplan-lang", value: "pl", url: origin }]);
  const page = await context.newPage();
  const id = await documentPage(page, '<p>Eins</p><div data-page-break="" class="page-break"></div><aside data-callout="caution"><p>Vorsicht</p></aside>');
  await page.goto(`/#page=${id}`);
  await expect(page.locator("html")).toHaveAttribute("lang", "pl", { timeout: 30_000 });
  await expect(page.locator(".ProseMirror").first().locator(".page-break")).toHaveCount(1, { timeout: 20_000 });
  const state = (label: string) =>
    page.evaluate((label) => {
      const all = [...document.querySelectorAll(".ProseMirror")].map((el) => {
        const aside = el.querySelector('[data-callout="caution"]');
        return `${el.className}|ce=${el.getAttribute("contenteditable")}|aside=${aside ? `${aside.tagName}.${aside.className} before=${getComputedStyle(aside, "::before").content} display=${getComputedStyle(aside).display}` : "-"}`;
      });
      return `${label}: ${all.join(" || ")} vars=${getComputedStyle(document.documentElement).getPropertyValue("--callout-label-caution")}`;
    }, label);
  console.log("PRINTPROBE", await state("screen-early"));
  await page.emulateMedia({ media: "print" });
  console.log("PRINTPROBE", await state("print-early"));
  await page.emulateMedia({ media: "screen" });
  await expect(page.locator('.ProseMirror[contenteditable="true"]')).toHaveCount(1, { timeout: 20_000 });
  console.log("PRINTPROBE", await state("screen-editor"));
  await page.emulateMedia({ media: "print" });
  console.log("PRINTPROBE", await state("print-editor"));
  await context.close();
});
