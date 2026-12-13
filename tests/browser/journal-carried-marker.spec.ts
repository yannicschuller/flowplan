import { test, expect, type Locator } from "@playwright/test";

// The ↻ of a task carried over from an earlier journal day (#1114): in the
// gap between the checkbox and the text, centred on the first line – on
// phones too, where it sat above and left of the box – while the task without
// it keeps its text where it was, and on phones the box keeps its 44 px.
test("a carried task's ↻ sits between its checkbox and its text", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const html =
    '<ul data-type="taskList">' +
    '<li data-type="taskItem" data-checked="false" data-journal-since="2026-09-01"><p>Übernommen</p></li>' +
    '<li data-type="taskItem" data-checked="false" data-status="progress" data-journal-since="2026-09-01"><p>Übernommen in Arbeit</p></li>' +
    '<li data-type="taskItem" data-checked="false"><p>Neu geschrieben</p></li>' +
    "</ul>";
  const p = await (
    await page.request.post("/api/command", {
      headers: { origin },
      data: { action: "page.import", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Übernommen ${info.project.name} ${Date.now()}`, content: html, format: "html" },
    })
  ).json();
  await page.goto(`/#page=${p.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toContainText("Neu geschrieben");
  const task = (text: string) =>
    editor.locator("li[data-checked]", { has: page.locator(":scope > div > p", { hasText: new RegExp(`^${text}$`) }) });

  // The boxes of the label's ::before (the ↻) and ::after (the touch area),
  // the checkbox and the first line of the text, in page coordinates.
  const geometry = (item: Locator) =>
    item.evaluate((li) => {
      const label = li.querySelector(":scope > label")!;
      const own = label.getBoundingClientRect();
      const pseudo = (which: string) => {
        const style = getComputedStyle(label, which);
        const left = own.left + parseFloat(style.left);
        const top = own.top + parseFloat(style.top);
        return { content: style.content, left, top, right: left + parseFloat(style.width), bottom: top + parseFloat(style.height) };
      };
      const box = label.querySelector("input")!.getBoundingClientRect();
      const text = li.querySelector(":scope > div > p")!;
      const line = text.getBoundingClientRect();
      return {
        marker: pseudo("::before"),
        touch: pseudo("::after"),
        box: { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
        text: { left: line.left, top: line.top, bottom: line.top + parseFloat(getComputedStyle(text).lineHeight) },
      };
    });

  const plain = await geometry(task("Neu geschrieben"));
  expect(plain.marker.content).toBe("none");
  for (const text of ["Übernommen", "Übernommen in Arbeit"]) {
    const g = await geometry(task(text));
    expect(g.marker.content).toBe('"↻"');
    // Between the box and the text …
    expect(g.marker.left).toBeGreaterThanOrEqual(g.box.right - 0.5);
    expect(g.marker.right).toBeLessThanOrEqual(g.text.left + 0.5);
    // … within the first line, about level with the box.
    expect(g.marker.top).toBeGreaterThanOrEqual(g.text.top - 0.5);
    expect(g.marker.bottom).toBeLessThanOrEqual(g.text.bottom + 0.5);
    expect(Math.abs((g.marker.top + g.marker.bottom) / 2 - (g.box.top + g.box.bottom) / 2)).toBeLessThanOrEqual(3);
    // No extra gap: the text starts where the one of a task without ↻ does.
    expect(Math.abs(g.text.left - plain.text.left)).toBeLessThanOrEqual(0.5);
    if (info.project.name === "mobile") {
      // The checkbox keeps its 44 px touch area (the label's ::after).
      expect(g.touch.content).toBe('""');
      expect(g.touch.right - g.touch.left).toBeGreaterThanOrEqual(44);
      expect(g.touch.bottom - g.touch.top).toBeGreaterThanOrEqual(44);
    }
  }
  expect(errors).toEqual([]);
  await page.request.post("/api/command", { headers: { origin }, data: { action: "page.delete", workspaceId: boot.workspace.id, pageId: p.id } });
});
