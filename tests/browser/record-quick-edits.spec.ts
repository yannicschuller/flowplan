import { parsedJson } from "../../modules/shared/json-value";
import { z } from "zod";
import { test, expect, type Locator, type Page, type Route } from "@playwright/test";
import { newRecordButton } from "./database-controls";
import { createdResult } from "../helpers/created-result";
import { nextFrame } from "./frame-signals";

// Issue #104: a new record, its title typed and right away the next fields
// changed – on a slow connection a later change carried the record's version
// from before the title was saved, the server refused it ("Datensatz wurde
// geändert") and only reopening the record helped. Here the app's regular
// reload (every 10 s) starts just before the title is saved and answers
// late, after the saves: it holds the record as it was before. Every change
// of one record now goes through one path that sends the newest version the
// server answered with, and late answers no longer replace newer state.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, name: string) {
  // The introduction of a first account closes when it shows.
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Willkommen bei K-Note" }), (intro) =>
    intro.getByRole("button", { name: "Überspringen" }).click(),
  );
  // The app's 10-second reload runs when the test says so.
  await page.addInitScript(() => {
    const w: Window = window;
    const polls: Exclude<TimerHandler, string>[] = [];
    Object.assign(window, { __polls: polls });
    const interval = w.setInterval.bind(w);
    w.setInterval = (fn, ms, ...rest) => {
      if (ms === 10000 && fn instanceof Function) {
        polls.push(fn);
        return 0;
      }
      return interval(fn, ms, ...rest);
    };
  });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const response = await page.request.post("/api/command", {
    headers: { origin },
    data: {
      action: "page.create",
      workspaceId: boot.workspace.id,
      spaceId: boot.spaces[0].id,
      title: `${name} ${Date.now()}`,
      kind: "database",
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return createdResult(await response.json());
}

// Answers of the server come late: the next change is made while the
// previous one is still on its way. `staleReload()` starts the app's reload
// now; its read of the database answers only once `release()` is called.
// It holds the first read of the page that comes, whoever asked – so it
// starts only once nothing is on its way (the record's creation and the
// reload after it are through; the tests also wait for those): a change
// waits for the reload after it (modules/app-shell/ui/workspace-app.tsx `mutate`) and
// the next change of the record waits for that change (modules/databases/row-queue.ts).
// Had the hold caught the creation's reload, the title and the status would
// have waited for release(), and the test for them until its timeout.
async function slowServer(page: Page, pageId: string) {
  let hold: { fetched: () => void; release: Promise<void> } | null = null;
  // Requests of the two routes not answered yet, and who waits for none.
  let open = 0;
  const waiting: (() => void)[] = [];
  const late = async (route: Route, ms: number) => {
    open++;
    try {
      const response = await route.fetch();
      await new Promise((r) => setTimeout(r, ms));
      await route.fulfill({ response });
    } catch {
    } finally {
      if (--open === 0) for (const done of waiting.splice(0)) done();
    }
  };
  await page.route("**/api/command", (route) => late(route, 500));
  await page.route(
    (url) => url.pathname === `/api/pages/${pageId}`,
    async (route) => {
      const held = hold;
      if (!held || route.request().method() !== "GET") return late(route, 100);
      hold = null;
      try {
        const response = await route.fetch();
        held.fetched();
        await held.release;
        await route.fulfill({ response });
      } catch {}
    },
  );
  return {
    async staleReload() {
      // Quiet for two frames: a reload after a change follows its answer at once.
      const deadline = AbortSignal.timeout(15000);
      for (;;) {
        await new Promise<void>((done, fail) => {
          if (open === 0) return done();
          if (deadline.aborted) return fail(new Error(`staleReload: ${open} request(s) still on their way after 15 s`));
          deadline.addEventListener("abort", () => fail(new Error(`staleReload: ${open} request(s) still on their way after 15 s`)), { once: true });
          waiting.push(done);
        });
        await nextFrame(page, 2);
        if (open === 0) break;
      }
      let release!: () => void;
      const released = new Promise<void>((r) => (release = r));
      const fetched = new Promise<void>((r) => {
        hold = { fetched: r, release: released };
      });
      await page.evaluate(() => {
        const w: Window & { __polls?: Exclude<TimerHandler, string>[] } = window;
        if (w.__polls === undefined) throw new Error("Missing __polls");
        return w.__polls.forEach((poll) => poll());
      });
      await fetched;
      return release;
    },
  };
}

// The command whose body names `marker` (a property id, an action) was
// answered, and the app's own reload after it came back – if it starts one:
// while the held stale reload is still on its way the app may fold the two
// into that one, which only answers on release(). So the reload is waited
// for briefly, never for the whole test; the command for at most 15 s, so a
// change that is never sent fails here and says so instead of running into
// the test's timeout.
function reloadedAfter(page: Page, pageId: string, marker: string) {
  return page
    .waitForResponse((r) => r.url().endsWith("/api/command") && !!r.request().postData()?.includes(`"${marker}"`), { timeout: 15000 })
    .then(async () => {
      try {
        return await page.waitForResponse((r) => new URL(r.url()).pathname === `/api/pages/${pageId}` && r.request().method() === "GET", { timeout: 3000 });
      } catch {
        return null;
      }
    });
}

async function rowsOf(page: Page, pageId: string) {
  const data = await (await page.request.get(`/api/pages/${pageId}`)).json();
  return z.array(z.looseObject({ cells: z.record(z.string(), parsedJson.optional()) })).parse(data.rows);
}
const saved = (page: Page, pageId: string) =>
  expect.poll(async () => (await rowsOf(page, pageId)).map((r) => [r.cells.title, r.cells.status, r.cells.priority]), {
    timeout: 15000,
  });

function watchRefusals(page: Page) {
  const refused: string[] = [];
  page.on("response", async (response) => {
    if (response.url().endsWith("/api/command") && response.status() >= 400)
      refused.push(`${response.status()} ${await response.text().catch(() => "")}`);
  });
  return refused;
}

test("a new record: title, then status and priority right away", async ({ page }, info) => {
  const db = await setup(page, `Schnell ${info.project.name}`);
  const refused = watchRefusals(page);
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".database")).toBeVisible();
  const server = await slowServer(page, db.id);

  const created = reloadedAfter(page, db.id, "row.create");
  await (await newRecordButton(page)).click();
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  const title = entry.getByRole("textbox", { name: "Titel des Eintrags" });
  await expect(title).toBeFocused({ timeout: 15000 });
  await title.fill("test");
  await created;
  // The record's text loads once the server has the record and makes the
  // dialog taller (it is centred): the click waits for it, so it does not
  // land on the next property.
  await expect(entry.locator(".row-document .ProseMirror")).toBeVisible({ timeout: 15000 });
  await expect(title).toBeFocused();
  const release = await server.staleReload();
  // Straight on to the status: the title saves on the way (blur).
  // The values' buttons open the option search (#423).
  const status = entry.getByRole("button", { name: /^Status: / });
  const choose = async (button: Locator, field: string, option: string) => {
    await button.click();
    await page.getByRole("listbox", { name: `Optionen von ${field}` }).getByRole("option", { name: option, exact: true }).click();
  };
  const reloaded = reloadedAfter(page, db.id, "status");
  await choose(status, "Status", "In Arbeit");
  await reloaded;
  await saved(page, db.id).toEqual([["test", "In Arbeit", undefined]]);
  // The late reload answers with the record from before the title.
  release();
  await page.waitForTimeout(300);
  const priority = entry.getByRole("button", { name: /^Priorität: / });
  await choose(priority, "Priorität", "Hoch");

  await saved(page, db.id).toEqual([["test", "In Arbeit", "Hoch"]]);
  await page.waitForTimeout(1000);
  expect(refused).toEqual([]);
  await expect(page.getByText("Datensatz wurde geändert")).toHaveCount(0);
  // What the dialog shows is what was saved.
  await expect(title).toHaveValue("test");
  await expect(status).toHaveAccessibleName("Status: In Arbeit, ändern");
  await expect(priority).toHaveAccessibleName("Priorität: Hoch, ändern");

  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  const reopened = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await expect(page.locator(".database")).toBeVisible();
  if (!(await reopened.isVisible())) await page.getByRole("button", { name: "Eintrag öffnen: test" }).first().click();
  await expect(reopened.getByRole("textbox", { name: "Titel des Eintrags" })).toHaveValue("test");
  await expect(reopened.getByRole("button", { name: "Status: In Arbeit" })).toBeVisible();
  await expect(reopened.getByRole("button", { name: "Priorität: Hoch" })).toBeVisible();
});

