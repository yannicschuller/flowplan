import { test, expect } from "@playwright/test";

// Measurement only (not committed): a long document, 1.5 M characters, 600 sections.
test("perf: long document", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop only");
  test.setTimeout(900_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data, timeout: 300_000 });
    expect(response.ok(), (await response.text()).slice(0, 300)).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const host = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: `Perf ${Date.now()}` });
  const filler = "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris.";
  const code = Array.from({ length: 30 }, (_, i) => `console.log("line ${i + 1}");`).join("\n");
  let html = "";
  for (let s = 1; s <= 600; s++) {
    html += `<h2>Section ${s}</h2>`;
    for (let n = 1; n <= 12; n++) html += `<p>Paragraph ${s}.${n} ${filler}</p>`;
    if (s % 25 === 0) html += `<pre><code>${code}</code></pre>`;
  }
  const chars = html.replace(/<[^>]+>/g, "").length;
  const { htmlState } = await import("../../lib/document-server");
  const read = async () => (await page.request.get(`/api/pages/${host.id}`)).json();
  await command({ action: "document.sync", pageId: host.id, generation: (await read()).generation, update: Buffer.from(htmlState(html)).toString("base64") });
  await page.addInitScript(() => {
    const w = window as unknown as { longest: number; tasks: number; blocking: number };
    w.longest = 0;
    w.tasks = 0;
    w.blocking = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        w.longest = Math.max(w.longest, e.duration);
        w.tasks++;
        w.blocking += Math.max(0, e.duration - 50);
      }
    }).observe({ type: "longtask", buffered: true });
  });
  await page.goto("/#home");
  await page.waitForTimeout(3000);
  const start = Date.now();
  await page.evaluate((id) => (location.hash = `#page=${id}`), host.id);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor.locator(":scope > p").first()).toBeVisible({ timeout: 600_000 });
  const firstParagraph = Date.now() - start;
  await expect(editor.locator(":scope > h2", { hasText: "Section 600" })).toBeAttached({ timeout: 600_000 });
  const lastSection = Date.now() - start;
  await page.waitForTimeout(5000);
  const load = await page.evaluate(() => {
    const w = window as unknown as { longest: number; tasks: number; blocking: number };
    const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0;
    return {
      elements: document.querySelectorAll("*").length,
      inEditor: document.querySelectorAll(".ProseMirror *").length,
      handles: document.querySelectorAll(".document-block-handle").length,
      circles: document.querySelectorAll("circle").length,
      longestTask: Math.round(w.longest),
      longTasks: w.tasks,
      blocking: Math.round(w.blocking),
      heapMb: Math.round(heap / 1e6),
    };
  });
  // Typing 16 characters at the end of a paragraph near the top.
  await editor.locator(":scope > p").nth(2).click();
  await page.keyboard.press("End");
  await page.waitForTimeout(2000);
  const latencies: number[] = [];
  for (const key of "typing sixteen!!") {
    const t0 = Date.now();
    await page.keyboard.press(key === " " ? "Space" : key);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
    latencies.push(Date.now() - t0);
  }
  latencies.sort((a, b) => a - b);
  const result = { chars, firstParagraph, lastSection, ...load, keyMedian: latencies[8], keyMax: latencies[15] };
  console.log("PERF " + JSON.stringify(result));
  await info.attach("perf", { body: JSON.stringify(result), contentType: "application/json" });
});
