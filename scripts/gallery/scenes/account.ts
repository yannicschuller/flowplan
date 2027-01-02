import type { Page } from "@playwright/test";
import { settingsHash } from "../../../lib/settings-sections";
import { button, dialog, editor, menu, waitDialog } from "../helpers";
import type { Scene, SceneContext } from "../types";

// Account, groups, sharing and what surrounds a workspace.
// A part of SCENES (scripts/gallery/scenes.ts), written the same way.

// Scenes that go through several parts of the app, each loading on demand: on
// a busy machine one alone takes longer than a step otherwise may (10 s). The
// limits only end what hangs, nothing waits for them.
const MANY_STEPS = 120_000;
const patient = (page: Page) => page.setDefaultTimeout(60_000);
// The pointer still stands where it clicked last and marks what is there now.
const pointerAway = (page: Page) => page.mouse.move(5, 5);
// Out of the field: on phones a focused one keeps the room of the keyboard and
// shows the button that hides it, but the browser here has no keyboard.
const leaveField = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
// No "Related pages" below a database: they would be the same one of the other
// variants, and more of them with every run.
const noRelatedPages = (page: Page) => page.route("**/api/related?*", (route) => route.fulfill({ json: { items: [], semantic: false } }));

// This browser's bootstrap changed (the account and its workspace are shared
// by every scene), then `hash` opened. The first bootstrap comes with the
// page (rendered on the server); the start page loads it again, through this
// route. Without what other scenes made under "Sandbox": the sidebar unfolds
// that for a page made by ctx.fixture, a row for each of them.
type Boot = Record<string, unknown> & { pages: { id: string; parent_id: string | null }[]; user: { id: string }; workspace: Record<string, unknown>; workspaces: Record<string, unknown>[]; members: Record<string, unknown>[] };
async function withBoot(page: Page, ctx: SceneContext, hash: string, patch: (boot: Boot) => Record<string, unknown> = () => ({})) {
  patient(page);
  await page.route(
    (url) => url.pathname === "/api/bootstrap",
    async (route) => {
      const headers = { ...route.request().headers() };
      delete headers["if-none-match"];
      // The whole page list, not what changed in it (lib/page-list.ts).
      const response = await route.fetch({ url: route.request().url().replace("&pages=slim", ""), headers });
      if (!response.ok()) return route.fulfill({ response });
      const boot = (await response.json()) as Boot;
      const parents = new Map(boot.pages.map((p) => [p.id, p.parent_id]));
      const ofAnother = (id: string) => {
        if (hash === `page=${id}`) return false;
        for (let parent = parents.get(id); parent; parent = parents.get(parent)) if (parent === ctx.ids.sandboxId) return true;
        return false;
      };
      await route.fulfill({ response, json: { ...boot, pages: boot.pages.filter((p) => !ofAnother(p.id)), ...patch(boot) } });
    },
  );
  await ctx.open("#tasks");
  // Only once the app runs: as it starts, the router puts back the address
  // the page was opened with.
  await page.getByRole("heading", { name: "My tasks", exact: true }).waitFor();
  const [answer] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === "/api/bootstrap"),
    page.evaluate(() => void (location.hash = "home")),
  ]);
  await answer.finished();
  // The way back names the start page. Left before the answer is shown, the
  // app would drop it.
  await button(page, "Customize").waitFor();
  await ctx.settle();
  await page.evaluate((next) => void (location.hash = next), hash);
  await ctx.settle();
}

// Colleagues of the seeded account, in this browser only.
const person = (n: number, name: string, role: "owner" | "editor" | "viewer" = "editor", guest = 0) => ({
  id: `00000000-0000-4000-8000-0000000000${10 + n}`,
  name,
  email: `${name.split(" ")[0].toLowerCase()}@example.com`,
  disabled: 0,
  avatar: null,
  role,
  guest,
});
const TEAM = [
  person(1, "Jonas Weber", "owner"),
  person(2, "Priya Nair"),
  person(3, "Tom Becker"),
  person(4, "Sofia Rossi"),
  person(5, "Amir Haddad"),
  person(6, "Lena Fischer", "viewer"),
];
const withTeam = (boot: Boot) => ({ members: [...boot.members, ...TEAM] });