test("a new record: title, then right away the table's cells", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The table's cells are edited in place on wide screens.");
  const db = await setup(page, `Tabelle ${info.project.name}`);
  const refused = watchRefusals(page);
  await page.goto(`/#page=${db.id}`);
  const table = page.locator(".data-table");
  await expect(table).toBeVisible();
  const server = await slowServer(page, db.id);

  const created = reloadedAfter(page, db.id, "row.create");
  await (await newRecordButton(page)).click();
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  const title = entry.getByRole("textbox", { name: "Titel des Eintrags" });
  await expect(title).toBeFocused({ timeout: 15000 });
  await title.fill("Zeile");
  await created;
  const release = await server.staleReload();
  // Enter saves the title; the dialog closes and the row's cells follow.
  await title.press("Enter");
  await page.keyboard.press("Escape");
  await expect(entry).toBeHidden();
  const row = table.locator("tbody tr[data-row-id]").first();
  // The selection, the title, then status and priority.
  const reloaded = reloadedAfter(page, db.id, "status");
  // The cell opens its option search: typed, Enter takes it (#423).
  await row.locator("td").nth(2).click();
  await expect(page.getByRole("combobox", { name: /^Status: Option suchen/ })).toBeFocused();
  await page.keyboard.type("Erledigt");
  await page.keyboard.press("Enter");
  await reloaded;
  await saved(page, db.id).toEqual([["Zeile", "Erledigt", undefined]]);
  release();
  await page.waitForTimeout(300);
  await row.locator("td").nth(3).click();
  await expect(page.getByRole("combobox", { name: /^Priorität: Option suchen/ })).toBeFocused();
  await page.keyboard.type("Niedrig");
  await page.keyboard.press("Enter");

  await saved(page, db.id).toEqual([["Zeile", "Erledigt", "Niedrig"]]);
  await page.waitForTimeout(1000);
  expect(refused).toEqual([]);
  await expect(page.getByText("Datensatz wurde geändert")).toHaveCount(0);
});
