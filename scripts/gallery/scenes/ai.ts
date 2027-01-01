import type { Page } from "@playwright/test";
import { AI_FEATURE_IDS } from "../../../lib/ai/features";
import { LINKS_HEADER, type LinkTarget } from "../../../lib/ai/links";
import { button, dialog, documentReady, editor, loaded, menu, waitDialog } from "../helpers";
import type { Scene, SceneContext } from "../types";

// What the AI offers in pages, databases, dashboards and the study screen,
// and the small dialogs beside it (custom study, column calculations, focus
// mode, status badges). A part of SCENES (scripts/gallery/scenes.ts), written
// the same way. No AI is asked: what it answers is made here.

// As if AI were on, in this browser only: the account's own is off, and the
// other scenes share it.
const AI_ON = {
  enabled: true,
  features: Object.fromEntries(AI_FEATURE_IDS.map((id) => [id, { ok: true }])),
  provider: { kind: "ollama", model: "local-model", host: "localhost", source: "instance", local: true },
  userProviders: false,
  scope: "all",
  excludedPages: [],
  device: null,
};
// No "Related pages" below the text: they would be the same page of the other
// variants, and more of them with every scene that ran before.
const noRelatedPages = (page: Page) => page.route("**/api/related?*", (route) => route.fulfill({ json: { items: [], semantic: false } }));
// Opens a page with AI on. The first bootstrap comes with the page (rendered
// on the server); the start page loads it again, through this route. Before it
// the trash, which is loaded sooner than an editor.
async function openWithAi(page: Page, ctx: SceneContext, id: string, ready: (page: Page) => Promise<unknown> = documentReady) {
  await page.route("**/api/ai/quota", (route) => route.fulfill({ json: null }));
  await noRelatedPages(page);
  await page.route("**/api/bootstrap?*", async (route) => {
    const headers = { ...route.request().headers() };
    delete headers["if-none-match"];
    const response = await route.fetch({ headers });
    if (!response.ok()) return route.fulfill({ response });
    await route.fulfill({ response, json: { ...(await response.json()), ai: AI_ON } });
  });
  await ctx.open("#trash");
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/bootstrap?")),
    page.evaluate(() => {
      location.hash = "home";
    }),
  ]);
  await page.evaluate((hash) => {
    location.hash = hash;
  }, `page=${id}`);
  await ready(page);
}
// Out of the field: on phones a focused one keeps the room of the keyboard and
// shows the button that hides it, but the browser here has no keyboard.
const leaveField = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
// An entry of a page's ⋯ menu; on phones some are one level down, under "More …".
async function pageMenuEntry(page: Page, name: string) {
  await button(page, "Page actions").click();
  await menu(page).waitFor();
  const more = menu(page).getByRole("menuitem", { name: "More …", exact: true });
  const entry = menu(page).getByRole("menuitem", { name, exact: true });
  if (!(await entry.count()) && (await more.count())) await more.click();
  await entry.click();
}
// An answer of the AI, streamed as plain text (lib/ai/client.ts streamAiFrom).
const answers = (page: Page, url: string, body: string, headers: Record<string, string> = {}) =>
  page.route(url, (route) => route.fulfill({ contentType: "text/plain; charset=utf-8", headers, body }));

// A database of its own with these properties, records and view.
async function databaseWith(ctx: SceneContext, title: string, fields: Record<string, unknown>[], rows: Record<string, unknown>[], view: Record<string, unknown> = {}) {
  const db = await ctx.fixture({ kind: "database", title });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields,
    views: [{ id: "table", name: "Table", type: "table", filters: [], sorts: [], default: true, ...view }],
  });
  for (const cells of rows) await ctx.command({ action: "row.create", pageId: db, cells });
  return db;
}
// Phones open a database as cards; this one as a table, which has the column
// heads and the footer (before the app loads: on about:blank localStorage throws).
const asTable = (page: Page) => page.addInitScript(() => localStorage.setItem("flowplan-phone-table", '["*"]'));
const tableReady = async (page: Page) => {
  await page.locator(".data-table tbody tr[data-row-id]").first().waitFor({ timeout: 20_000 });
  await loaded(page);
};