// The team's groups as the settings load them (/api/settings).
const DESIGN = "00000000-0000-4000-8000-0000000000a1",
  EDITORS = "00000000-0000-4000-8000-0000000000a2",
  ACCOUNTING = "00000000-0000-4000-8000-0000000000a3";
async function openGroups(page: Page, ctx: SceneContext) {
  const inGroup = (group: string, ...people: number[]) => people.map((n) => ({ group_id: group, user_id: TEAM[n - 1].id }));
  await page.route(
    (url) => url.pathname === "/api/settings",
    async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      await route.fulfill({
        response,
        json: {
          ...data,
          groups: [
            { id: DESIGN, name: "Design", rights: '["flowlets.create"]' },
            { id: EDITORS, name: "Handbook editors" },
            { id: ACCOUNTING, name: "Accounting" },
          ],
          groupMembers: [...inGroup(DESIGN, 2, 4), ...inGroup(EDITORS, 1, 2, 3, 5), ...inGroup(ACCOUNTING, 6)],
          grants: [{ resource_id: ctx.ids.spaceId, user_id: "", group_id: EDITORS, role: "editor" }, { resource_id: ctx.ids.spaceId, user_id: "", group_id: ACCOUNTING, role: "viewer" }],
        },
      });
    },
  );
  await page.route("**/api/ai/admin/rule?scope=group*", async (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("scope", "role");
    url.searchParams.set("target", "guest");
    const response = await route.fetch({ url: url.toString() });
    await route.fulfill({ response });
  });
  await withBoot(page, ctx, settingsHash({ area: "settings", section: "groups" }), withTeam);
  await button(page, "Manage members of Design").waitFor();
}

// The app hint of a phone in the browser (components/app-promo.tsx), which
// asks the browser what it runs on. It comes over whatever is open: here a
// page of the seed, as the start page lists what other scenes just made.
async function phoneBrowser(page: Page, userAgent: string) {
  patient(page);
  await page.addInitScript((agent) => Object.defineProperty(navigator, "userAgent", { get: () => agent }), userAgent);
}

// A database of its own with a calendar of October 2026 (the gallery's day is
// the 15th).
async function eventCalendar(ctx: SceneContext, title: string) {
  const db = await ctx.fixture({ kind: "database", title });
  const { database } = await (await ctx.api.get(`/api/pages/${db}`)).json();
  await ctx.command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Event", type: "text" },
      { id: "start", name: "Start", type: "date" },
      { id: "end", name: "End", type: "date" },
    ],
    views: [{ id: "calendar", name: "Calendar", type: "calendar", filters: [], sorts: [], default: true, dateField: "start", endDateField: "end" }],
  });
  for (const [name, start, end] of [
    ["Team breakfast", "2026-10-02", ""],
    ["Autumn fair", "2026-10-08", "2026-10-10"],
    ["Open day", "2026-10-15", ""],
    ["Pottery course", "2026-10-20", ""],
    ["Reading with Ada Byron", "2026-10-22", ""],
    ["Flea market", "2026-10-24", "2026-10-25"],
  ])
    await ctx.command({ action: "row.create", pageId: db, cells: { title: name, start, ...(end ? { end } : {}) } });
  return db;
}
// Its "Subscribe" dialog; the links and the password are made up, so they are
// the same in every picture.
async function calendarSubscribe(page: Page, ctx: SceneContext) {
  const db = await eventCalendar(ctx, "Events");
  await page.route("**/api/command", async (route) => {
    const action = (route.request().postDataJSON() as { action?: string } | null)?.action;
    const base = "https://flowplan.example.com";
    if (action === "calendar.feed") return route.fulfill({ json: { url: `${base}/api/calendar-feed/only-an-example-7f3k9q2m.ics` } });
    if (action === "calendar.caldav") return route.fulfill({ json: { server: `${base}/caldav/`, calendar: `${base}/caldav/calendars/events/`, username: "mara@example.test", password: "only-an-example-4821" } });
    return route.fallback();
  });
  await noRelatedPages(page);
  await withBoot(page, ctx, `page=${db}`);
  // Folded into the calendar's options on a phone.
  if (ctx.phone) await button(page, "Calendar options").click();
  await button(page, "Subscribe").click();
  const sheet = dialog(page, "Subscribe to calendar");
  await sheet.waitFor();
  return sheet;
}

