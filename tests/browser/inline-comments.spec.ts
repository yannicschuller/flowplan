import { test, expect, type Page, type Browser } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { join } from "node:path";
import { ensureAccount } from "./sign-in-form";
import { pageErrors, selectAll } from "./engines";

// Some of these specs answer requests themselves: in WebKit those of a page
// with a service worker pass Playwright's routes by, even the ones the worker
// leaves alone.
test.use({ serviceWorkers: "block" });
// The first view after a full navigation (editor chunk, comments) may take
// longer than an assertion's 5 s on a busy dev server.
const LOAD = 30_000;

// One button opens the text comments; "New" in the panel starts a comment
// on the selection (#314). The button shows only with open text comments
// (#1284): before the first one, ⌘⌥M / Ctrl+Alt+M starts it.
async function newComment(page: Page) {
  const toggle = page.getByRole("button", { name: /^Textkommentare \(/ });
  if (!(await toggle.count())) return await page.keyboard.press("ControlOrMeta+Alt+m");
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await page.getByRole("button", { name: "Neuer Textkommentar", exact: true }).click();
}
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function fixture(page: Page, browser: Browser) {
  if (!process.env.FLOWPLAN_DATA_DIR?.startsWith("/tmp/flowplan-inline-e2e."))
    throw new Error("Use isolated inline-comment data.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>, p = page) => {
    const r = await p.request.post("/api/command", {
      headers: { origin },
      data,
    });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  // These specs use the panel below the document; the margin beside it
  // (#387) is tested in comment-margin.spec.ts.
  await command({ action: "profile.commentMargin", commentMargin: false });
  const area = await command({
    action: "space.create",
    workspaceId: boot.workspace.id,
    name: `Inline ${randomUUID()}`,
    private: false,
  });
  const doc = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: area.id,
    title: "Inline review",
  });
  const database = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: area.id,
    title: "Review records",
    kind: "database",
  });
  const row = await command({
    action: "row.create",
    pageId: database.id,
    cells: { title: "Review entry" },
  });
  await page.request.get(`/api/pages/${database.id}/rows/${row.id}`);
  // Imported here, not at the top: see playwright.config.ts.
  const { htmlState } = await import("../../lib/document-server");
  const db = new DatabaseSync(
    join(process.env.FLOWPLAN_DATA_DIR, "flowplan.sqlite"),
  );
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const html =
      "<p>Alpha Bravo Charlie Delta</p><ul><li><p>Nested review</p></li></ul>",
    state = htmlState(html);
  db.prepare("UPDATE documents SET state=?,html=? WHERE page_id=?").run(
    state,
    html,
    doc.id,
  );
  db.prepare("UPDATE row_documents SET state=?,html=? WHERE row_id=?").run(
    state,
    html,
    row.id,
  );
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(
    uid,
    uid,
    "Review Reader",
    `${uid}@test.invalid`,
    Date.now(),
  );
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(
    boot.workspace.id,
    uid,
    "viewer",
  );
  db.prepare("UPDATE users SET comment_margin=0 WHERE id=?").run(uid);
  // The reader follows both pages: new comments reach followers, not the
  // whole workspace (lib/comment-recipients.ts).
  for (const followed of [doc.id, database.id])
    db.prepare("INSERT INTO page_follows(user_id,page_id,created_at) VALUES(?,?,?)").run(uid, followed, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(
    createHash("sha256").update(token).digest("hex"),
    uid,
    "[]",
    Date.now() + 3600000,
  );
  const context = await browser.newContext({
    viewport: page.viewportSize(),
    isMobile: test.info().project.name === "mobile",
    hasTouch: test.info().project.name === "mobile",
  });
  await context.addCookies([
    { name: "flowplan_session", value: token, url: origin },
  ]);
  const other = await context.newPage(),
    errors: string[] = [];
  for (const p of [page, other])
    pageErrors(p, errors);
  async function open(p: Page, record = false) {
    await p.goto("about:blank");
    await p.goto(`${origin}/#page=${record ? database.id : doc.id}`);
    if (test.info().project.name === "mobile") {
      const shade = p.locator(".nav-shade");
      if (await shade.isVisible())
        await shade.click({ position: { x: 300, y: 600 } });
    }
    if (record)
      await p.locator(`[data-row-id="${row.id}"] .title-cell`).click();
    await expect(p.locator(".tiptap")).toContainText("Alpha Bravo", { timeout: LOAD });
  }
  async function threads(record = false, p = page, detail = "") {
    return (
      await p.request.get(
        `/api/threads?page=${record ? database.id : doc.id}${record ? `&row=${row.id}` : ""}${detail ? `&thread=${detail}` : ""}`,
      )
    ).json();
  }
  return {
    boot,
    doc,
    database,
    row,
    area,
    db,
    uid,
    context,
    other,
    errors,
    command,
    open,
    threads,
  };
}
async function select(page: Page, from = 7, to = 12) {
  await page.locator(".tiptap.document-editor").evaluate(
    (el, range) => {
      const editor = (el as HTMLElement & { editor: any }).editor;
      editor.commands.focus();
      editor.commands.setTextSelection(range);
    },
    { from, to },
  );
  await expect(page.locator(".tiptap.document-editor")).toBeFocused();
}
async function create(page: Page, body = "Please review") {
  await select(page);
  await newComment(page);
  await page.getByLabel("Kommentar zur Textstelle", { exact: true }).fill(body);
  await page
    .getByRole("button", { name: "Kommentar senden", exact: true })
    .click();
  await expect(page.locator(".inline-comment-message")).toContainText(body);
}
async function openThread(page: Page) {
  await page.getByRole("button", { name: /Textkommentare \(/ }).click();
  await page.locator(".inline-thread-link").first().click();
  await expect(page.getByLabel("Antwort", { exact: true })).toBeVisible();
}
// Types over the whole text of the comment being edited. The field focuses
// itself (CommentComposer's autoFocus), and ProseMirror checks 20 ms after
// a focus whether the DOM selection is still the one it last saw, writing
// its own back if not. fill() selects everything in the DOM and types in a
// second CDP call: on a busy runner that overdue check ran in between,
// before Chrome reported the new selection, and put the caret back at the
// end – the text was added ("Please reviewMy pending edit", mobile). Mod-a
// selects through the editor's own command, so ProseMirror's selection
// changes with the DOM and the check finds nothing to restore.
async function retypeEdit(page: Page, text: string) {
  const field = page.getByRole("textbox", { name: "Kommentartext bearbeiten", exact: true });
  await expect(field).toBeFocused();
  await selectAll(field);
  await page.keyboard.insertText(text);
  await expect(field).toHaveText(text);
}
test("inline document threads support reader replies, editing, reactions, resolution and deletion on desktop and mobile", async ({
  page,
  browser,
}, info) => {
  const f = await fixture(page, browser);
  try {
    await f.open(page);
    await create(page);
    await expect(page.locator(".inline-comment-mark")).toHaveText("Bravo");
    await f.open(f.other);
    await openThread(f.other);
    await f.other.getByLabel("Antwort", { exact: true }).fill("Reader reply");
    await f.other
      .getByRole("button", { name: "Antwort senden", exact: true })
      .click();
    await expect(f.other.locator(".inline-comment-message")).toHaveCount(2);
    await expect(
      f.other.getByRole("button", { name: "Als erledigt markieren", exact: true }),
    ).toHaveCount(0);
    await expect(page.locator(".inline-comment-message")).toHaveCount(2, {
      timeout: 10000,
    });
    const message = page.locator(".inline-comment-message").first();
    await message
      .getByRole("button", { name: "Kommentar bearbeiten", exact: true })
      .click();
    await retypeEdit(page, "Reviewed with detail");
    await page
      .getByRole("button", { name: "Änderung speichern", exact: true })
      .click();
    await expect(message).toContainText("Reviewed with detail");
    await message
      .getByRole("button", { name: "Emoji-Reaktion hinzufügen", exact: true })
      .click();
    const picker = page.getByRole("dialog", {
      name: "Emoji-Reaktion",
      exact: true,
    });
    await picker.getByLabel("Emoji suchen", { exact: true }).fill("Rakete");
    await picker.getByRole("button", { name: /Rakete 🚀/i }).click();
    await expect(
      message.getByRole("button", { name: "🚀 1 Reaktion", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({
      path: `test-results/inline-comments-verification/thread-${info.project.name}.png`,
      fullPage: true,
    });
    await page
      .getByRole("button", { name: "Als erledigt markieren", exact: true })
      .click();
    await expect(
      page.getByText("Dieser Thread ist erledigt.", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Textkommentare schließen", exact: true })
      .click();
    await expect(page.locator(".inline-comment-mark")).toHaveCount(0);
    // Only a resolved thread is left: no button below the document (#1284).
    // The page's comments list it under "Erledigt" and open it here by its
    // link, as do notifications.
    await expect(page.getByRole("button", { name: /Textkommentare \(/ })).toHaveCount(0);
    const [resolved] = await f.threads();
    await page.evaluate((hash) => {
      location.hash = hash;
    }, `page=${f.doc.id}&thread=${resolved.id}`);
    await page
      .getByRole("button", { name: "Wieder öffnen", exact: true })
      .click();
    await message
      .getByRole("button", { name: "Kommentar löschen", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Kommentar endgültig löschen", exact: true })
      .click();
    await expect(page.locator(".inline-comment-message").first()).toContainText(
      "Kommentar gelöscht",
    );
    await expect(page.locator(".inline-comment-message").last()).toContainText(
      "Reader reply",
    );
    const html = await page
      .locator(".tiptap")
      .evaluate((el) => (el as HTMLElement & { editor: any }).editor.getHTML());
    expect(html).not.toContain("inline-comment");
    expect(html).not.toContain("Reader reply");
    // Back to the page's own address: with "&thread=" the reload would open
    // the thread's panel by itself, and the button would close it again.
    await page.evaluate((hash) => {
      location.hash = hash;
    }, `page=${f.doc.id}`);
    await page.reload();
    await openThread(page);
    await expect(page.locator(".inline-comment-message").last()).toContainText(
      "Reader reply",
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expect(f.other.locator(".tiptap")).toHaveAttribute(
      "contenteditable",
      "false",
    );
    await f.other.locator(".tiptap").evaluate((el) => {
      (el as HTMLElement).focus();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const offset = node.textContent?.indexOf("Delta") ?? -1;
        if (offset < 0) continue;
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + 5);
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        break;
      }
      document.dispatchEvent(new Event("selectionchange"));
    });
    await newComment(f.other);
    await expect(
      f.other.locator(".inline-comment-new blockquote"),
    ).toHaveText("Delta");
    await f.other
      .getByLabel("Kommentar zur Textstelle", { exact: true })
      .fill("Reader starts a thread");
    await f.other
      .getByRole("button", { name: "Kommentar senden", exact: true })
      .click();
    await expect(f.other.locator(".inline-comment-message")).toContainText(
      "Reader starts a thread",
    );
    await f.other
      .getByRole("button", { name: "Als erledigt markieren", exact: true })
      .click();
    await expect(
      f.other.getByText("Dieser Thread ist erledigt.", { exact: true }),
    ).toBeVisible();
    expect(f.errors).toEqual([]);
  } finally {
    await f.context.close();
    f.db.close();
  }
});
test("comment anchors follow typing, stale edits keep drafts, and deleted text leaves an accessible thread", async ({
  page,
  browser,
}) => {
  const f = await fixture(page, browser);
  try {
    await f.open(page);
    await create(page);
    const thread = (await f.threads())[0];
    await page
      .locator(".inline-comment-message")
      .first()
      .getByRole("button", { name: "Kommentar bearbeiten", exact: true })
      .click();
    await retypeEdit(page, "My pending edit");
    await f.command({
      action: "thread.edit",
      pageId: f.doc.id,
      threadId: thread.id,
      messageId: thread.messages[0].id,
      version: 1,
      body: "Concurrent edit",
    });
    await page
      .getByRole("button", { name: "Änderung speichern", exact: true })
      .click();
    await expect(
      page.locator(".inline-comment-panel").getByRole("alert"),
    ).toContainText("Entwurf bleibt erhalten");
    await expect(
      page.getByRole("textbox", {
        name: "Kommentartext bearbeiten",
        exact: true,
      }),
    ).toHaveText("My pending edit");
    await page
      .getByRole("button", { name: "Bearbeitung abbrechen", exact: true })
      .click();
    await select(page, 1, 1);
    await page.keyboard.insertText("New ");
    await expect(page.locator(".inline-comment-mark")).toHaveText("Bravo");
    await expect
      .poll(async () => {
        const data = await (
          await page.request.get(`/api/pages/${f.doc.id}`)
        ).json();
        return data.html;
      })
      .toContain("New Alpha");
    await page.reload();
    await expect(page.locator(".inline-comment-mark")).toHaveText("Bravo", { timeout: LOAD });
    await page.locator(".inline-comment-mark").click();
    await expect(page.locator(".inline-comment-message")).toContainText(
      "Concurrent edit",
    );
    await select(page, 11, 16);
    await page.keyboard.press("Backspace");
    await expect(page.locator(".inline-comment-mark")).toHaveCount(0);
    await expect(
      page.getByText("Textstelle nicht mehr verfügbar", { exact: true }),
    ).toBeVisible();
    await expect(page.locator(".inline-comment-panel blockquote")).toHaveText(
      "Bravo",
    );
    expect(f.errors).toEqual([]);
  } finally {
    await f.context.close();
    f.db.close();
  }
});
test("row threads survive generation changes and lost acknowledgements do not duplicate comments", async ({
  page,
  browser,
}) => {
  const f = await fixture(page, browser);
  try {
    await f.open(page, true);
    let dropped = false;
    await page.route("**/api/command", async (route) => {
      if (route.request().postDataJSON().action !== "thread.create" || dropped)
        return route.continue();
      dropped = true;
      await route.fetch();
      await route.abort();
    });
    await select(page);
    await newComment(page);
    await page
      .getByLabel("Kommentar zur Textstelle", { exact: true })
      .fill("Row review");
    await page
      .getByRole("button", { name: "Kommentar senden", exact: true })
      .click();
    await expect(
      page.locator(".inline-comment-panel").getByRole("alert"),
    ).toBeVisible();
    await expect(
      page.getByLabel("Kommentar zur Textstelle", { exact: true }),
    ).toHaveText("Row review");
    await page
      .getByRole("button", { name: "Kommentar senden", exact: true })
      .click();
    await expect(page.locator(".inline-comment-message")).toContainText(
      "Row review",
    );
    expect((await f.threads(true)).length).toBe(1);
    await page.unrouteAll({ behavior: "wait" });
    await f.open(f.other, true);
    await openThread(f.other);
    await f.other.getByLabel("Antwort", { exact: true }).fill("Unsaved reply");
    f.db
      .prepare("UPDATE row_documents SET generation=? WHERE row_id=?")
      .run(randomUUID(), f.row.id);
    // The new document generation has no matching anchor; the discussion stays visible.
    await f.open(page, true);
    await openThread(page);
    await expect(
      page.getByText("Textstelle nicht mehr verfügbar", { exact: true }),
    ).toBeVisible();
    await expect(page.locator(".inline-comment-message")).toContainText(
      "Row review",
    );
    await f.open(f.other, true);
    await openThread(f.other);
    await expect(f.other.getByLabel("Antwort", { exact: true })).toHaveText(
      "Unsaved reply",
    );
    await f.open(page);
    await expect.poll(() => f.threads()).toEqual([]);
    // Block comments use node decorations and node selection, including images.
    await page.locator(".tiptap").evaluate((el) => {
      const e = (el as HTMLElement & { editor: any }).editor;
      e.commands.insertContentAt(e.state.doc.content.size, {
        type: "image",
        // A width: the SVG has none of its own and would collapse to 0 × 0.
        attrs: { src: "/icon.svg", alt: "Commented image", width: 96 },
      });
    });
    // Selected once its view has settled: the editor re-reads the DOM
    // selection while a new image renders, which would replace a node
    // selection made in the same moment.
    await expect(page.locator('.tiptap img[alt="Commented image"]')).toHaveCount(1);
    await expect
      .poll(() =>
        page.locator(".tiptap").evaluate((el) => {
          const e = (el as HTMLElement & { editor: any }).editor;
          if (e.state.selection.node?.type.name !== "image")
            e.state.doc.descendants((node: any, pos: number) => {
              if (node.type.name === "image") e.commands.setNodeSelection(pos);
            });
          e.commands.focus();
          return new Promise((done) =>
            setTimeout(() => done(e.state.selection.node?.type.name ?? null), 300),
          );
        }),
      )
      .toBe("image");
    await expect(page.locator(".tiptap")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+Alt+m");
    await page
      .getByLabel("Kommentar zur Textstelle", { exact: true })
      .fill("Image review");
    await page
      .getByRole("button", { name: "Kommentar senden", exact: true })
      .click();
    await expect(page.locator(".inline-comment-message")).toContainText(
      "Image review",
    );
    await expect(page.locator(".tiptap img.inline-comment-mark")).toHaveCount(
      1,
    );
    await expect(page.locator(".inline-comment-panel blockquote")).toHaveText(
      "Medienblock",
    );
    await page
      .getByRole("button", { name: "Zur Textstelle", exact: true })
      .click();
    await expect
      .poll(() =>
        page
          .locator(".tiptap")
          .evaluate(
            (el) =>
              (
                el as HTMLElement & { editor: any }
              ).editor.state.selection.toJSON().type,
          ),
      )
      .toBe("node");
    const anonymous = await browser.newContext();
    try {
      expect(
        (
          await anonymous.request.get(
            `${origin}/api/threads?page=${f.database.id}&row=${f.row.id}`,
          )
        ).status(),
      ).toBe(401);
    } finally {
      await anonymous.close();
    }
    expect(f.errors).toEqual([]);
  } finally {
    await f.context.close();
    f.db.close();
  }
});

test("comment notification links open exact row threads, survive reload and support browser history", async ({
  page,
  browser,
}) => {
  const f = await fixture(page, browser);
  try {
    await f.open(page, true);
    await create(page, "Linked row discussion");
    const [thread] = await f.threads(true);
    await page
      .getByRole("button", { name: "Als erledigt markieren", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Wieder öffnen", exact: true }),
    ).toBeVisible();
    await f.other.goto(`${origin}/#inbox`);
    await f.other
      .locator(".notification-row")
      .filter({ hasText: "Review records" })
      .click();
    const target = `#page=${f.database.id}&row=${f.row.id}&thread=${thread.id}`;
    await expect(f.other).toHaveURL(`${origin}/${target}`);
    await expect(
      f.other.getByRole("dialog", { name: /^Eintrag „/ }),
    ).toBeVisible();
    await expect(f.other.locator(".inline-comment-message")).toContainText(
      "Linked row discussion",
    );
    // Resolved threads must open despite the default open-thread filter.
    await expect(
      f.other.locator(".inline-comment-panel blockquote"),
    ).toHaveText("Bravo");
    await f.other.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            (window as any).__copiedLink = text;
          },
        },
      });
    });
    await f.other
      .getByRole("button", { name: "Kommentarlink kopieren", exact: true })
      .click();
    expect(await f.other.evaluate(() => (window as any).__copiedLink)).toBe(
      `${origin}/${target}`,
    );
    await f.other.reload();
    await expect(f.other.locator(".inline-comment-message")).toContainText(
      "Linked row discussion", { timeout: LOAD },
    );
    await f.other.goBack();
    await expect(
      f.other.getByRole("heading", { name: "Posteingang", exact: true }),
    ).toBeVisible();
    await f.other.goForward();
    await expect(f.other.locator(".inline-comment-message")).toContainText(
      "Linked row discussion",
    );
    await f.other
      .getByRole("dialog", { name: /^Eintrag „/ })
      .getByRole("button", { name: "Schließen", exact: true })
      .click();
    // On a phone the record goes back to where it was opened from.
    const phone = (f.other.viewportSize()?.width ?? 1440) < 768;
    await expect(f.other).toHaveURL(phone ? `${origin}/#inbox` : `${origin}/#page=${f.database.id}`);
    if (phone) await f.other.goForward();
    else await f.other.goBack();
    await expect(f.other.locator(".inline-comment-message")).toContainText(
      "Linked row discussion",
    );
    await f.other.evaluate((hash) => {
      location.hash = hash;
    }, `page=${f.database.id}&row=${f.row.id}&thread=${randomUUID()}`);
    await expect(f.other.locator(".inline-comment-panel")).toContainText(
      "Dieser Kommentar ist nicht mehr verfügbar",
    );
    await f.other.evaluate((hash) => {
      location.hash = hash;
    }, target);
    await expect(f.other.locator(".inline-comment-message")).toContainText(
      "Linked row discussion",
    );
    expect(f.errors).toEqual([]);
  } finally {
    await f.context.close();
    f.db.close();
  }
});

test("document thread links switch workspaces and enforce current permissions without stale navigation", async ({
  page,
  browser,
}) => {
  const f = await fixture(page, browser);
  try {
    await f.open(page);
    await create(page, "Cross workspace discussion");
    const [thread] = await f.threads();
    const otherWorkspace = await f.command(
      { action: "workspace.create", name: "Different initial workspace" },
      f.other,
    );
    f.db
      .prepare("UPDATE workspaces SET created_at='2000-01-01' WHERE id=?")
      .run(otherWorkspace.id);
    const target = `#page=${f.doc.id}&thread=${thread.id}`;
    await f.other.goto(`${origin}/${target}`);
    await expect(f.other.locator(".inline-comment-message")).toContainText(
      "Cross workspace discussion", { timeout: LOAD },
    );
    // Polling the newly selected workspace must not bounce back to Home.
    await expect(f.other.locator(".workspace-switch")).toContainText(
      f.boot.workspace.name,
    );
    // A change in that workspace makes the tab refresh it (the live
    // signal, #383; without it the timed refresh every 10 s).
    const refreshed = f.other.waitForResponse(
      (response) =>
        response
          .url()
          .includes(`/api/bootstrap?workspace=${f.boot.workspace.id}`),
      { timeout: 15000 },
    );
    await f.command({ action: "page.create", workspaceId: f.boot.workspace.id, spaceId: f.area.id, title: "Refresh" });
    await refreshed;
    await expect(f.other).toHaveURL(`${origin}/${target}`);
    await f.other.reload();
    await expect(f.other.locator(".inline-comment-message")).toContainText(
      "Cross workspace discussion", { timeout: LOAD },
    );
    // A pending page request cannot reopen content after navigation to Home.
    let entered!: () => void;
    const started = new Promise<void>((r) => (entered = r));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    // The page's request carries `?rows=window` (components/page-rows.ts).
    await f.other.route(
      (url: URL) => url.pathname === `/api/pages/${f.database.id}`,
      async (route) => {
        entered();
        await gate;
        await route.continue();
      },
      { times: 1 },
    );
    await f.other.evaluate((hash) => {
      location.hash = hash;
    }, `page=${f.database.id}&row=${f.row.id}`);
    await expect(f.other).toHaveURL(
      `${origin}/#page=${f.database.id}&row=${f.row.id}`,
    );
    await started;
    await f.other.evaluate(() => {
      location.hash = "home";
    });
    release();
    await expect(f.other).toHaveURL(`${origin}/#home`);
    await expect(
      f.other.getByRole("dialog", { name: /^Eintrag „/ }),
    ).toHaveCount(0);
    f.db
      .prepare("DELETE FROM members WHERE user_id=? AND workspace_id=?")
      .run(f.uid, f.boot.workspace.id);
    await f.other.goto(`${origin}/${target}`);
    await expect(f.other.locator(".inline-comment-message")).toHaveCount(0);
    // The page area says the page is not there or not shared (PageMissing)
    // – and still does after the next refresh, which answers with another
    // workspace now, instead of moving to its start page. A change in the
    // workspace left behind makes the tab refresh (its live signal, or the
    // timed refresh once that stream is closed).
    const missing = f.other.locator(".page-missing");
    await expect(missing).toBeVisible();
    const refreshedAway = f.other.waitForResponse((response) => response.url().includes("/api/bootstrap?"), { timeout: 15000 });
    await f.command({ action: "page.create", workspaceId: f.boot.workspace.id, spaceId: f.area.id, title: "Refresh again" });
    await refreshedAway;
    await expect(f.other.locator(".workspace-switch")).toContainText("Different initial workspace");
    await expect(f.other).toHaveURL(`${origin}/${target}`);
    await expect(missing).toBeVisible();
    await expect(f.other.locator(".inline-comment-message")).toHaveCount(0);
    expect(
      (
        await f.other.request.get(
          `/api/threads?page=${f.doc.id}&thread=${thread.id}`,
        )
      ).status(),
    ).toBe(403);
    expect(f.errors).toEqual([]);
  } finally {
    await f.context.close();
    f.db.close();
  }
});

test("unauthenticated comment links retain their destination after signing in", async ({
  page,
  browser,
}) => {
  // The visitor gets the sign-in page, not the first-account setup.
  await ensureAccount();
  const f = await fixture(page, browser);
  const context = await browser.newContext({
    viewport: page.viewportSize(),
    isMobile: test.info().project.name === "mobile",
    hasTouch: test.info().project.name === "mobile",
  });
  try {
    await f.open(page, true);
    await create(page, "Return after sign-in");
    const [thread] = await f.threads(true);
    const target = `${origin}/#page=${f.database.id}&row=${f.row.id}&thread=${thread.id}`;
    const visitor = await context.newPage();
    await visitor.goto(target);
    await expect(visitor.locator(".login")).toBeVisible();
    await visitor
      .getByRole("button", { name: "Lokalen Arbeitsbereich öffnen" })
      .click();
    await expect(visitor).toHaveURL(target);
    await expect(visitor.locator(".inline-comment-message")).toContainText(
      "Return after sign-in", { timeout: LOAD },
    );
    await expect(
      visitor.getByRole("dialog", { name: /^Eintrag „/ }),
    ).toBeVisible();
  } finally {
    await context.close();
    await f.context.close();
    f.db.close();
  }
});

test("formatted comments support keyboard mentions, links, lists and rich edits without changing document content", async ({
  page,
  browser,
}, info) => {
  const f = await fixture(page, browser);
  const readerName = `Mention ${f.uid.slice(0, 8)}`;
  f.db.prepare("UPDATE users SET name=? WHERE id=?").run(readerName, f.uid);
  try {
    await f.open(page);
    await select(page);
    await newComment(page);
    const input = page.getByRole("textbox", {
      name: "Kommentar zur Textstelle",
      exact: true,
    });
    const composer = page.locator(".comment-composer");
    await input.fill("Important");
    await selectAll(input);
    await composer
      .getByRole("button", { name: "Kommentar: Fett", exact: true })
      .click();
    await expect(input.locator("strong")).toHaveText("Important");
    // The bar is one Tab stop, its buttons follow with the arrow keys.
    const bar = composer.getByRole("toolbar");
    await bar.getByRole("button", { name: "Kommentar: Fett", exact: true }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(bar.getByRole("button", { name: "Kommentar: Kursiv", exact: true })).toBeFocused();
    await expect(bar.locator("button[tabindex='0']")).toHaveCount(1);
    await input.focus();
    await input.press("ControlOrMeta+z");
    await expect(input.locator("strong")).toHaveCount(0);
    await input.press("ControlOrMeta+Shift+z");
    await expect(input.locator("strong")).toHaveText("Important");
    await input.press("ArrowRight");
    await input.press("End");
    await expect
      .poll(() => input.evaluate((element) =>
        (element as HTMLElement & { editor: any }).editor.state.selection.empty,
      ))
      .toBe(true);
    await input.press("ControlOrMeta+b");
    await input.pressSequentially(` @${readerName}`);
    await expect(
      composer.getByRole("option", {
        name: `${readerName} ${f.uid}@test.invalid`,
        exact: true,
      }),
    ).toBeVisible();
    await input.press("Enter");
    await expect(input.locator("[data-comment-mention]")).toHaveText(
      `@${readerName}`,
    );
    await input.pressSequentially("please check");
    await composer
      .getByRole("button", { name: "Kommentar: Link", exact: true })
      .click();
    await composer
      .getByLabel("Kommentar-Linkadresse", { exact: true })
      .fill("https://example.test/review");
    await composer
      .getByRole("button", { name: "Link übernehmen", exact: true })
      .click();
    await input.press("End");
    await input.press("Enter");
    await composer
      .getByRole("button", { name: "Kommentar: Aufzählung", exact: true })
      .click();
    await input.pressSequentially("Follow-up task");
    await page
      .getByRole("button", { name: "Kommentar senden", exact: true })
      .click();
    const message = page.locator(".inline-comment-message");
    await expect(
      message.locator("strong").filter({ hasText: "Important" }),
    ).toBeVisible();
    await expect(message.locator(".comment-rich-body a")).toHaveAttribute(
      "href",
      "https://example.test/review",
    );
    await expect(message.locator(".comment-rich-body li")).toContainText(
      "Follow-up task",
    );
    const [thread] = await f.threads(),
      [stored] = await f.threads(false, page, thread.id);
    expect(stored.messages[0].content.type).toBe("doc");
    expect(stored.messages[0].body).toContain(`@${readerName}`);
    const notification = f.db
      .prepare("SELECT body FROM notifications WHERE user_id=? AND thread_id=?")
      .get(f.uid, thread.id) as { body: string };
    expect(notification.body).toContain("erwähnt");
    await page.reload();
    await openThread(page);
    await expect(page.locator(".comment-rich-body li")).toContainText(
      "Follow-up task",
    );
    await page
      .getByRole("button", { name: "Kommentar bearbeiten", exact: true })
      .click();
    const editing = page.getByRole("textbox", {
      name: "Kommentartext bearbeiten",
      exact: true,
    });
    await expect(editing.locator("[data-comment-mention]")).toHaveText(
      `@${readerName}`,
    );
    await editing.press("ControlOrMeta+End");
    await editing.pressSequentially(" updated");
    await page
      .getByRole("button", { name: "Änderung speichern", exact: true })
      .click();
    await expect(page.locator(".comment-rich-body")).toContainText("updated");
    const response = await (
      await page.request.get(`/api/pages/${f.doc.id}`)
    ).json();
    expect(response.html).not.toContain("Important");
    expect(response.html).not.toContain("data-comment-mention");
    await page
      .locator(".inline-comment-panel")
      .evaluate((element) => element.scrollIntoView({ block: "start" }));
    // The formatting toolbar does not cover the panel's start. On desktop
    // it sticks at the top of the pane; on phones it is docked at the
    // bottom of the screen (position: fixed, app/globals.css "The formatting
    // tools dock at the bottom") and the text scrolls behind it by design,
    // so there it has to stay below the panel's heading.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const toolbar = document.querySelector(".editor-toolbar")!,
            panel = document.querySelector(".inline-comment-panel")!;
          const bar = toolbar.getBoundingClientRect();
          // Not there at all while nobody writes in the text.
          if (getComputedStyle(toolbar).display === "none") return true;
          if (getComputedStyle(toolbar).position === "fixed")
            return bar.top >= panel.querySelector("header")!.getBoundingClientRect().bottom;
          return bar.bottom <= panel.getBoundingClientRect().top + 1;
        }),
      )
      .toBe(true);
    await page.screenshot({
      path: `test-results/rich-comments-verification/rich-${info.project.name}.png`,
      fullPage: true,
    });
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "dark";
    });
    await page.screenshot({
      path: `test-results/rich-comments-verification/rich-dark-${info.project.name}.png`,
      fullPage: true,
    });
    expect(f.errors).toEqual([]);
  } finally {
    await f.context.close();
    f.db.close();
  }
});

