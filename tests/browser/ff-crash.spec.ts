import { test, expect, type Page } from "@playwright/test";
async function fixture(page: Page, title: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const host = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title });
  const read = async () => (await page.request.get(`/api/pages/${host.id}`)).json();
  const { htmlState } = await import("../../lib/document-server");
  await command({
    action: "document.sync",
    pageId: host.id,
    generation: (await read()).generation,
    update: Buffer.from(
      htmlState("<p>Intro</p><details><summary>Mehr</summary><div><p>Geheim</p><p>Zweite Zeile</p></div></details><p>Ende</p>"),
    ).toString("base64"),
  });
  return { host, command, read };
}

type Step = "none" | "content" | "title" | "titleUndoKey";
const reads = {
  locator: (page: Page) => page.getByLabel("Dokumentinhalt", { exact: true }).locator("p").allTextContents(),
  evaluate: (page: Page) => page.evaluate(() => [...document.querySelectorAll(".ProseMirror p")].map((p) => p.textContent)),
  nothing: async (page: Page) => (await page.waitForTimeout(6000), page.title()),
};
for (const step of ["none", "content", "title", "titleUndoKey"] as Step[])
  for (const read of Object.keys(reads) as (keyof typeof reads)[])
    test(`${step} / ${read}`, async ({ page }) => {
      test.setTimeout(60_000);
      const t0 = Date.now();
      const say = (text: string) => console.log(`FF ${step}/${read} ${Date.now() - t0} ${text}`);
      page.on("crash", () => say("CRASH"));
      page.on("pageerror", (e) => say("pageerror " + e.message));
      page.on("console", (m) => m.type() === "error" && say("console " + m.text().slice(0, 300)));
      const f = await fixture(page, `Crash ${Date.now()}`);
      await page.goto(`/#page=${f.host.id}`);
      const editor = page.getByLabel("Dokumentinhalt", { exact: true });
      const title = editor.locator("details .toggle-title");
      await expect(title).toHaveText("Mehr", { timeout: 30_000 });
      await page.waitForTimeout(800);
      if (step === "content") {
        await editor.getByText("Geheim", { exact: true }).click();
        await page.keyboard.press("End");
        await page.keyboard.type(" und lang", { delay: 20 });
      } else if (step !== "none") {
        await title.click();
        await page.keyboard.press("End");
        await page.keyboard.type(" ab", { delay: 20 });
        if (step === "titleUndoKey") await page.keyboard.press("ControlOrMeta+z");
      }
      say("before read");
      say("read " + JSON.stringify(await reads[read](page)));
      await page.waitForTimeout(3000);
      say("alive " + (await page.title()));
    });
