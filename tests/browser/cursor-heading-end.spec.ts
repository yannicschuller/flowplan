import type { Editor } from "@tiptap/core";
import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";
import { nextFrame } from "./frame-signals";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { join } from "node:path";

// #1102: someone typing at the end of a heading – the others saw their
// caret about two letters to the right of the text, in empty space: the
// heading's link symbol (invisible until hovered) stood between the text
// and the caret. The caret now stands right after the last letter shown,
// while the person types and after.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

const editorText = (p: Page) =>
  p.locator(".tiptap").evaluate((el: HTMLElement & { editor: Editor }) => el.editor.getText());

// How far the caret in the heading stands right of the heading's last
// letter shown (null: no caret there), in CSS pixels.
const caretAhead = (p: Page) =>
  p.locator(".tiptap h1").evaluate((heading) => {
    const caret = heading.querySelector(".collaborator-cursor");
    if (!caret) return null;
    let last: Text | null = null;
    const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode())
      if (n instanceof Text && n.textContent && !n.parentElement?.closest(".collaborator-cursor, .heading-link")) last = n;
    if (!last) return null;
    const range = document.createRange();
    range.setStart(last, last.length - 1);
    range.setEnd(last, last.length);
    const letter = range.getBoundingClientRect();
    return caret.getBoundingClientRect().left - letter.right;
  });

test("the caret of someone typing at the end of a heading stands right after their last letter", async ({ page, browser }) => {
  if (!/^\/tmp\/flowplan-(?:cursors|inline)-e2e\.[A-Za-z0-9]+$/.test(process.env.FLOWPLAN_DATA_DIR || ""))
    throw new Error("Cursor tests require their isolated data directory.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const r = await page.request.post("/api/command", { data, headers: { origin } });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const area = await command({ action: "space.create", workspaceId: boot.workspace.id, name: `Caret ${randomUUID()}`, private: false });
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: area.id, title: "Caret document" });
  // Imported here, not at the top: see playwright.config.ts.
  const { htmlState } = await import("../../modules/document-model/document-server");
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const html = "<h1>Flachs</h1><p>Alpha Bravo</p>";
  db.prepare("UPDATE documents SET html=?,state=? WHERE page_id=?").run(html, htmlState(html), doc.id);
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, uid, "Sebastian Karas", `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, uid, "editor");
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(
    createHash("sha256").update(token).digest("hex"),
    uid,
    "[]",
    Date.now() + 3600000,
  );
  const mobile = test.info().project.name === "mobile";
  const context = await browser.newContext({ viewport: page.viewportSize(), isMobile: mobile, hasTouch: mobile });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  const other = await context.newPage();
  const errors: string[] = [];
  for (const p of [page, other]) p.on("pageerror", (e) => errors.push(e.message));
  try {
    for (const p of [page, other]) {
      await p.goto(`${origin}/#page=${doc.id}`);
      if (mobile) {
        const shade = p.locator(".nav-shade");
        if (await shade.isVisible()) await shade.click({ position: { x: 300, y: 600 } });
      }
      await expect(p.locator(".tiptap")).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => editorText(p)).toContain("Flachs");
    }
    // The other one writes at the end of the heading.
    await other.locator(".tiptap").evaluate((el: HTMLElement & { editor: Editor }) => {
      const { editor } = el;
      editor.commands.focus();
      editor.commands.setTextSelection(1 + "Flachs".length);
    });
    await expect(other.locator(".tiptap")).toBeFocused();
    await expect(page.locator(".tiptap h1 .collaborator-cursor")).toHaveCount(1);
    await expect.poll(() => caretAhead(page)).toBeLessThan(3);
    // While they type, the caret is never ahead of the text shown here.
    const samples: number[] = [];
    let typing = true;
    const sampling = (async () => {
      while (typing) {
        const ahead = await caretAhead(page);
        if (ahead !== null) samples.push(ahead);
        await nextFrame(page);
      }
    })();
    for (const char of "-Produktion") await other.keyboard.type(char, { delay: 40 });
    await expect.poll(() => editorText(page)).toContain("Flachs-Produktion");
    typing = false;
    await sampling;
    expect(samples.length).toBeGreaterThan(5);
    expect(Math.max(...samples), JSON.stringify(samples)).toBeLessThan(3);
    // And once they stop, right after the last letter.
    await expect.poll(() => caretAhead(page)).toBeLessThan(3);
    await expect.poll(async () => Math.abs((await caretAhead(page)) ?? 99)).toBeLessThan(3);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    db.close();
  }
});