test("rich reply drafts survive reload and revoked mention access keeps the unsent draft", async ({
  page,
  browser,
}) => {
  const f = await fixture(page, browser);
  const readerName = `Mention ${f.uid.slice(0, 8)}`;
  f.db.prepare("UPDATE users SET name=? WHERE id=?").run(readerName, f.uid);
  try {
    await f.open(page, true);
    await create(page, "Reply here");
    const reply = page.getByRole("textbox", { name: "Antwort", exact: true });
    await reply.fill("Pending");
    await selectAll(reply);
    await reply.press("ControlOrMeta+i");
    await reply.press("ArrowRight");
    const composer = page.locator(".inline-comment-panel .comment-composer");
    await composer
      .getByRole("button", { name: "Person oder Seite erwähnen", exact: true })
      .click();
    await composer
      .getByLabel("Person oder Seite suchen", { exact: true })
      .fill(`${f.uid}@test.invalid`);
    await expect(
      composer.getByRole("option", {
        name: `${readerName} ${f.uid}@test.invalid`,
        exact: true,
      }),
    ).toBeVisible();
    await composer
      .getByLabel("Person oder Seite suchen", { exact: true })
      .dispatchEvent("keydown", {
        key: "Enter",
        code: "Enter",
        isComposing: true,
      });
    await expect(
      composer.getByRole("option", {
        name: `${readerName} ${f.uid}@test.invalid`,
        exact: true,
      }),
    ).toBeVisible();
    await composer
      .getByRole("option", {
        name: `${readerName} ${f.uid}@test.invalid`,
        exact: true,
      })
      .click();
    await page.reload();
    await openThread(page);
    await expect(reply.locator("em")).toContainText("Pending");
    await expect(reply.locator("[data-comment-mention]")).toHaveText(
      `@${readerName}`,
    );
    f.db
      .prepare("DELETE FROM members WHERE workspace_id=? AND user_id=?")
      .run(f.boot.workspace.id, f.uid);
    await page
      .getByRole("button", { name: "Antwort senden", exact: true })
      .click();
    await expect(
      page.locator(".inline-comment-panel").getByRole("alert"),
    ).toContainText("keinen Zugriff");
    await expect(reply.locator("[data-comment-mention]")).toHaveText(
      `@${readerName}`,
    );
    const [thread] = await f.threads(true),
      [detail] = await f.threads(true, page, thread.id);
    expect(detail.messages.length).toBe(1);
    await reply.fill("Safe revised reply");
    await reply.press("ControlOrMeta+Enter");
    await expect(page.locator(".inline-comment-message")).toHaveCount(2);
    await expect(page.locator(".inline-comment-message").last()).toContainText(
      "Safe revised reply",
    );
    expect(f.errors).toEqual([]);
  } finally {
    await f.context.close();
    f.db.close();
  }
});