// "Sort the inbox" (components/inbox-sort.tsx) over a database of its own that
// is the person's capture inbox in this browser only; what is in it, where it
// may go and what the AI proposes are answered here.
async function sortInbox(page: Page, ctx: SceneContext) {
  const db = await ctx.fixture({ kind: "database", title: "Inbox" });
  const notes = [
    ["electricity bill october", "city power sent the bill, 84.20 euro, pay by friday, put it with the other invoices"],
    ["Idea for the start page", "A photo of the workshop at the top instead of the drawing"],
    ["Call the printer about the flyers", ""],
    ["Book the train to Leipzig", "Before the end of the month, the saver fares are nearly gone"],
  ] as const;
  const rows: string[] = [];
  for (const [title] of notes) rows.push((await ctx.command({ action: "row.create", pageId: db, cells: { title } })).id as string);
  const space = "space:00000000-0000-4000-8000-0000000000b0",
    invoices = "page:00000000-0000-4000-8000-0000000000b1",
    website = "page:00000000-0000-4000-8000-0000000000b2",
    travel = "page:00000000-0000-4000-8000-0000000000b3";
  await page.route("**/api/capture/sort?*", (route) =>
    route.fulfill({
      json: {
        inbox: { id: db, title: "Inbox", workspaceId: ctx.ids.workspaceId },
        total: notes.length,
        items: notes.map(([title, preview], i) => ({
          rowId: rows[i],
          version: 1,
          title,
          preview,
          files: i ? [] : [{ id: "f1", name: "voice-note.m4a", kind: "audio" }, { id: "f2", name: "bill-october.pdf", kind: "file" }],
          createdAt: "2026-10-15T06:40:00.000Z",
          suggestion: null,
        })),
        destinations: [
          { value: space, label: "Teamspace", path: [], level: 0, kind: "space" },
          { value: invoices, label: "Invoices", path: ["Teamspace", "Finance"], level: 2, kind: "database" },
          { value: website, label: "Website ideas", path: ["Teamspace"], level: 1, kind: "page" },
          { value: travel, label: "Business trips", path: ["Teamspace"], level: 1, kind: "database" },
        ],
        rules: [
          { id: "r1", field: "any", contains: "invoice, receipt, bill", target: invoices },
          { id: "r2", field: "title", contains: "start page, website", target: website },
          { id: "r3", field: "content", contains: "train, hotel, saver fare", target: travel },
        ],
        titleText: true,
        ai: true,
      },
    }),
  );
  await page.route("**/api/ai/inbox/suggest", (route) =>
    route.fulfill({
      json: {
        suggestion: {
          target: invoices,
          title: "Electricity bill, October 2026",
          content: "City Power sent the bill for October: €84.20. Pay by Friday and file it with the other invoices.",
        },
      },
    }),
  );
  await noRelatedPages(page);
  await withBoot(page, ctx, `page=${db}`, () => ({ captureInbox: { pageId: db, unsorted: notes.length } }));
  await button(page, "Sort the inbox").click();
  const sheet = dialog(page, "Sort the inbox");
  await sheet.getByText("Use the new title").waitFor();
  return sheet;
}

