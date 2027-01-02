import type { Locator, Page } from "@playwright/test";
import { RECORD, button, dialog, editor, menu, menuEntry, waitDialog } from "../helpers";
import type { Scene, SceneContext } from "../types";

// Databases, records, tasks, templates and workflows.
// A part of SCENES (scripts/gallery/scenes.ts), written the same way.

// Most scenes here make a database with its records first and then go through
// several parts of the app, each loading on demand: on a busy machine a step
// takes longer than it otherwise may (10 s, the scene 45 s). The limits only
// end what hangs, nothing waits for them. On the context, not the page: a
// route.fetch() of a stand-in answer has its limit from there, and one that
// gives up leaves the page waiting for good.
const MANY_STEPS = 120_000;
const patient = (page: Page) => page.context().setDefaultTimeout(60_000);

type Cells = Record<string, unknown>;
// A database of the scene's own with these properties, views and records.
async function databaseOf(ctx: SceneContext, title: string, fields: Record<string, unknown>[], records: Cells[] = [], views?: Record<string, unknown>[]) {
  const id = await ctx.fixture({ kind: "database", title });
  const { database } = await (await ctx.api.get(`/api/pages/${id}`)).json();
  await ctx.command({ action: "database.update", pageId: id, version: database.version, fields, views: views ?? [{ id: "table", name: "All", type: "table", filters: [], sorts: [] }] });
  const rows: string[] = [];
  for (const cells of records) rows.push((await ctx.command({ action: "row.create", pageId: id, cells })).id as string);
  return { id, rows };
}

// Requests with a stage in sections (#2144).
function sectionedDatabase(ctx: SceneContext, rule?: Record<string, unknown>) {
  const sections = [
    { id: "todo", name: "To-do", options: ["New", "Planned"] },
    { id: "doing", name: "In progress", options: ["Design", "Build", "Review"] },
    { id: "done", name: "Complete", options: ["Shipped", "Declined"] },
  ];
  return databaseOf(
    ctx,
    "Requests",
    [
      { id: "title", name: "Name", type: "text" },
      { id: "stage", name: "Stage", type: "select", options: [...sections.flatMap((s) => s.options), "On hold"], optionSections: sections },
    ],
    [{ title: "Dark mode", stage: "Build" }, { title: "Offline maps", stage: "New" }, { title: "Export as PDF", stage: "Shipped" }, { title: "Keyboard help", stage: "Review" }],
    [{ id: "table", name: "All", type: "table", filters: [], sorts: [], default: true, ...(rule ? { filterGroup: { kind: "group", join: "and", rules: [rule] } } : {}) }],
  );
}

// No "Related pages": they would be the same page or record of the other
// variants. An open record gets its own with the rest around it.
async function noRelatedPages(page: Page) {
  const related = { items: [], semantic: false };
  await page.route("**/api/related?*", (route) => route.fulfill({ json: related }));
  await page.route("**/api/pages/*/rows/*/context", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    await route.fulfill({ response, json: { ...(await response.json()), related } });
  });
}

// An open record with its text there.
async function recordReady(record: Locator) {
  await record.getByLabel("Document content", { exact: true }).waitFor();
  await record.getByText("Saved", { exact: true }).waitFor();
}

// The records that link to it: they come after the rest and move it down.
const linkedFrom = (record: Locator) => record.getByRole("region", { name: "Linked from" }).waitFor();

// "⋯" of an open record: a menu, on phones a sheet of buttons.
async function recordAction(page: Page, record: Locator, name: string) {
  await button(record, "More actions").click();
  await menuEntry(page, name);
}