// What customers wrote, with an AI property that sums each comment up.
const feedback = (ctx: SceneContext) =>
  databaseWith(
    ctx,
    "Customer feedback",
    [
      { id: "title", name: "Customer", type: "text" },
      { id: "comment", name: "Comment", type: "text" },
      { id: "topic", name: "Topic", type: "select", options: ["Delivery", "Price", "Service", "Product"], optionColors: { Delivery: "blue", Price: "orange", Service: "green", Product: "purple" } },
      { id: "rating", name: "Rating", type: "number" },
      { id: "summary", name: "In one sentence", type: "text", ai: { prompt: "Summarise {Comment} in one neutral sentence of at most twelve words." } },
    ],
    [
      { title: "Hill Street Café", comment: "The beans came two days late, but the driver called ahead and was very kind.", rating: 4, summary: "Late delivery, but good communication." },
      { title: "Bakery Nowak", comment: "The new price list is hard to read on the phone. Could you send it as a table?", rating: 3, summary: "Wants the price list as a table." },
      { title: "Harbour Hotel", comment: "Third order in a row without a single mistake. We would like a standing order.", topic: "Service", rating: 5, summary: "Very satisfied, asks for a standing order." },
      { title: "Studio Lindgren", comment: "The dark roast tastes burnt this time, please check the batch.", rating: 2, summary: "Dark roast tastes burnt." },
    ],
  );

// The pages an answer links, by their handle, as the server sends them.
const linksHeader = (targets: LinkTarget[]) => ({ [LINKS_HEADER]: Buffer.from(JSON.stringify(targets)).toString("base64") });
// The writing assistant's answer to a free prompt on an empty line ("/" →
// "AI assistant"): an invitation that links an existing page.
const WORKSHOP_ANSWER = `We meet on **Wednesday, 4 November** from 10:00 to 15:00 in the large meeting room. The goal is one shared list of what the new shop has to do on its first day.

| Time | Topic | Who |
| --- | --- | --- |
| 10:00 | What customers ask for today | Ben |
| 11:30 | Orders and stock | Ada |
| 13:30 | Deciding what comes first | everyone |

Please read [last year's notes](flowplan:P1) beforehand and bring two examples of your own.`;
async function workshopAnswer(page: Page, ctx: SceneContext) {
  const notes = await ctx.fixture({ title: "Shop workshop 2025", html: "<p>What we decided last year.</p>" });
  const id = await ctx.fixture({ title: "Workshop: the new shop", html: "<p>Everyone who works with orders is invited.</p><p></p>" });
  await answers(page, "**/api/ai/write", WORKSHOP_ANSWER, linksHeader([{ handle: "P1", pageId: notes, title: "Shop workshop 2025" }]));
  await openWithAi(page, ctx, id);
  await editor(page).locator("p").last().click();
  await page.keyboard.type("/ai assistant");
  await page.locator(".slash-menu").getByText("AI assistant", { exact: true }).click();
  const writer = dialog(page, "AI writing assistant");
  await writer.getByLabel("What should the AI do?").fill("Write the invitation to the workshop, with an agenda and who leads what");
  await button(writer, "Send").click();
  await button(writer, "Insert").waitFor();
  return { writer, id };
}

const CELL_HTML =
  "<h2>What is inside a cell</h2><p>Mitochondria turn sugar and oxygen into ATP, the energy the cell runs on. The nucleus holds the DNA and decides which proteins are made. Ribosomes build these proteins from amino acids.</p><h2>How things get in and out</h2><p>The membrane lets water through and keeps larger molecules out unless a channel opens for them.</p>";
// A flashcard deck (Front/Back) with a study view.
async function deck(ctx: SceneContext, title: string, cards: [string, string][]) {
  const db = await databaseWith(
    ctx,
    title,
    [
      { id: "title", name: "Front", type: "text" },
      { id: "back", name: "Back", type: "text" },
      { id: "tags", name: "Tags", type: "multiselect", options: ["Organelles", "Metabolism"] },
    ],
    cards.map(([front, back]) => ({ title: front, back, tags: ["Organelles"] })),
    { id: "study", name: "Study", type: "study" },
  );
  await ctx.command({ action: "study.settings", pageId: db, settings: { version: 1, front: { field: "title" }, back: { field: "back" } } });
  return db;
}
const deckReady = (page: Page) => button(page.locator(".study-deck"), "Card list").waitFor({ timeout: 20_000 });
const CELL_CARDS: [string, string][] = [
  ["What does the nucleus hold?", "The DNA"],
  ["Where is ATP made?", "In the mitochondria"],
  ["What do ribosomes build?", "Proteins, from amino acids"],
  ["What does the membrane let through?", "Water, and what its channels are open for"],
];