// Two ways in – a password and two connected identities – and what a step is
// confirmed with, instead of the seeded account's.
async function openSignInMethods(page: Page, ctx: SceneContext) {
  patient(page);
  await page.route("**/api/auth/sign-in-methods", (route) =>
    route.fulfill({
      json: {
        local: true,
        password: true,
        ldap: false,
        identities: 2,
        passkeys: 1,
        totp: true,
        ssoConfigured: true,
        ssoOnly: false,
        linkedSsoOnly: false,
        list: [
          { id: "i1", issuer: "https://login.example.com", provider: "login.example.com", email: "mara.lindqvist@example.com", createdAt: Date.UTC(2026, 2, 3, 9), lastUsedAt: Date.UTC(2026, 9, 14, 7) },
          { id: "i2", issuer: "https://id.partner.example", provider: "id.partner.example", email: "m.lindqvist@partner.example", createdAt: Date.UTC(2026, 7, 20, 9), lastUsedAt: null },
        ],
        confirm: { password: true, code: true, passkey: true, recent: false, recentOk: false },
      },
    }),
  );
  await ctx.open(settingsHash({ area: "settings", section: "account", anchor: "sign-in-methods" }));
  const group = page.locator("#sign-in-methods");
  await group.getByRole("list", { name: "Connected SSO identities" }).waitFor();
  // The row above comes with an answer of its own and moves the rest down.
  await page.locator("#email").waitFor();
  await ctx.settle();
  await group.evaluate((part) => part.scrollIntoView({ block: "start" }));
  return group;
}

// The inactivity message as if the instance sent e-mail: one workspace with a
// message that is on, one without; its form opened.
const NOTE = `Dear Eva,

if you read this, I have not been in touch for a while. The folder "Household" in the grey cabinet says where everything is: insurance, the bank and the keys to the garden house.

Ask Jonas for the data in Flowplan, he can open it.`;
async function editInactivityMessage(page: Page, ctx: SceneContext) {
  patient(page);
  const day = 86_400_000,
    now = Date.UTC(2026, 9, 15, 7, 30);
  await page.route("**/api/deadman", (route) =>
    route.fulfill({
      json: {
        available: true,
        mail: true,
        enabled: true,
        forcedOff: false,
        emergency: true,
        trustedContacts: 2,
        workspaces: [
          {
            workspaceId: ctx.ids.workspaceId,
            name: "My workspace",
            icon: "F",
            switch: { id: "s1", state: "armed", periodDays: 90, note: NOTE, recipients: ["eva@example.com", "jonas@example.com"], source: "account", grantEmergency: true, lastCheckin: now, nextWarningAt: now + 83 * day, fireAt: now + 90 * day, firedAt: null, firedTo: [] },
          },
          { workspaceId: "00000000-0000-4000-8000-0000000000c1", name: "Garden club", icon: "G", switch: null },
        ],
      },
    }),
  );
  // The preview comes from the server, which writes its address (and port) into it.
  await page.route("**/api/command", async (route) => {
    if ((route.request().postDataJSON() as { action?: string } | null)?.action !== "deadman.preview") return route.fallback();
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replaceAll(new URL(ctx.origin).host, "flowplan.example.com") });
  });
  await ctx.open(settingsHash({ area: "settings", section: "account", anchor: "deadman" }));
  const group = page.locator("#deadman");
  await button(group, "Edit").click();
  await group.getByLabel("Note").waitFor();
  await ctx.settle();
  return group;
}

// The workspace's danger zone, the last section of its settings.
async function openDangerZone(page: Page, ctx: SceneContext, patch: (boot: Boot) => Record<string, unknown>) {
  await withBoot(page, ctx, settingsHash({ area: "settings", section: "workspace", anchor: "danger" }), patch);
  // The section above comes with an answer of its own and moves it down.
  await button(page, "Create address").waitFor();
  await ctx.settle();
  await page.locator("#danger").evaluate((zone) => zone.scrollIntoView({ block: "end" }));
}