// A team's sprints: two finished, one running, one planned and a backlog.
// The burndown counts up to the server's today: here it is the ninth day
// of the running sprint, as the browser's clock says.
async function sprintPlan(page: Page, ctx: SceneContext) {
  patient(page);
  await noRelatedPages(page);
  const { id } = await databaseOf(
    ctx,
    "Web shop relaunch",
    [
      { id: "title", name: "Task", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["To do", "In progress", "Done"], optionColors: { "To do": "gray", "In progress": "blue", Done: "green" } },
      { id: "points", name: "Points", type: "number" },
      { id: "sprint", name: "Sprint", type: "sprint" },
    ],
    [
      { title: "New product page", status: "Done", points: 5, sprint: "s3" },
      { title: "Checkout in two steps", status: "Done", points: 8, sprint: "s3" },
      { title: "Delivery times in the basket", status: "In progress", points: 3, sprint: "s3" },
      { title: "Sign in with Apple", status: "To do", points: 5, sprint: "s3" },
      { title: "Search with suggestions", status: "To do", points: 8, sprint: "s4" },
      { title: "Voucher codes", status: "To do", points: 3, sprint: "s4" },
      { title: "Wish list", status: "To do", points: 5 },
      { title: "Compare two products", status: "To do", points: 8 },
    ],
    [{ id: "plan", name: "Sprints", type: "sprint", filters: [], sorts: [] }],
  );
  await ctx.command({
    action: "database.settings",
    pageId: id,
    settings: {
      done: { field: "status", values: ["Done"] },
      pointsField: "points",
      sprints: [
        { id: "s1", name: "Sprint 1", start: "2026-09-07", end: "2026-09-18", goal: "", state: "closed", completed: 14, committed: 21 },
        { id: "s2", name: "Sprint 2", start: "2026-09-21", end: "2026-10-02", goal: "", state: "closed", completed: 19, committed: 22 },
        { id: "s3", name: "Sprint 3", start: "2026-10-07", end: "2026-10-20", goal: "Customers can order without an account.", state: "active" },
        { id: "s4", name: "Sprint 4", start: "2026-10-21", end: "2026-11-03", goal: "", state: "planned" },
      ],
    },
  });
  await page.route(/\/api\/sprint-charts\?/, async (route) => {
    const response = await route.fetch();
    const charts = await response.json();
    const remaining = [21, 21, 16, 16, 16, 16, 16, 8, 8];
    await route.fulfill({ response, json: { ...charts, remaining: charts.days.map((_: string, i: number) => remaining[i] ?? null) } });
  });
  await ctx.open(`#page=${id}`);
  await page.getByRole("region", { name: "Sprint 3" }).getByRole("img", { name: /^Burndown/ }).waitFor();
}

// A project over a few weeks around the gallery's day, one step after the
// other; its records open beside the view.
async function projectTimeline(page: Page, ctx: SceneContext) {
  patient(page);
  await noRelatedPages(page);
  return databaseOf(
    ctx,
    "Office move",
    [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Planned", "In progress", "Done"], optionColors: { Planned: "gray", "In progress": "blue", Done: "green" } },
      { id: "start", name: "Start", type: "date" },
      { id: "end", name: "End", type: "date" },
      { id: "notes", name: "Notes", type: "text" },
    ],
    [
      { title: "Choose a moving company", status: "Done", start: "2026-10-01", end: "2026-10-07" },
      { title: "Order new desks", status: "Done", start: "2026-10-05", end: "2026-10-12" },
      { title: "Build and test the network", status: "In progress", start: "2026-10-12", end: "2026-10-21", notes: "Two access points per floor, the printer room needs a cable." },
      { title: "Pack the archive", status: "Planned", start: "2026-10-19", end: "2026-10-23" },
      { title: "Moving day", status: "Planned", start: "2026-10-26", end: "2026-10-27" },
    ],
    [{ id: "timeline", name: "Timeline", type: "timeline", filters: [], sorts: [], dateField: "start", endDateField: "end", recordOpen: "side", timeline: { scale: "month", showWeekends: true } }],
  );
}

// Orders and the customers they link to; the first order's customer is
// `customer`.
async function ordersAndCustomers(page: Page, ctx: SceneContext) {
  patient(page);
  await noRelatedPages(page);
  const customer = "Harbour Coffee";
  const { id: customers, rows: people } = await databaseOf(
    ctx,
    "Customers",
    [
      { id: "title", name: "Name", type: "text" },
      { id: "kind", name: "Kind", type: "select", options: ["Café", "Shop", "Office"], optionColors: { Café: "orange", Shop: "blue", Office: "gray" } },
      { id: "contact", name: "Contact", type: "text" },
      { id: "mail", name: "E-mail", type: "email" },
      { id: "city", name: "City", type: "text" },
    ],
    [
      { title: customer, kind: "Café", contact: "Nora Lind", mail: "nora@harbour-coffee.example", city: "Hamburg" },
      { title: "Nordlight Studio", kind: "Office", contact: "Tom Berg", mail: "tom@nordlight.example", city: "Kiel" },
    ],
  );
  const { id: orders, rows } = await databaseOf(
    ctx,
    "Orders",
    [
      { id: "title", name: "Order", type: "text" },
      { id: "customer", name: "Customer", type: "relation", relationPage: customers },
      { id: "delivery", name: "Delivery", type: "date" },
      { id: "total", name: "Total", type: "number", format: "currency", unit: "EUR" },
    ],
    [
      { title: "Espresso beans, 20 kg", customer: [people[0]], delivery: "2026-10-19", total: 380 },
      { title: "Filter coffee, 5 kg", customer: [people[1]], delivery: "2026-10-22", total: 95 },
      { title: "Paper cups, 1,000", customer: [people[0]], delivery: "2026-10-26", total: 64 },
    ],
  );
  return { orders, rows, customers, customer, customerRow: people[0] };
}

