import type { Editor } from "@tiptap/core";
import { test, expect, type Page, type Browser } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { join } from "node:path";
import { openRecordById } from "./record-open";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function fixture(page: Page, browser: Browser) {
  if (
    !/^\/tmp\/flowplan-(?:cursors|inline)-e2e\.[A-Za-z0-9]+$/.test(
      process.env.FLOWPLAN_DATA_DIR || "",
    )
  )
    throw new Error("Cursor tests require their isolated data directory.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", {
      data,
      headers: { origin },
    });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const area = await command({
    action: "space.create",
    workspaceId: boot.workspace.id,
    name: `Cursors ${randomUUID()}`,
    private: false,
  });
  const doc = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: area.id,
    title: "Cursor document",
  });
  const source = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: area.id,
    title: "Cursor records",
    kind: "database",
  });
  const data = await (await page.request.get(`/api/pages/${source.id}`)).json();
  const row = await command({
    action: "row.create",
    pageId: source.id,
    cells: { [data.database.fields[0].id]: "Cursor record" },
  });
  const secondRow = await command({
    action: "row.create",
    pageId: source.id,
    cells: { [data.database.fields[0].id]: "Other record" },
  });
  await page.request.get(`/api/pages/${source.id}/rows/${row.id}`);
  await page.request.get(`/api/pages/${source.id}/rows/${secondRow.id}`);
  // Imported here, not at the top: see playwright.config.ts.
  const { htmlState } = await import("../../modules/document-model/document-server");
  const db = new DatabaseSync(
    join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"),
  );
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const html =
      "<p>Alpha Bravo Charlie Delta</p><ul><li><p>Nested example</p></li></ul>",
    state = htmlState(html);
  db.prepare("UPDATE documents SET html=?,state=? WHERE page_id=?").run(
    html,
    state,
    doc.id,
  );
  db.prepare("UPDATE row_documents SET html=?,state=? WHERE row_id=?").run(
    html,
    state,
    row.id,
  );
  db.prepare("UPDATE row_documents SET html=?,state=? WHERE row_id=?").run(
    html,
    state,
    secondRow.id,
  );
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(
    uid,
    uid,
    "Cursor Kollegin",
    `${uid}@test.invalid`,
    Date.now(),
  );
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(
    boot.workspace.id,
    uid,
    "editor",
  );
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
  const other = await context.newPage();
  const errors: string[] = [];
  for (const p of [page, other])
    p.on("pageerror", (e) => errors.push(e.message));
  async function open(p: Page, pid = doc.id, rid?: string) {
    await p.goto("about:blank");
    await p.goto(`${origin}/#page=${pid}`);
    if (test.info().project.name === "mobile") {
      const shade = p.locator(".nav-shade");
      if (await shade.isVisible())
        await shade.click({ position: { x: 300, y: 600 } });
    }
    if (rid) await openRecordById(p, rid);
    await expect(p.locator(".tiptap")).toBeVisible({ timeout: 30_000 }); // The editor loads with the page.
    await expect
      .poll(() =>
        p
          .locator(".tiptap")
          .evaluate((el) => {
            const { editor }: Element & { editor?: Editor } = el;
            if (!editor) throw new Error("Missing ProseMirror editor");
            return editor.getText();
          }),
      )
      .toContain("Alpha Bravo");
  }
  return {
    boot,
    area,
    doc,
    source,
    row,
    secondRow,
    db,
    uid,
    token,
    context,
    other,
    errors,
    command,
    open,
  };
}
async function select(page: Page, from: number, to = from) {
  await page.locator(".tiptap").evaluate(
    (el, range) => {
      const { editor }: Element & { editor?: Editor } = el;
      if (!editor) throw new Error("Missing ProseMirror editor");
      editor.commands.focus();
      editor.commands.setTextSelection(range);
    },
    { from, to },
  );
  // TipTap focuses in the next animation frame; typing before that is lost.
  await expect(page.locator(".tiptap")).toBeFocused();
}
async function selected(page: Page) {
  return page.locator(".collaborator-selection").allTextContents();
}
test("two users see relative cursors and selections through concurrent edits without exporting decorations", async ({
  page,
  browser,
}, info) => {
  const f = await fixture(page, browser);
  try {
    await f.open(page);
    await f.open(f.other);
    await select(f.other, 7, 12);
    await expect.poll(() => selected(page)).toEqual(["Bravo"]);
    await expect(page.locator(".collaborator-cursor")).toHaveAttribute(
      "aria-label",
      "Cursor Kollegin: Cursor",
    );
    await select(page, 1);
    await page.keyboard.insertText("New ");
    await expect.poll(() => selected(page)).toEqual(["Bravo"]);
    await expect
      .poll(() =>
        f.other
          .locator(".tiptap")
          .evaluate((el) => {
            const { editor }: Element & { editor?: Editor } = el;
            if (!editor) throw new Error("Missing ProseMirror editor");
            return editor.getText();
          }),
      )
      .toContain("New Alpha");
    await expect.poll(() => selected(page)).toEqual(["Bravo"]);
    // A selection in a nested list also resolves through the shared mapping.
    await f.other.locator(".tiptap").evaluate((el) => {
      const { editor: e }: Element & { editor?: Editor } = el;
      if (!e) throw new Error("Missing ProseMirror editor");
      e.state.doc.descendants((n, pos) => {
        if (!n.isText) return;
        if (n.text === undefined) throw new Error("Missing text in text node");
        if (n.text.startsWith("Nested"))
          e.commands.setTextSelection({ from: pos, to: pos + 6 });
      });
    });
    await expect.poll(() => selected(page)).toEqual(["Nested"]);
    await page.screenshot({
      path: `test-results/cursors-verification/cursors-${info.project.name}.png`,
      fullPage: true,
    });
    const html = await page
      .locator(".tiptap")
      .evaluate((el) => {
        const { editor }: Element & { editor?: Editor } = el;
        if (!editor) throw new Error("Missing ProseMirror editor");
        return editor.getHTML();
      });
    expect(html).not.toContain("collaborator");
    expect(html).not.toContain("Cursor Kollegin");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    // Blur withdraws the cursor without closing the document.
    await f.other
      .locator(".tiptap")
      .evaluate((el) => el.blur());
    await expect(page.locator(".collaborator-cursor")).toHaveCount(0);
    await select(f.other, 7);
    await expect(page.locator(".collaborator-cursor")).toHaveCount(1);
    await f.context.setOffline(true);
    await expect(f.other.locator(".collaborator-cursor")).toHaveCount(0);
    await expect(page.locator(".collaborator-cursor")).toHaveCount(0, {
      timeout: 20000,
    });
    await f.context.setOffline(false);
    await select(f.other, 7);
    await expect(page.locator(".collaborator-cursor")).toHaveCount(1);
    f.db
      .prepare("DELETE FROM sessions WHERE token=?")
      .run(createHash("sha256").update(f.token).digest("hex"));
    // Gone with this editor's next request (the heartbeat with others,
    // HEARTBEAT_WITH_PEERS_MS = 5 s): the cursor that came with the other's
    // save (#418) may have been answered just before the session ended.
    await expect(page.locator(".collaborator-cursor")).toHaveCount(0, { timeout: 8000 });
    expect(f.errors).toEqual([]);
  } finally {
    await f.context.close();
    f.db.close();
  }
});
test("row documents isolate cursors per row and generation and remove revoked readers", async ({
  page,
  browser,
}) => {
  const f = await fixture(page, browser);
  try {
    await f.open(page, f.source.id, f.row.id);
    await f.open(f.other, f.source.id, f.row.id);
    await select(f.other, 7, 12);
    await expect.poll(() => selected(page)).toEqual(["Bravo"]);
    const current = await (
      await page.request.get(`/api/pages/${f.source.id}/rows/${f.row.id}`)
    ).json();
    f.db
      .prepare("UPDATE row_documents SET generation=? WHERE row_id=?")
      .run(randomUUID(), f.row.id);
    // Gone with this editor's next request (heartbeat with others: 5 s).
    await expect(page.locator(".collaborator-cursor")).toHaveCount(0, { timeout: 8000 });
    const stale = await page.request.post("/api/presence", {
      headers: { origin },
      data: {
        pageId: f.source.id,
        rowId: f.row.id,
        generation: current.generation,
        clientId: randomUUID(),
        sequence: 1,
        cursor: null,
      },
    });
    expect(stale.status()).toBe(409);
    await f.open(page, f.source.id, f.row.id);
    await f.open(f.other, f.source.id, f.row.id);
    await select(f.other, 7);
    await expect(page.locator(".collaborator-cursor")).toHaveCount(1);
    await f.open(f.other);
    await select(f.other, 7);
    await expect(page.locator(".collaborator-cursor")).toHaveCount(0);
    await f.open(f.other, f.source.id, f.secondRow.id);
    await select(f.other, 7);
    await expect(page.locator(".collaborator-cursor")).toHaveCount(0);
    await f.open(f.other, f.source.id, f.row.id);
    await select(f.other, 7);
    await expect(page.locator(".collaborator-cursor")).toHaveCount(1);
    f.db
      .prepare("DELETE FROM members WHERE workspace_id=? AND user_id=?")
      .run(f.boot.workspace.id, f.uid);
    // Allow one 5 s heartbeat and its response, but not the 15 s lease expiry.
    await expect(page.locator(".collaborator-cursor")).toHaveCount(0, { timeout: 8000 });
    expect(f.errors).toEqual([]);
  } finally {
    await f.context.close();
    f.db.close();
  }
});
test("slow presence requests stay serial, tab departures clear markers, and endpoint enforces input boundaries", async ({
  page,
  browser,
}) => {
  const f = await fixture(page, browser);
  let release = () => {};
  try {
    await f.open(page);
    await f.other.clock.install();
    await f.open(f.other);
    let active = 0,
      max = 0,
      calls = 0;
    await f.other.route("**/api/presence", async (route) => {
      if (!route.request().postDataJSON().cursor) return route.continue();
      active++;
      max = Math.max(max, active);
      calls++;
      if (calls === 1)
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      await route.continue();
      active--;
    });
    const presenceSends = await f.other.locator(".tiptap").evaluateHandle((editor) => {
      const tab = editor.ownerDocument.defaultView;
      if (!tab) throw new Error("Missing editor window");
      const original = tab.fetch;
      const bodies: string[] = [];
      tab.fetch = new Proxy(original, {
        apply(target, receiver, args: Parameters<typeof fetch>) {
          const [input, init] = args;
          const url = input instanceof Request ? input.url : input;
          if (URL.parse(url, tab.location.href)?.pathname === "/api/presence")
            bodies.push(String(init?.body));
          return target.apply(receiver, args);
        },
      });
      return () => {
        tab.fetch = original;
        const first = bodies.findIndex((body) => JSON.parse(body).cursor);
        return first < 0 ? 0 : bodies.length - first;
      };
    });
    await select(f.other, 2);
    await expect.poll(() => calls).toBe(1);
    for (let i = 3; i < 10; i++) await select(f.other, i);
    // Advance beyond the polling interval while the first request is deliberately held.
    await f.other.clock.runFor(1300);
    expect(await presenceSends.evaluate((finish) => finish())).toBe(1);
    expect(calls).toBe(1);
    expect(max).toBe(1);
    release();
    await expect(page.locator(".collaborator-cursor")).toHaveCount(1);
    await f.other.unrouteAll({ behavior: "wait" });
    const twin = await f.context.newPage();
    await f.open(twin);
    await select(twin, 13);
    await expect(page.locator(".collaborator-cursor")).toHaveCount(2);
    await twin.goto("about:blank");
    // The departure (a keepalive request on pagehide) reaches the other tab
    // with its next poll.
    await expect(page.locator(".collaborator-cursor")).toHaveCount(1, { timeout: 15_000 });
    await twin.close();
    // Exercise visibility lifecycle deterministically in headless Chromium.
    await f.other.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(page.locator(".collaborator-cursor")).toHaveCount(0);
    await f.other.evaluate(() => {
      Reflect.deleteProperty(document, "hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await select(f.other, 25);
    await expect(page.locator(".collaborator-cursor")).toHaveCount(1);
    const longName = "Cursor Kollegin mit einem sehr langen Anzeigenamen";
    f.db.prepare("UPDATE users SET name=? WHERE id=?").run(longName, f.uid);
    const heartbeat = await page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        new URL(request.url()).pathname === "/api/presence" &&
        request.postDataJSON().pageId === f.doc.id,
    );
    const response = await heartbeat.response();
    if (!response) throw new Error("Observer presence request failed");
    expect(response.ok()).toBe(true);
    expect((await response.json()).peers).toContainEqual(
      expect.objectContaining({ userId: f.uid, name: longName }),
    );
    await expect(page.locator(".collaborator-name")).toHaveText(longName);
    await expect
      .poll(() =>
        page.locator(".collaborator-name").evaluate((el) => {
          const box = el.getBoundingClientRect();
          return box.left >= 0 && box.right <= innerWidth;
        }),
      )
      .toBe(true);
    const base = {
      pageId: f.doc.id,
      generation: "1",
      clientId: randomUUID(),
      sequence: 1,
      cursor: null,
    };
    const post = (data: typeof base & { name?: string; padding?: string }, header = origin) =>
      page.request.post("/api/presence", { headers: { origin: header }, data });
    expect((await post({ ...base, name: "Spoof" })).status()).toBe(400);
    expect((await post(base, "https://evil.invalid")).status()).toBe(403);
    expect((await post({ ...base, padding: "x".repeat(5000) })).status()).toBe(
      413,
    );
    const invalid = await page.request.post("/api/presence", {
      headers: { origin, "Content-Type": "application/json" },
      data: "{",
    });
    expect(invalid.status()).toBe(400);
    expect(f.errors).toEqual([]);
  } finally {
    release();
    await f.context.close();
    f.db.close();
  }
});
// #418: while typing with others, the cursor rides along the save
// (modules/editor-kit/cursor-ride.ts) instead of a request of its own next to it. The same
// typing once with the server ignoring the carried cursor (as an older
// server would: the editor then sends it alone, as before) gives the count
// to compare with.
test("typing with a collaborator sends the cursor with the save: about half the requests", async ({
  page,
  browser,
}, info) => {
  test.skip(info.project.name !== "desktop", "One run is enough for counting.");
  const f = await fixture(page, browser);
  try {
    await f.open(page);
    await f.open(f.other);
    await select(page, 1);
    await expect(f.other.locator(".collaborator-cursor")).toHaveCount(1);
    await select(f.other, 26);
    await expect(page.locator(".collaborator-cursor")).toHaveCount(1);
    const caret = async () =>
      await page.locator(".tiptap").evaluate((el) => {
        const { editor }: Element & { editor?: Editor } = el;
        const mark = el.querySelector(".collaborator-cursor");
        if (!mark) return -1;
        if (!editor) throw new Error("Missing ProseMirror editor");
        return editor.view.posAtDOM(mark, 0);
      });
    await expect.poll(caret).toBe(26);
    const typing = async (word: string) => {
      const seen = { presence: 0, saves: 0, carried: 0 };
      const count = (request: import("@playwright/test").Request) => {
        if (request.method() !== "POST") return;
        const path = new URL(request.url()).pathname;
        if (path === "/api/presence" && request.postDataJSON()?.cursor) seen.presence++;
        if (path === "/api/command" && (request.postDataJSON()?.action || "").endsWith("document.sync")) {
          seen.saves++;
          if (request.postDataJSON().presence) seen.carried++;
        }
      };
      let position = await caret();
      f.other.on("request", count);
      // One keystroke at a time, each one its own save.
      for (const char of word) {
        const saved = f.other.waitForResponse((response) => {
          const request = response.request();
          return request.method() === "POST" &&
            new URL(request.url()).pathname === "/api/command" &&
            request.postDataJSON()?.action === "document.sync" &&
            request.postDataJSON().pageId === f.doc.id;
        });
        await f.other.keyboard.type(char);
        expect((await saved).ok()).toBe(true);
        position++;
        await expect.poll(caret).toBe(position);
      }
      // The others see the cursor where it is, after the text typed.
      const head = await f.other.locator(".tiptap").evaluate((el) => {
        const { editor }: Element & { editor?: Editor } = el;
        if (!editor) throw new Error("Missing ProseMirror editor");
        return editor.state.selection.head;
      });
      await expect.poll(caret).toBe(head);
      f.other.off("request", count);
      return seen;
    };
    const now = await typing(" echo");
    // Before: the server ignores the cursor in the save.
    await f.other.route("**/api/command", async (route) => {
      const data = route.request().postDataJSON();
      if (!data?.presence) return route.continue();
      delete data.presence;
      await route.continue({ postData: JSON.stringify(data) });
    });
    const before = await typing(" fox");
    await f.other.unrouteAll({ behavior: "wait" });
    const total = (s: typeof now) => s.presence + s.saves;
    console.log(`#418 per keystroke – with: ${JSON.stringify(now)}, without: ${JSON.stringify(before)}`);
    // Every keystroke saves; with the cursor carried hardly any request of
    // its own is left (a heartbeat may fall into the window).
    expect(now.saves).toBeGreaterThanOrEqual(5);
    expect(now.carried).toBeGreaterThanOrEqual(now.saves - 1);
    expect(now.presence).toBeLessThanOrEqual(1);
    expect(before.presence).toBeGreaterThanOrEqual(before.saves - 1);
    expect(total(now) / now.saves).toBeLessThan(0.65 * (total(before) / before.saves));
    // Cursor moves without typing go alone, as before.
    let alone = 0;
    const presence = (request: import("@playwright/test").Request) => {
      if (new URL(request.url()).pathname === "/api/presence") alone++;
    };
    f.other.on("request", presence);
    await select(f.other, 3, 8);
    const range = await f.other.locator(".tiptap").evaluate((el) => {
      const { editor }: Element & { editor?: Editor } = el;
      if (!editor) throw new Error("Missing ProseMirror editor");
      return editor.state.doc.textBetween(3, 8);
    });
    await expect.poll(() => selected(page)).toEqual([range]);
    f.other.off("request", presence);
    expect(alone).toBeGreaterThanOrEqual(1);
    expect(f.errors).toEqual([]);
  } finally {
    await f.context.close();
    f.db.close();
  }
});
