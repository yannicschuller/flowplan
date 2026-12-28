import { test, expect, type Page } from "@playwright/test";
import { onPhone } from "./phone-record";
import { openPageMenu } from "./page-top-bar";
import { phoneProblems, setSafeAreas, SAFE_AREAS } from "./phone-checks";

// Every main view and the common dialogs on a small phone, a usual one and a
// phone held sideways, with content that does not fit: words without a break,
// long names, many properties. What is measured: phone-checks.ts.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;
const SIZES = [
  { width: 390, height: 844, kind: "portrait" },
  { width: 320, height: 640, kind: "portrait" },
  { width: 844, height: 390, kind: "landscape" },
] as const;
const LONG = "Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichenverordnung";

// What is meant to be so, each with its reason.
const ALLOWED: { kind: string; what: RegExp; reason: string }[] = [
  { kind: "small field", what: /./, reason: "Safari does not zoom into fields here (lib/app-zoom.ts, tests/app-zoom.test.ts)" },
  { kind: "covered", what: /button\.my-record-main/, reason: "a record's title button spans both lines of a narrow row, its date and people lie on the second (app/globals.css); there is a record when another spec left one" },
  { kind: "cut off", what: /\.page-nav.*\.tree-toggle/, reason: "the arrow's area reaches out to the screen's edge on purpose (app/mobile-ux.css)" },
  { kind: "covered", what: /li\.my-record > button\.my-record-main .* by (span\.my-record-meta|li\.my-record) > /, reason: "the title's button spans both lines of a record, its own date and people stand on the second (app/globals.css, #1110)" },
];

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const create = async (title: string, kind: string) => (await command({ action: "page.create", spaceId: boot.spaces[0].id, title, kind })).id as string;
  return { command, create };
}

async function look(page: Page, name: string, found: string[]) {
  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await setSafeAreas(page, size.kind);
    await page.waitForTimeout(300);
    for (const p of await phoneProblems(page, { safe: SAFE_AREAS[size.kind] }))
      if (!ALLOWED.some((a) => a.kind === p.kind && a.what.test(`${p.what} ${p.detail}`))) found.push(`${name} ${size.width}×${size.height}: ${p.kind} ${p.what} ${p.detail}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

test("nothing is cut off, covered or too small on a phone, whatever the content", async ({ page }) => {
  test.skip(!onPhone(page), "Phones only.");
  test.setTimeout(300_000);
  const found: string[] = [];
  const { command, create } = await setup(page);
  const doc = await create(`${LONG} und mehr`, "document");
  const { htmlState } = await import("../../lib/document-server");
  const { generation } = await (await page.request.get(`/api/pages/${doc}`)).json();
  const html =
    `<h2>${LONG}</h2><p>${LONG}${LONG} mit Text danach</p>` +
    `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>${LONG}</p></li></ul>` +
    `<blockquote><p>${LONG}</p></blockquote><pre><code>const ${LONG} = "${LONG}${LONG}";</code></pre>` +
    `<table><tbody>${[0, 1, 2].map((r) => `<tr>${[0, 1, 2, 3, 4, 5].map((c) => `<td><p>${r ? "Wert" : LONG} ${c}</p></td>`).join("")}</tr>`).join("")}</tbody></table>`;
  await command({ action: "document.sync", pageId: doc, generation, update: Buffer.from(htmlState(html)).toString("base64") });

  const db = await create(`Datenbank ${LONG}`, "database");
  const { database } = await (await page.request.get(`/api/pages/${db}`)).json();
  await command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "state", name: `Status ${LONG}`, type: "select", options: [LONG, "Offen", "Erledigt"] },
      { id: "due", name: "Fällig", type: "date" },
      { id: "link", name: "Adresse", type: "url" },
      ...[1, 2, 3, 4].map((n) => ({ id: `t${n}`, name: `Eigenschaft ${n}`, type: "text" })),
    ],
    views: [
      { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] },
      { id: "board", name: `Board ${LONG}`, type: "board", groupBy: "state", filters: [], sorts: [] },
      { id: "list", name: "Liste", type: "list", filters: [], sorts: [] },
    ],
  });
  let first = "";
  for (let i = 0; i < 12; i++) {
    const row = await command({ action: "row.create", pageId: db, cells: { title: `${i} ${LONG}`, state: i % 2 ? LONG : "Offen", due: "2026-12-10", link: `https://example.org/${LONG}/${LONG}`, t1: LONG } });
    first ||= row.id;
  }

  const views: [string, string][] = [
    ["Seite", `page=${doc}`],
    ["Tabelle", `page=${db}`],
    ["Datensatz", `page=${db}&row=${first}`],
    ["Start", "home"],
    ["Posteingang", "inbox"],
    ["Meine Aufgaben", "tasks"],
    ["Papierkorb", "trash"],
    ["Medien", "media"],
    ["Lernen", "study"],
    ["Kalender", "calendars"],
    ["Einstellungen", "settings"],
    ["Darstellung", "settings/appearance"],
    ["Konto", "settings/account"],
  ];
  for (const [name, hash] of views) {
    await page.goto(`/#${hash}`);
    await page.reload();
    await expect(page.locator(".mobile-tab-bar, .app-shell").first()).toBeAttached({ timeout: LOAD });
    await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
    await look(page, name, found);
  }

  // The common dialogs, over the page with the long title.
  await page.goto(`/#page=${doc}`);
  await page.reload();
  await expect(page.getByLabel("Seitentitel", { exact: true })).toBeVisible({ timeout: LOAD });
  await page.waitForTimeout(1_000);
  await openPageMenu(page);
  await look(page, "Seitenmenü", found);
  await page.getByRole("menuitem", { name: "Teilen", exact: true }).click();
  await expect(page.getByRole("dialog").last()).toBeVisible();
  await look(page, "Teilen", found);
  await page.keyboard.press("Escape");
  await page.locator(".mobile-tab-bar").getByRole("button", { name: "Suchen", exact: true }).tap();
  await expect(page.getByRole("dialog", { name: "Schnellsuche", exact: true })).toBeVisible();
  await look(page, "Suche", found);
  await page.keyboard.press("Escape");
  await page.locator(".mobile-tab-bar").getByRole("button", { name: /Navigation öffnen|Menü|Navigation/ }).first().tap();
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(1);
  await look(page, "Navigation", found);

  expect(found).toEqual([]);
});

