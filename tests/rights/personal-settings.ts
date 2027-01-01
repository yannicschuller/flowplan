// What a person keeps for themselves: display settings, notifications, start
// page, theme, shortcuts. Everybody changes their own, nobody names another
// person in it; what lies in a workspace is for its members.
import { EDITORS, EVERYONE, MEMBERS, type Area, type Case } from "./matrix";
import { extend, owner, workspace } from "./world";
const { id, run } = await import("../../lib/db");
const { defaultToolbarLayout } = await import("../../lib/toolbar-layout");
const { defaultLayout, makeWidget } = await import("../../lib/home-layout-schema");
const { BUILTIN_THEMES } = await import("../../lib/ui-theme");

// Everybody's own setting: nothing but its value goes in.
const own = (body: Record<string, unknown> = {}): Case => ({ as: EVERYONE, body: () => body });
// The person's own in this workspace; guests are members of it.
const here = (body: Record<string, unknown>): Case => ({ as: MEMBERS, body: () => ({ workspaceId: workspace, ...body }) });

const notify = async (userId: string, body: string) => {
  const nid = id();
  await run("INSERT INTO notifications(id,user_id,body,kind) VALUES(?,?,?,'comment')", nid, userId, body);
  return nid;
};
// A notification and themes of the owner, the workspace and the instance.
const theme = (name: string) => ({ ...BUILTIN_THEMES[1].theme!, name: { de: name, en: name } });
const themed = async (scope: "user" | "workspace" | "instance", name: string) => {
  const tid = id();
  await run(
    "INSERT INTO ui_themes(id,scope,workspace_id,user_id,data,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,1,1)",
    tid, scope, scope === "workspace" ? workspace : null, scope === "user" ? owner.id : null, JSON.stringify(theme(name)), owner.id,
  );
  return tid;
};
await extend(async (side) => ({ notification: await notify(owner.id, `${side.word} notification`) }));
const ownersTheme = await themed("user", "SECRET theme");
const workspaceTheme = await themed("workspace", "Workspace theme");
const instanceTheme = await themed("instance", "Instance theme");

const layout = { ...defaultLayout(), widgets: [makeWidget("notes", "pad"), makeWidget("myActivity", "act")] };
// Whoever asks has a start page of their own with these widgets.
const withLayout = async (_: unknown, me: { id: string }) =>
  await run("INSERT INTO home_layouts(user_id,workspace_id,layout,updated_at) VALUES(?,?,?,1)", me.id, workspace, JSON.stringify(layout));
const withChecklist = async (_: unknown, me: { id: string }) =>
  await run("INSERT INTO getting_started(user_id,workspace_id,started_at,done) VALUES(?,?,1,'{}')", me.id, workspace);
// `mine`: made for whoever asks, just before.
let mine = "";
const withNotification = async (_: unknown, me: { id: string }) => void (mine = await notify(me.id, "Mine"));

// Tab sets (#1961): Home and a page, as the tab bar sends them.
const tabsOf = (page: string) => ({ v: 1, focused: 0, frames: [{ active: 0, tabs: ["home", `page=${page}`].map((place) => ({ stack: [place], index: 0 })) }] });
const withTabSet = (whose?: { id: string }) => async (_: unknown, me: { id: string }) => {
  mine = id();
  await run("INSERT INTO tab_sets(id,user_id,workspace_id,name,layout,created_at,updated_at) VALUES(?,?,?,'SECRET set',?,1,1)", mine, (whose ?? me).id, workspace, JSON.stringify(tabsOf(id())));
};