// A second space and saved templates in it, in the workspace and in the
// seeded space – all in this browser only: the account, its spaces and its
// templates are shared by every scene.
const OTHER_SPACE = "00000000-0000-4000-8000-0000000000d0";
async function savedTemplates(page: Page, ctx: SceneContext) {
  patient(page);
  const { spaceId } = ctx.ids;
  const template = (n: number, name: string, more: Record<string, unknown>) => ({
    id: `00000000-0000-4000-8000-0000000000c${n}`,
    name,
    kind: "document",
    visibility: "workspace",
    category: "",
    version: 1,
    deleted_at: null,
    can_manage: true,
    space_id: null,
    ...more,
  });
  await page.route("**/api/templates?*", (route) =>
    route.fulfill({
      json: [
        template(1, "Meeting notes", { category: "meetings", space_id: spaceId, space_name: "Teamspace" }),
        template(2, "Customer project", { kind: "database", category: "projects" }),
        template(3, "Onboarding checklist", { category: "knowledge", icon: "👋" }),
        template(4, "Weekly review", { category: "personal", visibility: "private", space_id: spaceId, space_name: "Teamspace" }),
        template(5, "Incident report", { category: "knowledge", space_id: OTHER_SPACE, space_name: "Engineering" }),
      ],
    }),
  );
  // The first bootstrap comes with the page; the start page loads it again.
  // Only once the app runs (the tasks are there): on its way up it would go
  // back to the address it was opened with.
  await page.route("**/api/bootstrap?*", async (route) => {
    const headers = { ...route.request().headers() };
    delete headers["if-none-match"];
    const response = await route.fetch({ headers });
    if (!response.ok()) return route.fulfill({ response });
    const boot = await response.json();
    const first = boot.spaces.find((space: { id: string }) => space.id === spaceId);
    await route.fulfill({ response, json: { ...boot, spaces: [...boot.spaces, { ...first, id: OTHER_SPACE, name: "Engineering" }] } });
  });
  await ctx.open("#tasks");
  await page.getByRole("checkbox", { name: /^Book a room for the workshop/ }).waitFor();
  await Promise.all([page.waitForResponse((r) => r.url().includes("/api/bootstrap?")), page.evaluate(() => void (location.hash = "home"))]);
  await page.getByRole("heading", { name: /^Good (morning|afternoon|evening)/ }).waitFor();
  await ctx.settle();
  // The tool at the sidebar's foot; phones have it under "More".
  if (ctx.phone) {
    await button(page.locator(".mobile-tab-bar, .topbar"), "Open navigation").first().click();
    await page.locator(".nav-open .sidebar .sidebar-more").click();
    await button(dialog(page, "More"), "Templates").click();
  } else await button(page.locator("aside.sidebar .sidebar-tools"), "Templates").click();
  const templates = dialog(page, "Templates");
  await button(templates, "My templates").click();
  await templates.locator(".saved-template-row", { hasText: "Weekly review" }).waitFor();
  return templates;
}

