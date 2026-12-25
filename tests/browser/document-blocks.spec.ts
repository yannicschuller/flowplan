import { openRecordById } from "./record-open";
import { fixedToolbarTest } from "./fixed-toolbar";
import { test, expect, type Page } from "@playwright/test";
import { wholeBar } from "./phone-bar";
async function fixture(page: Page, title: string, kind = "document") {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", {
      headers: { origin },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const host = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    kind,
    title,
  });
  const read = async () =>
    (await page.request.get(`/api/pages/${host.id}`)).json();
  const seed = async (html: string) => {
    const { htmlState } = await import("../../modules/document-model/document-server");
    await command({
      action: "document.sync",
      pageId: host.id,
      generation: (await read()).generation,
      update: Buffer.from(htmlState(html)).toString("base64"),
    });
  };
  return { host, origin, command, read, seed };
}
// Touch screens show a handle only at the block with the caret (#138): a
// tap into the block first.
async function caretIn(block: import("@playwright/test").Locator, mobile: boolean) {
  if (!mobile) return;
  const text = (await block.innerText()).trim();
  // Again if the tap landed elsewhere (a sheet still sliding in).
  await expect(async () => {
    await block.tap();
    await expect
      .poll(() => block.page().evaluate(() => [...document.querySelectorAll(".document-block-handle.active")].map((h) => h.getAttribute("aria-label") || "")), { timeout: 3000 })
      .toContainEqual(expect.stringContaining(text));
  }).toPass();
}
async function dragBlock(
  page: Page,
  from: import("@playwright/test").Locator,
  to: import("@playwright/test").Locator,
  mobile: boolean,
  // How far into the target the pointer goes; far right over a list item
  // drops as its child (#239).
  into = 80,
) {
  await from.scrollIntoViewIfNeeded();
  const start = (await from.boundingBox())!,
    end = (await to.boundingBox())!;
  const a = {
      x: start.x + start.width / 2,
      y: start.y + Math.min(start.height / 2, 12),
    },
    b = { x: end.x + Math.min(end.width / 2, into), y: end.y + end.height - 2 };
  if (mobile) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ ...a, id: 1 }],
    });
    // A finger lifts the block once it has held the handle (#166).
    await page.waitForTimeout(450);
    for (let i = 1; i <= 6; i++)
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [
          {
            x: a.x + ((b.x - a.x) * i) / 6,
            y: a.y + ((b.y - a.y) * i) / 6,
            id: 1,
          },
        ],
      });
    await expect(page.locator(".document-block-drop")).toBeVisible();
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await cdp.detach();
  } else {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await expect(page.locator(".document-block-drop")).toBeVisible();
    await page.mouse.up();
  }
  // The moved block's handle must not stay highlighted after the drop.
  await expect(page.locator(".document-block-handle.selected")).toHaveCount(0);
}
// (The short bar of a phone lacks some of the buttons used here.)
test.afterEach(({ page }) => wholeBar(page, false));