export const settings: Area = {
  "profile.onboarded": own(),
  "profile.plainLook": own({ plain: true }),
  "profile.personalLook": own({ look: { accent: "#3b82f6" } }),
  "profile.font": own({ font: null }),
  "profile.textSize": own({ textSize: "large" }),
  "profile.sidebarTools": own({ hide: [] }),
  "profile.textMenu": own({ textMenu: "always" }),
  "profile.pageIcon": own({ pageIcon: "above" }),
  "profile.externalLinkIcon": own({ externalLinkIcon: false }),
  "profile.vocabularyMarks": own({ vocabularyMarks: false }),
  "profile.discoveryPanels": own({ discoveryPanels: null }),
  "profile.discoveryLists": own({ discoveryLists: { skipLinked: true, group: "space", spaces: [], mentions: "link", records: "bottom" } }),
  "profile.discoveryFold": own({ panel: "related", collapsed: true }),
  "profile.quoteShortcut": own({ quoteShortcut: "toggle" }),
  "profile.googleEmbedsAuto": own({ googleEmbedsAuto: true }),
  "profile.nextcloudEmbedsAuto": own({ nextcloudEmbedsAuto: true }),
  "profile.formattingToolbar": own({ formattingToolbar: "hide" }),
  "profile.toolbarLayout": own({ toolbarLayout: defaultToolbarLayout() }),
  "profile.toolbarLayoutState": own(),
  "profile.motion": own({ motion: "normal" }),
  "profile.corners": own({ corners: "medium" }),
  "profile.installHint": own({ installHint: "dismiss" }),
  "profile.fullWidthPages": own({ fullWidthPages: true }),
  "profile.commentMargin": own({ commentMargin: true }),
  "profile.subpageList": own({ subpageList: "all" }),
  "profile.pageComments": own({ pageComments: "above" }),
  "profile.strikeDoneTasks": own({ strikeDoneTasks: false }),
  "profile.whiteboardCanvas": own({ whiteboardCanvas: "dark" }),
  "profile.pageOpen": own({ pageOpen: "center" }),
  "profile.sidebarTabs": own({ sidebarTabs: false }),
  "profile.sidebarTabLayout": own({ sidebarTabLayout: { order: ["pages"], hidden: [] } }),
  // Workspaces one is not in are left out without a word.
  "profile.workspaceOrder": own({ workspaceIds: [workspace] }),
  "profile.pageMode": own({ pageMode: "edit" }),
  "profile.notificationSound": own({ notificationSound: "bell" }),
  "profile.clock": own({ clock: "12" }),
  "profile.weekNumbers": own({ weekNumbers: true }),
  "profile.postponeOptions": own({ postponeOptions: null }),
  "profile.taskDoneSound": own({ taskDoneSound: false }),
  "profile.startScreen": own({ startScreen: "capture" }),
  "profile.updateNotes": own({ level: "all" }),
  "profile.settingsLevel": own({ level: "expert" }),
  "profile.modules": own({ hidden: ["ai"] }),
  "profile.print": own({ options: null }),
  "profile.language": own({ language: "de" }),
  "profile.htmlScriptsClear": own(),
  "releaseNotes.list": own({ limit: 2 }),
  "shortcuts.save": own({ bindings: {} }),

  // Scripts of a file: whoever may read it decides for themselves. The
  // shared page of the guest has none, so guests are refused here.
  "profile.htmlScripts": [
    {
      as: ["owner", "editor", "viewer"],
      before: async (c) => await run("UPDATE files SET name=?,mime='text/html' WHERE id=?", `${c.word}.html`, c.file),
      body: (c) => ({ fileId: c.file, allow: true }),
    },
    // Taking a choice back names only one's own list.
    { name: "asked again", as: EVERYONE, body: (c) => ({ fileId: c.file, allow: false }), hidden: EVERYONE },
  ],

  "notification.reset": own(),
  "notification.email": own({ email: false }),
  "notification.weekly": own({ enabled: true, timeZone: "Europe/Berlin" }),
  "notification.prefs": [
    own({ kind: "comment", push: false }),
    // Security incidents of the instance reach administrators only.
    { name: "incidents", as: ["admin"], body: () => ({ kind: "incident", inbox: true }) },
  ],
  "notification.read": own(),
  "notification.mark": [
    { name: "one's own", as: EVERYONE, before: withNotification, body: () => ({ notificationId: mine, read: true }) },
    { name: "somebody else's", as: ["owner"], body: (c) => ({ notificationId: c.notification, read: true }) },
  ],
  "notification.delete": [
    { name: "one's own", as: EVERYONE, before: withNotification, body: () => ({ notificationId: mine }) },
    { name: "somebody else's", as: ["owner"], body: (c) => ({ notificationId: c.notification }) },
  ],
  "notification.bulk": [
    // Somebody else's among one's own: left as it is.
    { name: "one's own", as: EVERYONE, hidden: EVERYONE, before: withNotification, body: (c) => ({ notificationIds: [mine, c.notification], op: "read" }) },
    { name: "somebody else's", as: ["owner"], body: (c) => ({ notificationIds: [c.notification], op: "delete" }) },
  ],

  // A space one may write in; for everybody else it is not there.
  "profile.defaultSpace": [
    { name: "a space", as: EDITORS, body: (c) => ({ workspaceId: workspace, spaceId: c.space }) },
    { name: "automatic", as: MEMBERS, body: () => ({ workspaceId: workspace, spaceId: null }) },
  ],

  "gettingStarted.start": here({ goal: null }),
  "gettingStarted.mark": { ...here({ item: "import", done: true }), before: withChecklist },
  "gettingStarted.hide": { ...here({ hidden: true }), before: withChecklist },

  "home.save": here({ scope: "workspace", layout }),
  "home.reset": here({ scope: "personal" }),
  "home.note": { ...here({ widgetId: "pad", text: "Milk" }), before: withLayout },
  "home.config": { ...here({ widgetId: "act", config: { period: "month" } }), before: withLayout },
  // A page one may not read is left out without a word (tests/tab-sets-server.test.ts
  // looks at what is stored).
  "tabSet.create": { as: MEMBERS, hidden: MEMBERS, body: (c) => ({ workspaceId: workspace, name: "Design", layout: tabsOf(c.doc) }) },
  "tabSet.update": [
    { name: "one's own", as: MEMBERS, hidden: MEMBERS, before: withTabSet(), body: (c) => ({ id: mine, name: "New", layout: tabsOf(c.doc) }) },
    { name: "somebody's", as: ["owner"], before: withTabSet(owner), body: () => ({ id: mine, name: "New" }) },
  ],
  "tabSet.delete": [
    { name: "one's own", as: MEMBERS, before: withTabSet(), body: () => ({ id: mine }) },
    { name: "somebody's", as: ["owner"], before: withTabSet(owner), body: () => ({ id: mine }) },
  ],
  // The start page everybody of the workspace begins with.
  "home.default": { as: ["owner"], body: () => ({ workspaceId: workspace, layout }) },

  // Only which entries are folded for oneself; ids one may not see tell nothing.
  "sidebar.state": { as: MEMBERS, body: (c) => ({ workspaceId: workspace, changes: { [`p:${c.doc}`]: true } }), hidden: MEMBERS },

  "theme.list": here({}),
  "theme.choose": [
    here({ themeId: workspaceTheme }),
    { name: "somebody else's theme", as: ["owner"], body: () => ({ workspaceId: workspace, themeId: ownersTheme }) },
  ],
  "theme.save": [
    { name: "for oneself", as: MEMBERS, body: () => ({ workspaceId: workspace, scope: "user", theme: theme("Mine") }) },
    { name: "for the workspace", as: ["owner"], body: () => ({ workspaceId: workspace, scope: "workspace", theme: theme("Ours") }) },
    // The instance's administrators, in a workspace they are in or not.
    { name: "for the instance", as: ["admin"], body: () => ({ workspaceId: workspace, scope: "instance", theme: theme("All") }) },
    { name: "somebody else's theme", as: ["owner"], body: () => ({ workspaceId: workspace, id: ownersTheme, theme: theme("Changed") }) },
    { name: "the workspace's theme", as: ["owner"], body: () => ({ workspaceId: workspace, id: workspaceTheme, theme: theme("Changed") }) },
    { name: "the instance's theme", as: ["admin"], body: () => ({ workspaceId: workspace, id: instanceTheme, theme: theme("Changed") }) },
  ],
  "theme.delete": [
    { name: "somebody else's theme", as: ["owner"], body: () => ({ id: ownersTheme }) },
    { name: "the workspace's theme", as: ["owner"], body: () => ({ id: workspaceTheme }) },
    { name: "the instance's theme", as: ["admin"], body: () => ({ id: instanceTheme }) },
  ],
};