export const recordScenes: Scene[] = [
  {
    // The sprint view: the running sprint with its burndown, the next one,
    // the backlog; the velocity stands below.
    id: "database-sprints",
    group: "Databases",
    title: "View: Sprints",
    timeout: MANY_STEPS,
    covers: ["components/database-sprints.tsx"],
    steps: async (page, ctx) => {
      await sprintPlan(page, ctx);
      await page.getByRole("region", { name: "Sprint 3" }).evaluate((element) => element.scrollIntoView({ block: "start" }));
    },
  },
  {
    // What is open goes into the next sprint or back to the backlog.
    id: "database-sprint-complete",
    group: "Databases",
    title: "Sprints – complete the running one",
    timeout: MANY_STEPS,
    covers: ["components/database-sprints.tsx"],
    steps: async (page, ctx) => {
      await sprintPlan(page, ctx);
      await button(page.getByRole("region", { name: "Sprint 3" }), "Complete").click();
      await dialog(page, "Complete sprint").getByText("2 records in “Sprint 3” are not done yet.").waitFor();
    },
  },
  {
    // The calendar button beside a record's name: start and end as dates.
    id: "timeline-period",
    group: "Databases",
    title: "Timeline – edit a record's period",
    timeout: MANY_STEPS,
    covers: ["components/database-timeline.tsx"],
    steps: async (page, ctx) => {
      const { id } = await projectTimeline(page, ctx);
      await ctx.open(`#page=${id}`);
      await page.locator(".timeline-entry").nth(4).waitFor();
      await button(page, "Edit period of Build and test the network").click();
      await waitDialog(page, "Edit period");
    },
  },
  {
    // A record of a timeline opens beside it (#392). Phones show it across
    // the screen instead; there the panel is a sheet ("pdf-side-panel").
    id: "record-side-panel",
    group: "Databases",
    title: "Record beside a timeline",
    timeout: MANY_STEPS,
    devices: ["desktop"],
    covers: ["components/side-panel.tsx", "components/database-timeline.tsx"],
    steps: async (page, ctx) => {
      const { id } = await projectTimeline(page, ctx);
      await ctx.open(`#page=${id}`);
      await page.locator(".timeline-entry").nth(4).waitFor();
      await page.locator(".timeline-entry .timeline-name", { hasText: "Build and test the network" }).click();
      await recordReady(page.getByRole("complementary", { name: "Record “Build and test the network”" }));
      // The whole project in the room that is left; the pointer goes to the
      // empty space below it, over no bar and no row.
      await button(page, "Fit").click();
      await page.mouse.move(584, 860);
    },
  },
  {
    // Three notes from another app: which of their properties the database
    // has already and which it gets.
    id: "database-import-markdown",
    group: "Databases",
    title: "Import Markdown files as records",
    timeout: MANY_STEPS,
    covers: ["components/markdown-records-import.tsx"],
    steps: async (page, ctx) => {
      patient(page);
      await noRelatedPages(page);
      const { id } = await databaseOf(
        ctx,
        "Recipes",
        [
          { id: "title", name: "Name", type: "text" },
          { id: "course", name: "Course", type: "select", options: ["Starter", "Main", "Dessert"] },
          { id: "minutes", name: "Minutes", type: "number" },
        ],
        [
          { title: "Pumpkin soup", course: "Starter", minutes: 40 },
          { title: "Apple crumble", course: "Dessert", minutes: 55 },
        ],
      );
      await ctx.open(`#page=${id}`);
      const note = (name: string, head: string, text: string) => ({ name, mimeType: "text/markdown", buffer: Buffer.from(`---\n${head}\n---\n\n${text}\n`) });
      await button(page, "Import").first().click();
      const [chooser] = await Promise.all([page.waitForEvent("filechooser"), menu(page).getByRole("menuitem", { name: "CSV, Excel, Numbers or Markdown" }).click()]);
      await chooser.setFiles([
        note("Mushroom risotto.md", "course: Main\nminutes: 35\nservings: 4\nsource: https://example.org/risotto\ntried: 2026-09-20", "Stir in the broth ladle by ladle."),
        note("Lentil salad.md", "course: Starter\nminutes: 25\nservings: 2\ntried: 2026-08-02", "Best on the next day."),
        note("Plum cake.md", "course: Dessert\nminutes: about an hour\nservings: 12", "Halve the plums, skin side down."),
      ]);
      await dialog(page, "Import Markdown").getByText("3 files become records.").waitFor();
    },
  },
  {
    // A related record opens on top of the view it was clicked in (#192).
    // On phones the order is open and its customer lies over it.
    id: "related-record",
    group: "Databases",
    title: "A related record over the view",
    timeout: MANY_STEPS,
    covers: ["components/related-record.tsx"],
    steps: async (page, ctx) => {
      const { orders, customer, rows } = await ordersAndCustomers(page, ctx);
      await ctx.open(`#page=${orders}${ctx.phone ? `&row=${rows[0]}` : ""}`);
      await page.getByRole("link", { name: customer, exact: true }).filter({ visible: true }).first().click();
      const record = dialog(page, `Record “${customer}”`);
      await record.getByRole("link", { name: "Open in database" }).waitFor();
      // The pointer still lies where the link was: no preview of what is there now.
      await page.mouse.move(5, 5);
      await recordReady(record);
      await linkedFrom(record);
    },
  },
  {
    // What comes along when a record leaves its database: its properties as
    // a list, and what ends – the order that links to it.
    id: "record-to-page",
    group: "Databases",
    title: "Turn a record into a page",
    timeout: MANY_STEPS,
    covers: ["components/record-to-page.tsx"],
    steps: async (page, ctx) => {
      const { customers, customer, customerRow } = await ordersAndCustomers(page, ctx);
      await ctx.command({ action: "comment.create", pageId: customers, rowId: customerRow, body: "Asked for a second delivery day in winter." });
      await ctx.open(`#page=${customers}&row=${customerRow}`);
      const record = dialog(page, `Record “${customer}”`);
      await recordReady(record);
      await linkedFrom(record);
      await recordAction(page, record, "Turn into page …");
      await dialog(page, "Turn into page").getByText("This ends:").waitFor();
    },
  },
  {
    // A template on a record that exists: what happens to its text.
    id: "record-apply-template",
    group: "Databases",
    title: "Apply a template to a record",
    timeout: MANY_STEPS,
    covers: ["components/apply-template.tsx"],
    steps: async (page, ctx) => {
      patient(page);
      await noRelatedPages(page);
      const { id, rows } = await databaseOf(
        ctx,
        "Support requests",
        [
          { id: "title", name: "Request", type: "text" },
          { id: "status", name: "Status", type: "select", options: ["Open", "Waiting", "Closed"] },
          { id: "from", name: "From", type: "text" },
        ],
        [{ title: "VPN drops every evening", status: "Open", from: "Jane Doe" }, { title: "Bug report" }, { title: "Access request" }],
      );
      for (const [i, name] of ["Bug report", "Access request"].entries()) await ctx.command({ action: "row.template.save", pageId: id, rowId: rows[i + 1], name });
      await ctx.open(`#page=${id}&row=${rows[0]}`);
      const record = dialog(page, RECORD);
      await recordReady(record);
      await recordAction(page, record, "Apply template …");
      await waitDialog(page, "Apply template");
    },
  },
  {
    // "Move to page …" (#969): a document or a task database, the chosen one
    // marked. The other scenes' pages lie below "Sandbox" as well: this
    // browser gets the seeded ones only.
    id: "tasks-move-page",
    group: "Pages",
    title: "My tasks – move a task to a page",
    timeout: MANY_STEPS,
    covers: ["components/my-task-move-dialog.tsx"],
    path: "#tasks",
    steps: async (page) => {
      patient(page);
      await page.route("**/api/command", async (route) => {
        if (route.request().postDataJSON()?.action !== "task.moveTargets") return route.fallback();
        const response = await route.fetch();
        const { targets } = (await response.json()) as { targets: { label: string; path: string[] }[] };
        const own = targets.findIndex((target) => target.label === "Reading list" && target.path.at(-1) === "Sandbox");
        await route.fulfill({ response, json: { targets: targets.slice(0, own + 1) } });
      });
      await page.getByRole("checkbox", { name: /^Book a room for the workshop/ }).focus();
      await page.keyboard.press("Shift+F10");
      await page.getByRole("menuitem", { name: "Move to page …" }).click();
      const move = dialog(page, /^Move to page/);
      await move.getByRole("option", { name: /^Tickets/ }).click();
      await button(move, "Move").and(page.locator(":enabled")).waitFor();
    },
  },
  {
    // The tasks of a document become records of a task database: status,
    // date and person find their properties (#420).
    id: "tasks-to-database",
    group: "Documents & editor",
    title: "Move a document's tasks to a database",
    timeout: MANY_STEPS,
    covers: ["components/tasks-to-database.tsx"],
    steps: async (page, ctx) => {
      patient(page);
      await noRelatedPages(page);
      const { id: plan } = await databaseOf(ctx, "Office move plan", [
        { id: "title", name: "Task", type: "text" },
        { id: "status", name: "Status", type: "select", options: ["To do", "In progress", "Done"] },
        { id: "due", name: "Due", type: "date" },
        { id: "who", name: "Assignee", type: "person" },
      ]);
      const task = (text: string, done = false, below = "") => `<li data-type="taskItem" data-checked="${done}"><p>${text}</p>${below}</li>`;
      const notes = await ctx.fixture({
        title: "Office move: kick-off",
        html: `<p>Who does what until the move on 26 October.</p><ul data-type="taskList">${[
          task("Compare three moving companies", true),
          task("Label the boxes"),
          task("Tell the neighbours about the lift", false, `<ul data-type="taskList">${task("Print the notice")}</ul>`),
        ].join("")}</ul>`,
      });
      // The databases of the other scenes stay out of the list. A date and a
      // person in the answer only: with them the tasks would be in the "My
      // tasks" of every scene.
      await page.route("**/tasks-to-database", async (route) => {
        const response = await route.fetch();
        const answer = await response.json();
        const own = [plan, ctx.ids.databaseId, ctx.ids.ticketsId];
        await route.fulfill({ response, json: { ...answer, due: 2, assigned: 1, databases: answer.databases.filter((d: { id: string }) => own.includes(d.id)) } });
      });
      await ctx.open(`#page=${notes}`);
      await editor(page).getByText("Who does what until the move").waitFor();
      await button(page, "Page actions").click();
      await menuEntry(page, "Move tasks to a database …");
      const move = dialog(page, "Move tasks to a database");
      await move.getByRole("radio", { name: /^Office move plan/ }).check();
      await move.getByLabel("Done goes into").waitFor();
      await move.getByRole("status").getByText("→ “Office move plan”").waitFor();
    },
  },
  {
    // "Templates" → "My templates": whose they are and what they apply to.
    id: "saved-templates",
    group: "Dialogs",
    title: "Templates – my templates",
    timeout: MANY_STEPS,
    covers: ["components/saved-templates.tsx", "components/meta-scope.tsx"],
    steps: async (page, ctx) => {
      await savedTemplates(page, ctx);
    },
  },
  {
    id: "saved-template-edit",
    group: "Dialogs",
    title: "Edit a saved template",
    timeout: MANY_STEPS,
    covers: ["components/saved-templates.tsx"],
    steps: async (page, ctx) => {
      const templates = await savedTemplates(page, ctx);
      await button(templates, "Edit Meeting notes").click();
      await dialog(page, "Edit template").getByRole("heading", { name: "Content" }).waitFor();
    },
  },
  {
    // A template of another space brings tags and properties that do not
    // exist here (#136).
    id: "template-tags-resolve",
    group: "Dialogs",
    title: "A template's tags and properties from another space",
    timeout: MANY_STEPS,
    covers: ["components/meta-scope.tsx"],
    steps: async (page, ctx) => {
      const from = { spaceId: OTHER_SPACE, spaceName: "Engineering", candidates: [], sameName: null, pages: 1, records: 0 };
      const status = { id: "00000000-0000-4000-8000-0000000000d1", name: "Status", spaceId: ctx.ids.spaceId, type: "select" };
      await page.route("**/api/command", async (route) => {
        if (route.request().postDataJSON()?.action !== "template.dependencies") return route.fallback();
        await route.fulfill({
          json: {
            items: [
              { ...from, kind: "tag", id: "tag:incident", name: "incident", color: "red" },
              { ...from, kind: "property", id: "property:status", name: "Status", type: "select", sameName: status.id, candidates: [status] },
              { ...from, kind: "property", id: "property:severity", name: "Severity", type: "select" },
            ],
          },
        });
      });
      const templates = await savedTemplates(page, ctx);
      await templates.getByLabel("Templates of which spaces").selectOption("all");
      await templates.locator(".saved-template-row", { hasText: "Incident report" }).getByRole("button", { name: "Use", exact: true }).click();
      await dialog(page, "The template's tags and properties").getByLabel("What happens to “Severity”").waitFor();
    },
  },
  {
    // A message with placeholders as chips; the opened one shows its
    // filters and what they made of the last test's value.
    id: "workflow-placeholder-filters",
    group: "Dialogs",
    title: "Workflow: a placeholder's filters",
    timeout: MANY_STEPS,
    devices: ["desktop"],
    covers: ["components/workflow/chips.tsx"],
    steps: async (page, ctx) => {
      patient(page);
      await noRelatedPages(page);
      const id = await ctx.fixture({ kind: "workflow", title: "Late deliveries" });
      const node = (key: string, type: string, label: string, x: number, config: Record<string, unknown>) => ({ id: key, type, typeVersion: 1, label, note: "", position: { x, y: 0 }, disabled: false, config });
      await ctx.command({
        action: "workflow.draft",
        pageId: id,
        graph: {
          nodes: [
            node("n_start001", "trigger.manual", "Start", 0, { inputs: [{ name: "customer", type: "text", required: true }, { name: "day", type: "date", required: true }] }),
            node("n_approve1", "logic.approval", "Ask the office", 320, {
              approvers: ["@runner"],
              message: "{{n_start001.inputs.customer | upper}} asks for a delivery on {{n_start001.inputs.day | add_days: 1 | date: \"long\"}}. Is a van free?",
            }),
          ],
          edges: [{ id: "e_1", from: { node: "n_start001", port: "out" }, to: { node: "n_approve1", port: "in" } }],
        },
      });
      // How long the steps took differs from run to run.
      await page.route("**/api/workflow-runs/*", async (route) => {
        const response = await route.fetch();
        const run = await response.json();
        await route.fulfill({ response, json: { ...run, timeline: run.timeline?.map((step: { startedAt: number | null; finishedAt: number | null }) => ({ ...step, finishedAt: step.finishedAt && step.startedAt })) } });
      });
      await ctx.open(`#page=${id}`);
      await page.locator(".react-flow__node", { hasText: "Ask the office" }).waitFor();
      await button(page, "Dry run").click();
      const run = dialog(page, "Dry run");
      await run.getByLabel("Data of the trigger").selectOption("custom");
      await run.getByLabel(/^customer/).fill("Harbour Coffee");
      await run.getByLabel(/^day/).fill("2026-10-19");
      await button(run, "Start the dry run").click();
      await page.locator(".wf-testbar.status-succeeded").waitFor();
      await page.locator(".react-flow__node", { hasText: "Ask the office" }).click();
      await page.locator(".wf-panel .wf-chip", { hasText: "day" }).click();
      const filters = dialog(page, /^Filters of/);
      await filters.getByText("Result in the last test:").waitFor();
      // At the panel's lower edge: the message stays in view above it.
      await filters.evaluate((element) => element.scrollIntoView({ block: "end" }));
    },
  },
  // Options in named sections (#2144): in the property's settings, in the
  // picker of a record and in a filter that takes a whole section.
  {
    id: "option-sections-settings",
    group: "Databases",
    title: "Property settings (options in sections)",
    covers: ["components/option-color-list.tsx", "app/option-colors.css", "lib/option-sections.ts"],
    steps: async (page, ctx) => {
      const { id } = await sectionedDatabase(ctx);
      // Phones: as a table, whose heads open the settings.
      if (ctx.phone) await page.addInitScript(() => localStorage.setItem("flowplan-phone-table", '["*"]'));
      await ctx.open(`#page=${id}`);
      await page.locator(".data-table th").getByRole("button", { name: "Stage" }).click();
      const settings = dialog(page, "Edit property");
      await settings.getByRole("button", { name: "Add section" }).scrollIntoViewIfNeeded();
    },
  },
  {
    id: "option-sections-picker",
    group: "Databases",
    title: "Options in sections – picker of a record",
    covers: ["components/option-picker.tsx", "app/option-colors.css"],
    steps: async (page, ctx) => {
      const { id, rows } = await sectionedDatabase(ctx);
      await ctx.open(`#page=${id}&row=${rows[0]}`);
      await waitDialog(page, RECORD);
      await page.getByRole("button", { name: /^Stage: .*, change$/ }).click();
      await page.getByRole("group", { name: "In progress", exact: true }).waitFor();
    },
  },
  {
    id: "option-sections-filter",
    group: "Databases",
    title: "Filter by a whole section of options",
    covers: ["components/database-filter-editor.tsx", "components/option-groups.tsx", "app/option-colors.css"],
    steps: async (page, ctx) => {
      const { id } = await sectionedDatabase(ctx, { kind: "condition", field: "stage", op: "any_of", value: "", values: ["@section:doing", "New"] });
      await ctx.open(`#page=${id}`);
      await page.locator("main").getByRole("button", { name: /^Filter/ }).first().click();
      await page.getByRole("checkbox", { name: "In progress (whole section)" }).waitFor();
    },
  },
];