fixedToolbarTest("block handles drag with mouse or touch, bulk actions preserve content and mobile placement enters containers", async ({
  page,
}, info) => {
  const f = await fixture(
    page,
    `Blocks editor ${info.project.name} ${Date.now()}`,
  );
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await f.seed(
    '<p>Alpha</p><p>Bravo</p><p>Charlie</p><aside data-callout="true"><p>Inside one</p><p>Inside two</p></aside><pre data-code-wrap="true"><code class="language-javascript">const value = 42;</code></pre>',
  );
  await wholeBar(page, true);
  await page.goto(`/#page=${f.host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(
    editor.locator(":scope > p").filter({ hasText: /\S/ }),
  ).toHaveText(["Alpha", "Bravo", "Charlie"]);
  const mobile = info.project.name === "mobile";
  await caretIn(editor.locator(":scope > p", { hasText: "Alpha" }), mobile);
  await dragBlock(
    page,
    page.getByRole("button", {
      name: "Blockaktionen: Absatz · Alpha",
      exact: true,
    }),
    editor.locator(":scope > p").filter({ hasText: /\S/ }).nth(2),
    info.project.name === "mobile",
  );
  await expect(
    editor.locator(":scope > p").filter({ hasText: /\S/ }),
  ).toHaveText(["Bravo", "Charlie", "Alpha"]);
  // The selection mode: Bravo from its menu, Charlie by its circle.
  await caretIn(editor.locator(":scope > p", { hasText: "Bravo" }), mobile);
  await page
    .getByRole("button", { name: "Blockaktionen: Absatz · Bravo", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Mehr", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Mehrere auswählen", exact: true })
    .click();
  await page
    .getByRole("checkbox", { name: "Absatz · Charlie", exact: true })
    .click();
  const bar = page.getByRole("toolbar", { name: "Ausgewählte Blöcke" });
  await expect(bar).toContainText("2 Blöcke");
  await bar.getByRole("button", { name: "Duplizieren", exact: true }).click();
  await expect(
    editor.locator(":scope > p").filter({ hasText: /\S/ }),
  ).toHaveText(["Bravo", "Charlie", "Bravo", "Charlie", "Alpha"]);
  await bar.getByRole("button", { name: "Löschen", exact: true }).click();
  await expect(
    editor.locator(":scope > p").filter({ hasText: /\S/ }),
  ).toHaveText(["Bravo", "Charlie", "Alpha"]);
  await bar.getByRole("button", { name: "Fertig", exact: true }).click();
  await expect(page.locator(".document-block-pick")).toHaveCount(0);
  // On a phone the bar with Undo shows only while one writes, and leaves a
  // moment after "Fertig": the caret into the text first. Where it was
  // before the selection mode, the editor must follow it too.
  await caretIn(editor.locator(":scope > p", { hasText: "Bravo" }), mobile);
  await page.getByTitle("Rückgängig", { exact: true }).click();
  await expect(
    editor.locator(":scope > p").filter({ hasText: /\S/ }),
  ).toHaveText(["Bravo", "Charlie", "Bravo", "Charlie", "Alpha"]);
  await page.getByTitle("Wiederholen", { exact: true }).click();
  await expect(
    editor.locator(":scope > p").filter({ hasText: /\S/ }),
  ).toHaveText(["Bravo", "Charlie", "Alpha"]);
  // Into the callout: dropped below its first paragraph.
  await caretIn(editor.locator(":scope > p", { hasText: "Alpha" }), mobile);
  await dragBlock(
    page,
    page.getByRole("button", {
      name: "Blockaktionen: Absatz · Alpha",
      exact: true,
    }),
    editor.locator("aside > p").first(),
    info.project.name === "mobile",
  );
  await expect(editor.locator("aside > p")).toHaveText([
    "Inside one",
    "Alpha",
    "Inside two",
  ]);
  const alpha = editor.locator("aside > p").nth(1);
  await alpha.click();
  await page.keyboard.press("ControlOrMeta+Shift+ArrowUp");
  await expect(editor.locator("aside > p")).toHaveText([
    "Alpha",
    "Inside one",
    "Inside two",
  ]);
  await expect
    .poll(async () => (await f.read()).html)
    // Moved blocks carry their ids (#88): attributes on the paragraphs.
    .toMatch(/<p[^>]*>Alpha<\/p><p[^>]*>Inside one<\/p>/);
  expect((await f.read()).html).not.toMatch(
    /document-block-handle|Blockaktionen/,
  );
  await page.reload();
  await expect(editor.locator("aside > p")).toHaveText([
    "Alpha",
    "Inside one",
    "Inside two",
  ]);
  await expect(editor.locator("pre code")).toHaveText("const value = 42;");
  await expect(editor.locator("pre")).toHaveAttribute("data-code-wrap", "true");
  await page.screenshot({
    path: `test-results/${info.project.name}-blocks.png`,
    fullPage: true,
    animations: "disabled",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
  await f.command({
    action: "page.update",
    pageId: f.host.id,
    patch: { locked: true },
  });
  await page.reload();
  await expect(
    page.getByRole("button", { name: /^Blockaktionen:/ }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);
  await page.goto("/#home");
  await f.command({ action: "page.delete", pageId: f.host.id });
});
test("record and guest editors reorder blocks while guest duplication preserves private embed boundaries", async ({
  page,
  browser,
}, info) => {
  const f = await fixture(
    page,
    `Blocks records ${info.project.name} ${Date.now()}`,
    "database",
  );
  const row = await f.command({
    action: "row.create",
    pageId: f.host.id,
    cells: { title: "Block example" },
  });
  const readRow = async () =>
    (await page.request.get(`/api/pages/${f.host.id}/rows/${row.id}`)).json();
  const { htmlState, escaped } = await import("../../modules/document-model/document-server");
  const blockId = crypto.randomUUID(),
    views = escaped(JSON.stringify((await f.read()).database.views));
  await f.command({
    action: "row.document.sync",
    pageId: f.host.id,
    rowId: row.id,
    generation: (await readRow()).generation,
    update: Buffer.from(
      htmlState(
        `<p>First</p><p>Second</p><div data-linked-database="${blockId}" data-linked-source="${f.host.id}" data-linked-views="${views}" data-linked-version="1">Linked</div>`,
      ),
    ).toString("base64"),
  });
  await page.goto(`/#page=${f.host.id}`);
  await openRecordById(page, row.id);
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await caretIn(entry.locator("p", { hasText: "First" }), info.project.name === "mobile");
  await entry
    .getByRole("button", { name: "Blockaktionen: Absatz · First", exact: true })
    .click();
  // With a mouse, moving is in the "Verschieben" flyout (#238).
  if (info.project.name !== "mobile") await page.getByRole("menuitem", { name: "Verschieben", exact: true }).click();
  await page.getByRole("menuitem", { name: "Nach unten", exact: true }).click();
  // On phones the sheet stays open for the next step (#1315).
  if (info.project.name === "mobile") await page.locator(".block-menu-sheet").getByRole("button", { name: "Schließen", exact: true }).click();
  await entry.getByRole("button", { name: "Schließen", exact: true }).click();
  await expect
    .poll(async () => (await readRow()).html)
    .toMatch(/<p[^>]*>Second<\/p><p[^>]*>First<\/p>/);
  const link = await f.command({
    action: "share.create",
    pageId: f.host.id,
    role: "editor",
    name: "Guest blocks",
  });
  const visitor = await browser.newContext({
    viewport: page.viewportSize()!,
    isMobile: info.project.name === "mobile",
  });
  try {
    const guest = await visitor.newPage();
    await guest.goto(
      `${f.origin}/share/${link.token}/${f.host.id}?row=${row.id}`,
    );
    await expect(
      guest.getByRole("button", { name: /^Blockaktionen:/ }),
    ).toHaveCount(0);
    await guest
      .getByRole("button", { name: "Inhalt bearbeiten", exact: true })
      .click();
    // A phone shows the handle of the block with the caret only (#138).
    const caret = async (block: import("@playwright/test").Locator) => {
      if (info.project.name !== "mobile") return;
      await expect(async () => {
        await block.click();
        await expect(guest.locator(".document-block-handle.active")).toHaveCount(1, { timeout: 3000 });
      }).toPass();
    };
    const guestFirst = () => guest.locator("[contenteditable=true] p", { hasText: /^First$/ }).first();
    await caret(guestFirst());
    await guest
      .getByRole("button", {
        name: "Blockaktionen: Absatz · First",
        exact: true,
      })
      .click();
    const firstHandle = guest.getByRole("button", {
      name: "Blockaktionen: Absatz · First",
      exact: true,
    });
    if (info.project.name !== "mobile") await guest.getByRole("menuitem", { name: "Verschieben", exact: true }).click();
    await guest.getByRole("menuitem", { name: "Nach oben", exact: true }).click();
    // On phones the sheet stays open for the next step (#1315).
    const closeSheet = async () => {
      if (info.project.name === "mobile") await guest.locator(".block-menu-sheet").getByRole("button", { name: "Schließen", exact: true }).click();
    };
    await closeSheet();
    await caret(guestFirst());
    await firstHandle.first().click();
    await guest.getByRole("menuitem", { name: "Duplizieren", exact: true }).click();
    // Linked databases are not duplicated through guest links.
    await caret(guest.locator("[contenteditable=true] [data-linked-database]").first());
    await guest
      .getByRole("button", {
        name: "Blockaktionen: Verknüpfte Datenbank",
        exact: true,
      })
      .click();
    await expect(
      guest.getByRole("menuitem", { name: "Duplizieren", exact: true }),
    ).toBeDisabled();
    if (info.project.name !== "mobile") await guest.getByRole("menuitem", { name: "Verschieben", exact: true }).click();
    await guest.getByRole("menuitem", { name: "Nach oben", exact: true }).click();
    await closeSheet();
    await guest
      .getByRole("button", { name: "Änderungen speichern", exact: true })
      .click();
    await expect(
      guest.getByText("Änderungen gespeichert", { exact: true }),
    ).toBeVisible();
    // Moved blocks carry their ids (#88): attributes on the paragraphs.
    expect((await readRow()).html).toMatch(/<p[^>]*>First<\/p><p[^>]*>First<\/p>/);
    expect((await readRow()).html).toContain(
      `data-linked-source="${f.host.id}"`,
    );
    expect(
      ((await readRow()).html.match(/data-linked-database=/g) || []).length,
    ).toBe(1);
  } finally {
    await visitor.close();
  }
  await page.goto("/#home");
  await f.command({ action: "page.delete", pageId: f.host.id });
});

test("block selections track remote edits and a remote transaction cancels an active drag safely", async ({
  page,
}, info) => {
  const f = await fixture(
    page,
    `Blocks collaboration ${info.project.name} ${Date.now()}`,
  );
  await f.seed("<p>Alpha</p><p>Bravo</p><p>Charlie</p>");
  await page.goto(`/#page=${f.host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const remoteEdit = async (text: string, prefix: string | null) => {
    const Y = await import("yjs"),
      data = await f.read(),
      doc = new Y.Doc();
    Y.applyUpdate(doc, Buffer.from(data.state, "base64"));
    const paragraph = doc
      .getXmlFragment("default")
      .toArray()
      .find(
        (node) =>
          node instanceof Y.XmlElement &&
          node.nodeName === "paragraph" &&
          node.toString().includes(text),
      );
    if (!(paragraph instanceof Y.XmlElement)) throw new Error("Missing paragraph");
    const content = paragraph.toArray()[0];
    if (!(content instanceof Y.XmlText)) throw new Error("Missing paragraph text");
    if (prefix === null) {
      const root = doc.getXmlFragment("default");
      root.delete(root.toArray().indexOf(paragraph), 1);
    } else content.insert(0, prefix);
    await f.command({
      action: "document.sync",
      pageId: f.host.id,
      generation: data.generation,
      update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64"),
    });
    doc.destroy();
  };
  const mobile = info.project.name === "mobile";
  await caretIn(editor.locator(":scope > p", { hasText: "Bravo" }), mobile);
  await page
    .getByRole("button", { name: "Blockaktionen: Absatz · Bravo", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Mehr", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Mehrere auswählen", exact: true })
    .click();
  const bar = page.getByRole("toolbar", { name: "Ausgewählte Blöcke" });
  await remoteEdit("Alpha", "Remote ");
  await expect(editor).toContainText("Remote Alpha", { timeout: 10000 });
  await expect(
    page.getByRole("checkbox", { name: "Absatz · Bravo", exact: true }),
  ).toBeChecked();
  await remoteEdit("Bravo", "Updated ");
  await expect(
    page.getByRole("checkbox", { name: "Absatz · Updated Bravo", exact: true }),
  ).toBeChecked({ timeout: 10000 });
  await bar.getByRole("button", { name: "Duplizieren", exact: true }).click();
  await expect(
    editor.locator(":scope > p").filter({ hasText: /\S/ }),
  ).toHaveText(["Remote Alpha", "Updated Bravo", "Updated Bravo", "Charlie"]);
  await bar.getByRole("button", { name: "Fertig", exact: true }).click();
  await expect
    .poll(
      async () => ((await f.read()).html.match(/Updated Bravo/g) || []).length,
    )
    .toBe(2);
  await caretIn(editor.locator(":scope > p", { hasText: "Remote Alpha" }), mobile);
  const handle = page.getByRole("button", {
    name: "Blockaktionen: Absatz · Remote Alpha",
    exact: true,
  });
  const a = (await handle.boundingBox())!,
    b = (await editor
      .locator(":scope > p")
      .filter({ hasText: "Charlie" })
      .boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + 10);
  await page.mouse.down();
  await page.mouse.move(b.x + 70, b.y + b.height - 2, { steps: 8 });
  await expect(page.locator(".document-block-drop")).toBeVisible();
  await remoteEdit("Alpha", "Concurrent ");
  await expect(
    page.getByRole("status").filter({ hasText: "Das Dokument wurde geändert" }),
  ).toBeVisible({ timeout: 10000 });
  await page.mouse.up();
  await expect(page.locator(".document-block-drop")).toHaveCount(0);
  await expect(
    editor.locator(":scope > p").filter({ hasText: /\S/ }),
  ).toHaveText([
    "Concurrent Remote Alpha",
    "Updated Bravo",
    "Updated Bravo",
    "Charlie",
  ]);
  await caretIn(editor.locator(":scope > p", { hasText: "Updated Bravo" }).first(), mobile);
  await page
    .getByRole("button", {
      name: "Blockaktionen: Absatz · Updated Bravo",
      exact: true,
    })
    .first()
    .click();
  await remoteEdit("Updated Bravo", null);
  // The block of the open menu is gone: its actions no longer apply.
  await expect(
    page.getByRole("menuitem", { name: "Löschen", exact: true }),
  ).toBeDisabled({ timeout: 10000 });
  await expect(
    editor.locator(":scope > p").filter({ hasText: /Updated Bravo/ }),
  ).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.goto("/#home");
  await f.command({ action: "page.delete", pageId: f.host.id });
});
test("handles stay centred on large headings after a move and tasks adapt when dropped in or out of task lists", async ({
  page,
}, info) => {
  test.skip(info.project.name === "mobile", "Maus-Ziehen");
  const f = await fixture(
    page,
    `Block handles ${info.project.name} ${Date.now()}`,
  );
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await f.seed(
    '<h1>Große Überschrift</h1><p>Alpha</p><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Eins</p></li><li data-type="taskItem" data-checked="true"><p>Zwei</p></li></ul><p>Omega</p>',
  );
  await page.goto(`/#page=${f.host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const heading = editor.locator("h1", { hasText: "Große Überschrift" });
  await expect(heading).toBeVisible();
  const handleFor = (text: string) =>
    page.getByRole("button", { name: new RegExp(`^Blockaktionen: [^·]+ · ${text}$`) });
  const centred = async () => {
    const h = (await heading.boundingBox())!,
      g = (await handleFor("Große Überschrift").boundingBox())!;
    return Math.abs(g.y + g.height / 2 - (h.y + h.height / 2));
  };
  await expect.poll(centred).toBeLessThan(4);
  // The glide at a quarter of its speed (all animations of the page, on one
  // timeline): enough frames to sample even on a busy machine.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0.25 });
  // Sample every frame around the drop: the handle travels with the heading.
  await page.evaluate(() => {
    const w = Object.assign(window, { glide: new Array<number>() });
    const until = performance.now() + 6000;
    const tick = () => {
      const h = [...document.querySelectorAll("h1")].find((e) =>
          e.textContent?.includes("Große Überschrift"),
        ),
        g = [...document.querySelectorAll(".document-block-handle")].find(
          (e) => e.getAttribute("aria-label")?.endsWith("Große Überschrift"),
        );
      if (h && g && h.getAnimations().length) {
        const a = h.getBoundingClientRect(),
          b = g.getBoundingClientRect();
        w.glide.push(Math.abs(a.top + a.height / 2 - (b.top + b.height / 2)));
      }
      if (performance.now() < until) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await dragBlock(page, handleFor("Große Überschrift"), editor.locator("p", { hasText: "Alpha" }), false);
  await expect(
    editor.locator(":scope > *").filter({ hasText: /\S/ }).first(),
  ).toHaveText("Alpha");
  // Until the glide is over.
  await expect
    .poll(() => heading.evaluate((h) => h.getAnimations().length), { timeout: 10_000 })
    .toBe(0);
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
  await cdp.detach();
  expect(await centred()).toBeLessThan(4);
  const glide = await page.evaluate(
    () => {
      const w: Window & { glide?: number[] } = window;
      if (w.glide === undefined) throw new Error("Missing glide");
      return w.glide;
    },
  );
  expect(glide.length).toBeGreaterThan(3);
  // The handle plays the heading's own glide: no lag in any frame.
  expect(Math.max(...glide)).toBeLessThan(3);
  // A paragraph dropped onto a task (at its level) becomes a task of that list.
  await dragBlock(page, handleFor("Omega"), editor.locator("li", { hasText: "Zwei" }), false, 6);
  await expect(page.getByText("An dieser Position kann der Block nicht abgelegt werden.")).toHaveCount(0);
  await expect(editor.locator('li:has(input[type=checkbox])')).toHaveCount(3);
  await expect(editor.locator('li:has(input[type=checkbox])', { hasText: "Omega" })).toHaveCount(1);
  // A task dropped onto a paragraph stays a task, in a list of its own.
  await dragBlock(page, handleFor("Eins"), editor.locator(":scope > p", { hasText: "Alpha" }), false);
  await expect(editor.locator(":scope > p", { hasText: "Eins" })).toHaveCount(0);
  await expect(editor.locator('li:has(input[type=checkbox])', { hasText: "Eins" })).toHaveCount(1);
  await expect(editor.locator('li:has(input[type=checkbox])')).toHaveCount(3);
  expect(errors).toEqual([]);
});
