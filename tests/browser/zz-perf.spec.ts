import { test, expect } from "@playwright/test";
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test("how long a cell takes", async ({ page }, info) => {
  test.setTimeout(170_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => (await page.request.post("/api/command", { headers: { origin }, data })).json();
  await command({ action: "profile.onboarded" });
  await command({ action: "admin.settings", settings: { officeServerUrl: "" } });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "folder", title: `Perf ${Date.now()}` });
  const file = await (await page.request.post("/api/office/new", { headers: { origin }, data: { pageId: id, kind: "sheet", name: "Kosten" } })).json();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Profiler.enable");
  const metrics = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  await page.goto(`/#office/${file.id}`);
  await expect(page.locator(".office-screen[data-shown] .sheet-grid canvas")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(2000);
  const say = (...x: unknown[]) => console.log("PERF", info.project.name, ...x);
  say("dom", await page.evaluate(() => ({ nodes: document.querySelectorAll("*").length, dpr: devicePixelRatio, canvas: [...document.querySelectorAll("canvas")].map((c) => `${c.width}x${c.height}`) })));
  const name = page.getByRole("textbox", { name: "Zelle, zu der es geht" });
  await name.click();
  let t = Date.now();
  await page.keyboard.type("abcdefghij");
  say("10 keys in a plain field", Date.now() - t);
  await cdp.send("Profiler.start");
  const step = async (what: string, run: () => Promise<unknown>) => {
    const a = await metrics(); t = Date.now(); await run(); const ms = Date.now() - t; const b = await metrics();
    const d = (k: string) => Math.round((b[k] - a[k]) * 1000);
    say(what, ms, "ms | task", d("TaskDuration"), "script", d("ScriptDuration"), "style", d("RecalcStyleDuration"), "layout", d("LayoutDuration"), "styles", b.RecalcStyleCount - a.RecalcStyleCount);
  };
  for (let r = 1; r < 5; r++) {
    await step(`row ${r} go`, async () => { await name.fill(`A${r}`); await name.press("Enter"); });
    for (const x of ["Item", "240", "45.6", `=B${r}+C${r}`]) {
      await step(`row ${r} type ${x}`, () => page.keyboard.type(x));
      await step(`row ${r} tab`, () => page.keyboard.press("Tab"));
    }
  }
  const { profile } = await cdp.send("Profiler.stop");
  const self = new Map<string, number>(); const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  profile.samples!.forEach((s, i) => { const f = byId.get(s)!.callFrame; const k = `${f.functionName || "(anon)"} ${f.url.split("/").pop()}:${f.lineNumber}:${f.columnNumber}`; self.set(k, (self.get(k) || 0) + profile.timeDeltas![i]); });
  for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 25)) say("self", Math.round(v / 1000), k);
});