test("long names, many values and the foot of a dialog fit a phone", async ({ page }) => {
  test.skip(!onPhone(page), "Phones only.");
  test.setTimeout(120_000);
  const { command, create } = await setup(page);
  const width = page.viewportSize()!.width;
  // Nothing of it beyond the screen's edges.
  const inside = async (selector: string) => {
    const boxes = await page.locator(selector).evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).filter((r) => r.width).map((r) => [r.left, r.right]));
    expect(boxes.length, selector).toBeGreaterThan(0);
    for (const [left, right] of boxes) expect(left >= -1 && right <= width + 1, `${selector} ${left}–${right}`).toBe(true);
  };

  const db = await create("Gäste", "database");
  const { database } = await (await page.request.get(`/api/pages/${db}`)).json();
  const tags = [LONG, "Bühne und Technik im großen Saal am Hafen", "Presse", "Ehrengast", "Helferteam", "Anreise", "Unterkunft"];
  await command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "tags", name: "Merkmale", type: "multiselect", options: tags },
      { id: "state", name: "Status", type: "select", options: [LONG] },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const row = await command({ action: "row.create", pageId: db, cells: { title: "Mia", tags, state: LONG } });
  await page.goto(`/#page=${db}`);
  await page.reload();
  await expect(page.locator(".tag").first()).toBeVisible({ timeout: LOAD });
  // The table scrolls sideways: there every value stays in its own cell.
  const beyond = await page.locator("td .tag").evaluateAll((all) =>
    all.flatMap((el) => {
      const [tag, cell] = [el, el.closest("td")!].map((x) => x.getBoundingClientRect());
      return tag.left >= cell.left - 1 && tag.right <= cell.right + 1 ? [] : [`${el.textContent} ${tag.left}–${tag.right} in ${cell.left}–${cell.right}`];
    }),
  );
  expect(beyond).toEqual([]);
  await page.goto(`/#page=${db}&row=${row.id}`);
  await expect(page.locator(".record-dialog-phone .tag").first()).toBeVisible({ timeout: LOAD });
  await inside(".record-dialog-phone .tag");

  // "Ansicht hinzufügen": the buttons are on the screen, not below it.
  await page.goto(`/#page=${db}`);
  await page.reload();
  const add = page.locator(".phone-view-add");
  await add.scrollIntoViewIfNeeded({ timeout: LOAD });
  await add.tap();
  const actions = page.getByRole("dialog", { name: "Ansicht hinzufügen" }).locator(".modal-actions");
  await expect(actions.getByRole("button").last()).toBeInViewport({ ratio: 1 });

  // An invited person: the address has the row, its button stands below.
  const doc = await create("Programm", "document");
  await command({ action: "page.share", pageId: doc, email: `maximiliane.${Date.now()}@veranstaltungen.example`, role: "viewer" });
  await page.goto(`/#page=${doc}`);
  await page.reload();
  await expect(page.getByLabel("Seitentitel", { exact: true })).toBeVisible({ timeout: LOAD });
  await openPageMenu(page);
  await page.getByRole("menuitem", { name: "Teilen", exact: true }).click();
  const address = page.locator(".sh-invited .sh-who strong");
  await expect(address).toBeVisible();
  expect((await address.boundingBox())!.width).toBeGreaterThan(width / 2);
  await inside(".sh-invited *");
  await page.keyboard.press("Escape");

  // A task while it is typed: the field has the line, the destination is below.
  await page.goto("/#tasks");
  await page.reload();
  const field = page.getByRole("combobox", { name: "Aufgabe hinzufügen" });
  await field.fill("Getränke für die Bühne am Hafen bestellen");
  await inside(".my-tasks-add > *");
  const target = page.locator(".my-tasks-target");
  if (await target.count()) expect((await target.boundingBox())!.y).toBeGreaterThan((await field.boundingBox())!.y + 10);
  expect(await field.evaluate((el) => el.scrollWidth - el.clientWidth), "the whole text shows").toBeLessThanOrEqual(1);
});