test("comment editors reject oversized input and unsafe links while retaining usable drafts", async ({
  page,
  browser,
}) => {
  const f = await fixture(page, browser);
  try {
    await f.open(page);
    await select(page);
    await newComment(page);
    const input = page.getByRole("textbox", {
        name: "Kommentar zur Textstelle",
        exact: true,
      }),
      composer = page.locator(".comment-composer");
    const original = "<img src=x onerror=alert(1)> literal";
    await input.fill(original);
    await expect(input.locator("img")).toHaveCount(0);
    await input.fill("X".repeat(5001));
    await expect(composer.getByRole("alert")).toContainText("5.000");
    await expect(input).toHaveText(original);
    await input.fill("Safe comment");
    await selectAll(input);
    await composer
      .getByRole("button", { name: "Kommentar: Link", exact: true })
      .click();
    await composer
      .getByLabel("Kommentar-Linkadresse", { exact: true })
      .fill("javascript:alert(1)");
    await composer
      .getByRole("button", { name: "Link übernehmen", exact: true })
      .click();
    await expect(composer.getByRole("alert")).toContainText("gültigen HTTP-");
    await expect(input.locator("a")).toHaveCount(0);
    // Escape closes the address only, back in the text; Enter applies it.
    const address = composer.getByLabel("Kommentar-Linkadresse", { exact: true });
    await address.press("Escape");
    await expect(address).toHaveCount(0);
    await expect(input).toBeFocused();
    await expect(input).toHaveText("Safe comment");
    await selectAll(input);
    await composer.getByRole("button", { name: "Kommentar: Link", exact: true }).click();
    await address.fill("https://example.test/safe");
    await address.press("Enter");
    await expect(address).toHaveCount(0);
    await expect(input.locator("a")).toHaveAttribute(
      "href",
      "https://example.test/safe",
    );
    await input.press("ControlOrMeta+Enter");
    await expect(page.locator(".comment-rich-body a")).toHaveText(
      "Safe comment",
    );
    expect(f.errors).toEqual([]);
  } finally {
    await f.context.close();
    f.db.close();
  }
});
test("one text comment button and panel; comments stay with blocks moved up and down (#314)", async ({
  page,
  browser,
}, info) => {
  const f = await fixture(page, browser);
  try {
    await f.open(page);
    const toggle = page.getByRole("button", { name: /^Textkommentare \(/ });
    await expect(page.getByRole("button", { name: "Text kommentieren" })).toHaveCount(0);
    // No text comments yet: no button (#1284).
    await expect(page.locator(".tiptap")).toContainText("Alpha Bravo");
    await expect(toggle).toHaveCount(0);
    // A selection and ⌘⌥M: the new comment opens in the panel.
    await select(page);
    await newComment(page);
    await expect(page.locator(".inline-comment-hint")).toHaveCount(0);
    await expect(page.locator(".inline-comment-new blockquote")).toHaveText("Bravo");
    await page.getByLabel("Kommentar zur Textstelle", { exact: true }).fill("Moves along");
    await page.getByRole("button", { name: "Kommentar senden", exact: true }).click();
    await expect(page.locator(".inline-comment-message")).toContainText("Moves along");
    await expect(page.locator(".inline-comment-mark")).toHaveText("Bravo");
    // The first open thread brings the button.
    await expect(toggle).toHaveText(/Textkommentare \(1\)/);
    // Nothing selected: "New" in the panel asks for a selection first.
    await select(page, 3, 3);
    await newComment(page);
    await expect(page.locator(".inline-comment-hint")).toContainText("Markiere zuerst");
    await expect(page.getByLabel("Kommentar zur Textstelle", { exact: true })).toHaveCount(0);
    // The button closes the whole panel.
    await toggle.click();
    await expect(page.locator(".inline-comment-panel")).toHaveCount(0);
    // Move the paragraph below the list and back (⌘⇧↓ / ⌘⇧↑).
    for (const key of ["ArrowDown", "ArrowUp", "ArrowDown"]) {
      // The caret in the commented paragraph, wherever it is now.
      const at = await page.locator(".tiptap").evaluate((el) => {
        const { state } = (el as HTMLElement & { editor: any }).editor;
        let pos = -1;
        state.doc.descendants((node: any, p: number) => {
          if (pos < 0 && node.type.name === "paragraph" && node.textContent.startsWith("Alpha")) pos = p + 3;
        });
        return pos;
      });
      await select(page, at, at);
      const before = await page.locator(".tiptap > *").first().evaluate((el) => el.tagName);
      await page.keyboard.press(`ControlOrMeta+Shift+${key}`);
      await expect
        .poll(() => page.locator(".tiptap > *").first().evaluate((el) => el.tagName))
        .not.toBe(before);
      await expect(page.locator(".inline-comment-mark")).toHaveText("Bravo");
    }
    await expect(page.locator(".tiptap > *").first()).toHaveJSProperty("tagName", "UL");
    // The server keeps the moved anchor: after a reload and for others.
    await expect
      .poll(async () => {
        await f.open(page);
        return await page.locator(".inline-comment-mark").textContent();
      }, { timeout: 15000 })
      .toBe("Bravo");
    await page.screenshot({
      path: `test-results/inline-comments-verification/moved-${info.project.name}.png`,
      fullPage: true,
    });
    await openThread(page);
    await expect(page.getByText("Textstelle nicht mehr verfügbar", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Textkommentare schließen", exact: true }).click();
    const panel = page.locator(".inline-comment-panel");
    await expect(panel).toHaveCount(0);
    // A filter without a match says so and leads back to all of them.
    await toggle.click();
    await expect(panel.locator(".inline-thread-link")).toHaveCount(1);
    await panel.getByRole("combobox", { name: "Anzeigen" }).selectOption("resolved");
    await expect(panel).toContainText("Keine erledigten Kommentare.");
    await panel.getByRole("button", { name: "Alle anzeigen" }).click();
    await expect(panel.locator(".inline-thread-link")).toHaveCount(1);
    expect(f.errors).toEqual([]);
  } finally {
    await f.context.close();
    f.db.close();
  }
});