export const accountScenes: Scene[] = [
  // The hint that Flowplan is an app too, once per phone in the browser.
  {
    id: "app-promo-ios",
    group: "Mobile-only",
    title: "Hint in the iPhone's browser: Flowplan is an app, too",
    devices: ["phone"],
    covers: ["components/app-promo.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await phoneBrowser(page, "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1");
      await ctx.open(`#page=${ctx.ids.documentId}`);
      await waitDialog(page, "Flowplan is an app, too");
    },
  },
  {
    id: "app-promo-android",
    group: "Mobile-only",
    title: "Hint in an Android phone's browser: Flowplan is an app, too",
    devices: ["phone"],
    covers: ["components/app-promo.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await phoneBrowser(page, "Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36");
      await ctx.open(`#page=${ctx.ids.documentId}`);
      await waitDialog(page, "Flowplan is an app, too");
    },
  },
  // A calendar view as a subscription, its link just made.
  {
    id: "calendar-subscribe",
    group: "Databases",
    title: "Subscribe to a calendar: the link",
    covers: ["components/calendar-subscribe.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const sheet = await calendarSubscribe(page, ctx);
      await button(sheet, "Create link").click();
      await sheet.getByLabel("Subscription link", { exact: true }).waitFor();
      await pointerAway(page);
    },
  },
  // Below it the sync in both directions, with its access just set up.
  {
    id: "calendar-subscribe-caldav",
    group: "Databases",
    title: "Subscribe to a calendar: sync both ways (CalDAV)",
    covers: ["components/calendar-subscribe.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const sheet = await calendarSubscribe(page, ctx);
      await button(sheet, "Set up access").click();
      await sheet.getByLabel("Username").waitFor();
      await sheet.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await pointerAway(page);
    },
  },
  {
    id: "inactivity-message",
    group: "Settings",
    title: "Account & security: inactivity message, its form",
    covers: ["components/dead-man-switch.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      // A window as high as the form, down to its buttons.
      await page.setViewportSize(ctx.phone ? { width: 390, height: 1900 } : { width: 1440, height: 1240 });
      const group = await editInactivityMessage(page, ctx);
      await group.evaluate((part) => part.scrollIntoView({ block: "start" }));
      await pointerAway(page);
    },
  },
  {
    id: "inactivity-message-preview",
    group: "Settings",
    title: "Inactivity message: preview of the e-mail",
    covers: ["components/dead-man-switch.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const group = await editInactivityMessage(page, ctx);
      await button(group, "Preview the e-mail").click();
      await dialog(page, "Preview of the e-mail").getByText("A message from Mara Lindqvist").waitFor();
    },
  },
  // One note of the capture inbox at a time: where it may go, and a better
  // title and text from the AI beside the old ones.
  {
    id: "inbox-sort",
    group: "Dialogs",
    title: "Sort the inbox: a note with the AI's proposal",
    covers: ["components/inbox-sort.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const sheet = await sortInbox(page, ctx);
      await sheet.getByLabel("Use the new title").check();
    },
  },
  {
    id: "inbox-sort-rules",
    group: "Dialogs",
    title: "Sort the inbox: the rules",
    covers: ["components/inbox-sort.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const sheet = await sortInbox(page, ctx);
      await button(sheet, "Rules").click();
      await sheet.getByRole("region", { name: "Rules" }).waitFor();
      await pointerAway(page);
    },
  },
  // An owner corrects a colleague's display name.
  {
    id: "member-rename",
    group: "Dialogs",
    title: "Members: change a colleague's name",
    covers: ["components/member-rename.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await withBoot(page, ctx, settingsHash({ area: "settings", section: "members" }), withTeam);
      await page.getByRole("button", { name: /^Change name Lena Fischer/ }).click();
      const sheet = dialog(page, "Change Lena Fischer's name");
      await sheet.getByLabel("Display name").fill("Lena Fischer-Holm");
      if (ctx.phone) await leaveField(page);
    },
  },
  // A calendar behind a link that may edit: moving an entry without dragging.
  {
    id: "public-calendar-move",
    group: "Public",
    title: "Shared calendar: move an entry",
    signedOut: true,
    covers: ["components/public-calendar-grid.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      patient(page);
      const db = await eventCalendar(ctx, "Community centre");
      const { token } = await ctx.command({ action: "share.create", pageId: db, role: "editor", includeChildren: false, name: "Volunteers" });
      await ctx.open(`/share/${token}?view=calendar&month=2026-10`);
      // Marked in the browser: from then on the buttons answer.
      await page.locator('.public-calendar-day[aria-current="date"]').waitFor();
      await button(page, "Move Pottery course").click();
      const form = dialog(page, "Move Pottery course");
      await form.getByLabel("New start").fill("2026-10-27");
      await leaveField(page);
      await pointerAway(page);
      await form.scrollIntoViewIfNeeded();
    },
  },
  {
    id: "settings-groups-filled",
    group: "Settings",
    title: "Groups & permissions with three groups",
    covers: ["components/settings/user/groups.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await openGroups(page, ctx);
    },
  },
  {
    id: "group-members",
    group: "Dialogs",
    title: "Group: its members",
    covers: ["components/settings/user/groups.tsx", "components/settings/user/group-edit.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await openGroups(page, ctx);
      await button(page, "Manage members of Design").click();
      await dialog(page, "Design").getByRole("list", { name: "Members of the group" }).waitFor();
    },
  },
  // Switching the library on asks what to hide with it; nothing is saved.
  {
    id: "workspace-library",
    group: "Dialogs",
    title: "Workspace as library: what to hide",
    covers: ["components/settings/user/workspace-library.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      patient(page);
      await ctx.open(settingsHash({ area: "settings", section: "workspace", anchor: "library" }));
      await page.getByRole("switch", { name: "Workspace as library" }).click();
      await waitDialog(page, "Workspace as library");
    },
  },
  {
    id: "sign-in-methods",
    group: "Settings",
    title: "Account & security: sign-in methods with SSO connected",
    covers: ["components/sign-in-methods.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await openSignInMethods(page, ctx);
    },
  },
  {
    id: "sign-in-methods-confirm",
    group: "Dialogs",
    title: "Remove the password: confirm it once more",
    covers: ["components/sign-in-methods.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      const group = await openSignInMethods(page, ctx);
      await button(group, "Remove password …").click();
      const sheet = dialog(page, "Remove password?");
      await sheet.getByLabel("Current password").waitFor();
      if (ctx.phone) await leaveField(page);
    },
  },
  {
    id: "subspace-create",
    group: "Dialogs",
    title: "Add a sub-space",
    covers: ["components/subspace-create.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      patient(page);
      await ctx.open(`#page=${ctx.ids.documentId}`);
      // The sidebar comes with the page, the editor with the running app: a
      // click before that is lost.
      await editor(page).waitFor();
      if (ctx.phone) await page.locator(".mobile-tab-bar, .topbar").getByRole("button", { name: "Open navigation", exact: true }).first().click();
      await button(page, "Manage space Teamspace").click();
      await menu(page).getByRole("menuitem", { name: "Add sub-space" }).click();
      const sheet = dialog(page, "Add sub-space");
      await sheet.getByLabel("Name", { exact: true }).fill("Onboarding");
      await sheet.getByRole("radio", { name: /^Separate access/ }).check();
    },
  },
  // Leaving hands one's own spaces over to another owner.
  {
    id: "workspace-leave",
    group: "Dialogs",
    title: "Leave a workspace",
    covers: ["components/workspace-lifecycle.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await openDangerZone(page, ctx, withTeam);
      await button(page, "Leave workspace …").click();
      await dialog(page, "Leave workspace").getByLabel("Workspace name to confirm").fill("My workspace");
      if (ctx.phone) await leaveField(page);
    },
  },
  {
    id: "workspace-delete",
    group: "Dialogs",
    title: "Delete a workspace",
    covers: ["components/workspace-lifecycle.tsx"],
    timeout: MANY_STEPS,
    steps: async (page, ctx) => {
      await openDangerZone(page, ctx, (boot) => ({
        workspaces: [...boot.workspaces, { ...boot.workspace, id: "00000000-0000-4000-8000-0000000000c1", name: "Garden club", icon: "G" }],
      }));
      await button(page, "Delete workspace …").click();
      await dialog(page, "Delete workspace permanently").getByLabel("Workspace name to confirm").fill("My workspace");
      if (ctx.phone) await leaveField(page);
    },
  },
];