export const aiScenes: Scene[] = [
  // The writing assistant (components/ai-writer.tsx): what it offers for
  // selected text, from "AI" in the text menu.
  {
    id: "ai-writer",
    group: "Documents & editor",
    title: "Writing assistant: actions for selected text",
    covers: ["components/ai-writer.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({
        title: "Notice for the shop window",
        html: "<p>We wanted to let you know that as of the beginning of November our opening hours are going to change, because quite a lot of you told us that you would like to be able to come by later in the evening.</p><p>On Saturdays everything stays as it is.</p>",
      });
      await openWithAi(page, ctx, id);
      await editor(page).locator("p").first().click({ clickCount: 3 });
      await page.locator(".text-menu").getByRole("menuitem", { name: "AI", exact: true }).click();
      const writer = dialog(page, "AI writing assistant");
      await writer.getByRole("menuitem", { name: /^Improve/ }).waitFor();
      // The tones to choose from; on phones they are further down than the
      // panel is high.
      if (ctx.phone) return leaveField(page);
      await writer.getByRole("menuitem", { name: /^Change tone/ }).click();
      await writer.getByRole("group", { name: "Tone" }).waitFor();
    },
  },
  {
    id: "ai-writer-answer",
    group: "Documents & editor",
    title: "Writing assistant: an answer to check",
    covers: ["components/ai-writer.tsx"],
    steps: async (page, ctx) => {
      await workshopAnswer(page, ctx);
    },
  },
  // "Propose actions" below that answer: tasks and a page as a preview, and
  // one that is not possible; nothing is written.
  {
    id: "ai-actions",
    group: "Dialogs",
    title: "AI actions: the proposal",
    covers: ["components/ai-actions.tsx"],
    steps: async (page, ctx) => {
      const { writer, id } = await workshopAnswer(page, ctx);
      await page.route("**/api/ai/actions/propose", (route) =>
        route.fulfill({
          json: {
            databases: [{ pageId: ctx.ids.databaseId, title: "Appointments", included: 12, total: 12 }],
            actions: [
              {
                index: 0,
                tool: "create_tasks",
                action: { tool: "create_tasks", pageId: id },
                ok: true,
                view: {
                  target: "Workshop: the new shop",
                  tasks: [
                    { text: "Bring the stock list", assignee: "Ada Lovelace", due: "2026-11-03" },
                    { text: "Order lunch for eight people", due: "2026-11-02" },
                  ],
                },
              },
              {
                index: 1,
                tool: "create_page",
                action: { tool: "create_page", spaceId: ctx.ids.spaceId },
                ok: true,
                view: {
                  target: "Product",
                  title: "First day of the new shop",
                  markdown: "Ordering, paying and the stock have to work; vouchers can wait.\nExamples: https://shop.example.org/checklist",
                },
              },
              { index: 2, tool: "append_text", action: null, ok: false, problem: "Diese Seite ist schreibgeschützt.", view: { target: "" } },
            ],
          },
        }),
      );
      await button(writer, "Propose actions").click();
      await button(dialog(page, "AI actions"), "Run (2)").waitFor();
    },
  },
  // Summaries (components/ai-summary.tsx): beside a page, and of a
  // database's view as a dialog.
  {
    id: "ai-summary",
    group: "Documents & editor",
    title: "AI summary beside a page",
    covers: ["components/ai-summary.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({
        title: "Call with the landlord",
        html: "<p>Mr Hansen offers the shop next door from March. The rent would be 1,850 euros a month, and he would like a contract over five years.</p><p>The wall between the two rooms may come out if an engineer signs it off. The heating is from 2009 and still runs well, but he cannot promise another winter.</p><p>He needs an answer by the end of October because somebody else is interested.</p>",
      });
      await answers(
        page,
        "**/api/ai/summarize",
        "## Summary\n\nThe shop next door is free from March for 1,850 euros a month. The landlord wants a five-year contract and an answer by the end of October.\n\n## Key points\n\n- The wall may come out with an engineer's approval\n- The heating is from 2009 and may need replacing\n- There is another interested party\n\n## Open tasks\n\n- Ask an engineer about the wall\n- Get a quote for a new heating\n- Answer Mr Hansen by 30 October\n",
      );
      await openWithAi(page, ctx, id);
      await pageMenuEntry(page, "Summarize with AI");
      const panel = page.getByRole("complementary", { name: "AI summary" });
      await button(panel, "Insert as callout at the top").waitFor();
    },
  },
  {
    id: "ai-summary-view",
    group: "Databases",
    title: "AI summary of a view's records",
    covers: ["components/ai-summary.tsx"],
    steps: async (page, ctx) => {
      const db = await feedback(ctx);
      await answers(
        page,
        "**/api/ai/summarize",
        "## Summary\n\nThree of four customers are satisfied; the average rating is 3.5. Delivery and communication are praised, one batch of the dark roast is not.\n\n## Key points\n\n- **Harbour Hotel** would like a standing order\n- **Bakery Nowak** cannot read the price list on the phone\n- **Studio Lindgren** says the dark roast tastes burnt\n\n## Open tasks\n\n- Check the last batch of the dark roast\n- Send the price list as a table\n",
        { "X-Flowplan-AI-Included": "4", "X-Flowplan-AI-Total": "4", "X-Flowplan-AI-Parts": "1" },
      );
      if (ctx.phone) await asTable(page);
      await openWithAi(page, ctx, db, tableReady);
      await button(page, "Summarize with AI").first().click();
      await button(dialog(page, "Summary: Customer feedback · Table"), "Copy").waitFor();
    },
  },
  // A scan's file name as the title: "Suggest a better title?" and the
  // suggestions below it (#805).
  {
    id: "ai-title-suggest",
    group: "Documents & editor",
    title: "Suggest a title with AI",
    covers: ["components/ai-title-suggest.tsx", "components/page-chrome.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({
        title: "scan_20261012.pdf",
        html: "<p>Invoice no. 4711 of the municipal utilities of 12 October 2026: electricity for the shop in September, 184.20 euros, payable by 26 October.</p>",
      });
      await page.route("**/api/ai/titles", (route) => route.fulfill({ json: { titles: ["Electricity invoice September 2026", "Municipal utilities: invoice 4711", "Shop electricity, September"] } }));
      await openWithAi(page, ctx, id);
      await button(page, "Suggest a better title?").click();
      await dialog(page, "Suggest a title with AI").getByRole("group", { name: "Suggestions" }).waitFor();
      if (ctx.phone) await leaveField(page);
    },
  },
  // AI in databases (components/ai-database.tsx): a database from a
  // description, an AI property's settings, and filling in selected records.
  {
    id: "ai-database-create",
    group: "Dialogs",
    title: "New page: a database proposed by AI",
    covers: ["components/ai-database.tsx", "components/new-page-dialog.tsx"],
    steps: async (page, ctx) => {
      await page.route("**/api/ai/database/propose", (route) =>
        route.fulfill({
          json: {
            proposal: {
              title: "Coffee suppliers",
              fields: [
                { name: "Supplier", type: "text" },
                { name: "Country", type: "select", options: ["Colombia", "Ethiopia", "Brazil"] },
                { name: "Price per kilo", type: "number" },
                { name: "Certificates", type: "multiselect", options: ["Organic", "Fairtrade"] },
                { name: "Last order", type: "date" },
              ],
              rows: [
                { Supplier: "Finca El Roble", Country: "Colombia", "Price per kilo": 9.4, Certificates: ["Organic", "Fairtrade"], "Last order": "2026-09-21" },
                { Supplier: "Yirga Growers", Country: "Ethiopia", "Price per kilo": 11.2, Certificates: ["Organic"], "Last order": "2026-08-30" },
              ],
            },
          },
        }),
      );
      await openWithAi(page, ctx, await ctx.fixture({ title: "Purchasing", html: "<p>Who we buy from.</p>" }));
      await page.evaluate(() => {
        location.hash = "new";
      });
      await waitDialog(page, "New page");
      const create = dialog(page, "New page");
      await create.getByRole("radio", { name: /^Database/ }).click();
      await create.getByRole("radiogroup", { name: "How to create?" }).getByText("Create with AI", { exact: true }).click();
      await create.getByLabel("Describe the database").fill("Our coffee suppliers with country, price per kilo, certificates and the last order");
      await button(create, "Create proposal").click();
      const proposal = create.getByRole("group", { name: "Review proposal" });
      await proposal.waitFor();
      await proposal.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
    },
  },
  {
    id: "ai-database-property",
    group: "Databases",
    title: "Property settings (AI property)",
    covers: ["components/ai-database.tsx"],
    steps: async (page, ctx) => {
      const db = await feedback(ctx);
      if (ctx.phone) await asTable(page);
      await openWithAi(page, ctx, db, tableReady);
      await page.locator(".data-table th").getByRole("button", { name: "In one sentence" }).click();
      await button(dialog(page, "Edit property"), "Fill in for all").waitFor();
      await leaveField(page);
    },
  },
  {
    id: "ai-database-fill",
    group: "Databases",
    title: "Fill in selected records with AI",
    covers: ["components/ai-database.tsx"],
    steps: async (page, ctx) => {
      const db = await feedback(ctx);
      if (ctx.phone) await asTable(page);
      await openWithAi(page, ctx, db, tableReady);
      for (const i of [0, 1, 3]) await page.locator(".data-table tbody tr[data-row-id]").nth(i).getByRole("checkbox").first().check();
      await button(page.locator(".bulk-toolbar"), "Fill in with AI").click();
      const fill = dialog(page, "Fill in with AI");
      await fill.getByLabel(/^Property/).selectOption({ label: "Topic" });
    },
  },
  // A dashboard from a description (#1277): the proposed tiles over the
  // seed's tickets, with a wish that could not be read.
  {
    id: "dashboard-ai",
    group: "Dialogs",
    title: "Dashboard: tiles proposed by AI",
    covers: ["components/dashboard-ai.tsx"],
    steps: async (page, ctx) => {
      const source = ctx.ids.ticketsId;
      const { database } = await (await ctx.api.get(`/api/pages/${source}`)).json();
      const view = database.views[0].id as string;
      const tile = (n: number, rest: Record<string, unknown>) => ({ id: `t${n}`, ...rest });
      await page.route("**/api/ai/dashboard/propose", (route) =>
        route.fulfill({
          json: {
            title: "Service desk",
            explanation: "How much is open, who works on it and what is due next.",
            tiles: [
              tile(1, { type: "number", title: "Open tickets", size: "small", source, view, aggregate: "count", field: "", target: 10 }),
              tile(2, { type: "chart", title: "Tickets by status", size: "medium", source, view, kind: "donut", xField: "status", aggregate: "count", yField: "" }),
              tile(3, { type: "tasks", title: "Due today", size: "small" }),
              tile(4, { type: "chart", title: "Tickets per agent", size: "medium", source, view, kind: "horizontal", xField: "who", aggregate: "count", yField: "" }),
              tile(5, { type: "view", title: "All tickets", size: "medium", source, view, interactive: false }),
            ],
            dropped: [{ type: "chart", title: "Hours per customer", reason: "source" }],
            repaired: [],
            kept: 0,
          },
        }),
      );
      const id = await ctx.fixture({ kind: "dashboard", title: "Service desk" });
      await openWithAi(page, ctx, id, (p) => p.locator(".dashboard-empty").waitFor({ timeout: 20_000 }));
      await button(page, "Create with AI").click();
      const ask = dialog(page, "Create with AI");
      await ask.getByLabel("What should the dashboard show?").fill("Service desk: open tickets, tickets by status and per agent, and what is due today");
      await button(ask, "Propose").click();
      await ask.getByRole("region", { name: "Proposal" }).waitFor();
    },
  },
  // Flashcards with AI (components/study/ai-cards.tsx): the source – here
  // the selected paragraph – and the proposed cards to check.
  {
    id: "study-ai-cards",
    group: "Dialogs",
    title: "Flashcards with AI: source and card types",
    covers: ["components/study/ai-cards.tsx"],
    steps: async (page, ctx) => {
      const cells = await deck(ctx, "Biology: the cell", CELL_CARDS);
      const id = await ctx.fixture({ title: "Chapter 3: the cell", html: CELL_HTML });
      await page.route("**/api/ai/flashcards/propose", (route) => route.fulfill({ json: { cards: [], parts: 1, chars: 196, tokens: 1240, title: "Chapter 3: the cell", deck: null } }));
      await openWithAi(page, ctx, id);
      await editor(page).locator("p").first().click({ clickCount: 3 });
      await page.locator(".text-menu").getByRole("menuitem", { name: "Create flashcards" }).click();
      const cards = dialog(page, "Create flashcards with AI");
      await cards.getByLabel(/^Deck/).selectOption(cells);
      await cards.getByLabel("Focus (optional)").fill("Only terms and what they do");
      await cards.locator(".study-ai-estimate").waitFor();
      await leaveField(page);
      await cards.getByRole("group", { name: "Source" }).evaluate((el) => el.scrollIntoView({ block: "center" }));
    },
  },
  {
    id: "study-ai-review",
    group: "Dialogs",
    title: "Flashcards with AI: the proposed cards",
    covers: ["components/study/ai-cards.tsx"],
    steps: async (page, ctx) => {
      const db = await deck(ctx, "Biology: the cell", CELL_CARDS);
      const source = "What is inside a cell";
      await page.route("**/api/ai/flashcards/propose", (route) =>
        route.fulfill({
          json: {
            parts: 1,
            chars: 196,
            tokens: 1240,
            title: "Pasted text",
            deck: { id: db, title: "Biology: the cell" },
            cards: [
              { id: "c1", type: "basic", front: "Which molecule stores the energy a cell runs on?", back: "ATP", source },
              { id: "c2", type: "cloze", front: "Ribosomes build proteins from {{c1::amino acids}}.", back: "", source },
              { id: "c3", type: "choice", front: "What decides which proteins are made?", back: "The nucleus", choices: ["The membrane", "The ribosomes", "The mitochondria"], source },
              { id: "c4", type: "basic", front: "Where is ATP made?", back: "In the mitochondria", source, duplicate: true },
              { id: "c5", type: "basic", front: "Does the membrane let water through?", back: "Yes", source: "How things get in and out", yesNo: true },
            ],
          },
        }),
      );
      await openWithAi(page, ctx, db, deckReady);
      await button(page.locator(".study-deck"), "Create with AI").click();
      const cards = dialog(page, "Create flashcards with AI");
      await cards.getByText("Paste text", { exact: true }).click();
      await cards.getByLabel("Text", { exact: true }).fill("Mitochondria turn sugar and oxygen into ATP, the energy the cell runs on.");
      await button(cards, "Propose cards").click();
      await cards.getByRole("list", { name: "Proposed cards" }).waitFor();
    },
  },
  // Custom study (#814, components/study/custom-study.tsx): the choice of a
  // session, and a practice session, which changes nothing.
  {
    id: "study-custom",
    group: "Dialogs",
    title: "Flashcards: custom study",
    covers: ["components/study/custom-study.tsx"],
    steps: async (page, ctx) => {
      await noRelatedPages(page);
      await ctx.open(`#page=${await deck(ctx, "Biology: the cell", CELL_CARDS)}`);
      await deckReady(page);
      await button(page, "Custom study").click();
      const custom = dialog(page, "Custom study");
      await custom.getByRole("radio", { name: /^Review ahead/ }).check();
      await custom.getByLabel("Due in the next … days").fill("7");
      await leaveField(page);
    },
  },
  {
    id: "study-custom-session",
    group: "Databases",
    title: "Flashcards: custom study, practice only",
    covers: ["components/study/custom-study.tsx"],
    steps: async (page, ctx) => {
      await noRelatedPages(page);
      await ctx.open(`#page=${await deck(ctx, "Biology: the cell", CELL_CARDS)}`);
      await deckReady(page);
      await button(page, "Custom study").click();
      const custom = dialog(page, "Custom study");
      await custom.getByRole("radio", { name: /^Preview new cards/ }).check();
      await button(custom, "Start session").click();
      const session = dialog(page, /^Study: /);
      await button(session, /^Show answer/).click();
      await page.locator(".study-ratings").waitFor();
    },
  },
  // What a table's column adds up to: "Calculate" in its footer.
  {
    id: "calculation-editor",
    group: "Databases",
    title: "Calculation of a column",
    covers: ["components/calculation-editor.tsx"],
    steps: async (page, ctx) => {
      const db = await databaseWith(
        ctx,
        "Shop fitting",
        [
          { id: "title", name: "Item", type: "text" },
          { id: "cost", name: "Cost", type: "number", format: "eur" },
          { id: "status", name: "Status", type: "select", options: ["Quote", "Ordered", "Paid"], optionColors: { Quote: "yellow", Ordered: "blue", Paid: "green" } },
        ],
        [
          { title: "Counter with glass front", cost: 3200, status: "Ordered" },
          { title: "Shelves, oak", cost: 1450, status: "Paid" },
          { title: "Lighting", cost: 980, status: "Quote" },
          { title: "Sign above the door", cost: 640, status: "Quote" },
        ],
      );
      if (ctx.phone) await asTable(page);
      await noRelatedPages(page);
      await ctx.open(`#page=${db}`);
      await tableReady(page);
      await page.locator(".column-calculations").getByRole("button", { name: /^Cost: / }).click();
      const calculation = dialog(page, "Calculation: Cost");
      await calculation.getByLabel("Column calculation").selectOption("average");
    },
  },
  // Focus mode with a goal of words: the bar says how far one is.
  {
    id: "focus-bar",
    group: "Documents & editor",
    title: "Focus mode: words towards a goal",
    covers: ["components/focus-bar.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({
        title: "Why we roast slowly",
        html: "<p>Most coffee in the supermarket is roasted in ninety seconds. Ours takes a quarter of an hour, in a drum that was built in 1962 and has to be listened to more than looked at.</p><p>The beans crack twice. The first crack sounds like popcorn a room away; the second is quieter, closer to paper being crumpled. Between the two lie about three minutes, and in these three minutes everything is decided.</p><p>Whoever stops early keeps the fruit and the acidity. Whoever waits gets chocolate, then smoke, then nothing at all.</p>",
      });
      await noRelatedPages(page);
      await ctx.open(`#page=${id}`);
      await documentReady(page);
      await page.keyboard.press("ControlOrMeta+k");
      await page.getByLabel("Search or command").fill("Focus mode");
      await dialog(page, "Quick search").getByRole("option", { name: /^Focus mode/ }).first().click();
      const bar = page.getByRole("status", { name: "Focus mode" });
      await bar.getByLabel("Word goal").fill("150");
      // The last sentence is written in focus mode: "+7 in this session".
      await editor(page).locator("p").last().click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.type(" We stop just before the second crack.");
      await bar.getByText("98", { exact: true }).waitFor();
      if (ctx.phone) await leaveField(page);
    },
  },
  // A status badge in the text (#807): its words and its colour.
  {
    id: "status-badge",
    group: "Documents & editor",
    title: "Status badge: text and colour",
    covers: ["components/status-badge-popover.tsx"],
    steps: async (page, ctx) => {
      const id = await ctx.fixture({
        title: "Opening on 1 March",
        html: '<ul><li><p>Rental contract <span data-status-badge="green">Signed</span></p></li><li><p>Sign above the door <span data-status-badge="yellow">Waiting for a quote</span></p></li><li><p>Coffee machine <span data-status-badge="blue">Ordered</span></p></li></ul><p>The next meeting is on Friday at nine, in the empty shop.</p>',
      });
      await noRelatedPages(page);
      await ctx.open(`#page=${id}`);
      await documentReady(page);
      await editor(page).getByRole("button", { name: "Waiting for a quote" }).click();
      await dialog(page, "Edit status").waitFor();
    },
  },
];
