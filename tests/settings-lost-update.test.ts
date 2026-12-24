// An open tab must not silently revert settings changed in another tab or
// the app (#945). Before, some settings were sent as a whole object or list
// built from the tab's own (possibly stale) state, so a second tab wrote its
// old copy back. Each test: client A changes one entry, client B – still on
// the state it loaded before – changes another; both changes must survive.
//   - personal look: `patch` with only the changed colour, merged on the
//     server; a debounced save is sent (not dropped) when the dialog closes;
//   - features, sidebar symbols, workspace features: `hide`/`show`
//     (`turnOff`/`turnOn`) deltas merged into the stored list;
//   - keyboard shortcuts: `set` per action; notification channels: only the
//     switch that changed;
//   - formatting toolbar (ordered and grouped – a whole value): `base`, a
//     stale write refused with 409, the client loads it again and redoes
//     its change;
//   - the live signal "profile": the person's other tabs load the bootstrap
//     again – only that person's.
// The older whole-value forms keep working (API additive).
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { isZodRejection, rejectionStatus } from "./helpers/rejection";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-lost-update-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { listDelta, applyListDelta } = await import("../modules/shared/list-delta");
const { pendingPatch } = await import("../modules/shared/pending-patch");
const { shortcutChange } = await import("../modules/ui/keymap");
const { defaultToolbarLayout, setToolbarItemShown, toolbarLayoutSchema } = await import("../modules/shared/toolbar-layout");
const modulesClient = await import("../modules/feature-modules/feature-modules-client");
const toolsClient = await import("../modules/ui/sidebar-tools-pref-client");
const toolbarClient = await import("../modules/documents/toolbar-layout-client");
const { defaultLayout, makeWidget } = await import("../modules/shared/home-layout-schema");
const { tick } = await import("../modules/workspaces/workspace-live");
const { watchWorkspace } = await import("../modules/app-shell/watch-workspace");
const { wantedFor } = await import("../modules/ui/ui/use-workspace-signals");
const { commandActions } = await import("../modules/api/openapi");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
function checkReply<S extends z.ZodObject>(reply: Awaited<ReturnType<typeof command>>, schema: S): asserts reply is z.input<S> {
  schema.parse(reply);
}
const status = async <T>(fn: () => Promise<T>) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e) ?? (isZodRejection(e) ? 400 : 500);
  }
};
const anna = await account("anna"),
  ben = await account("ben");
const wid = await createWorkspace(anna.id, "Einstellungen");
// Chat and calls are off until a workspace switches them on (#951, #952): on here.
await run("UPDATE workspaces SET modules_on=? WHERE id=?", JSON.stringify(["chat", "calls", "scheduling", "guestlinks", "appointments"]), wid);
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, ben.id, "owner");
const boot = () => bootstrap(anna, wid);

test("list deltas: what changed, applied to the list as it is now", () => {
  assert.deepEqual(listDelta(["a", "b"], ["b", "c"]), { hide: ["c"], show: ["a"] });
  assert.deepEqual(applyListDelta(["x", "a"], { hide: ["c"], show: ["a"] }), ["x", "c"], "x – changed elsewhere – stays");
  assert.deepEqual(applyListDelta(["x"], { hide: ["x", "y"], show: ["y"] }), ["x"], "show wins, nothing twice");
});

test("personal look: changing the background keeps an accent changed in another tab", async () => {
  await command(anna, { action: "profile.personalLook", look: { accent: "#0e7490" } });
  // Tab B loaded this look. Tab A (or the phone) changes the accent.
  const tabB = (await boot()).personalLook!;
  await command(anna, { action: "profile.personalLook", patch: { accent: "#be123c" }, look: tabB });
  // Tab B changes the background – sending only that.
  await command(anna, { action: "profile.personalLook", patch: { background: "sepia" }, look: tabB });
  assert.deepEqual((await boot()).personalLook, { accent: "#be123c", background: "sepia" }, "both changes kept");
  // "standard" clears the tint; nothing stored yet: `look` is the base.
  await command(anna, { action: "profile.personalLook", patch: { background: "standard" } });
  assert.deepEqual((await boot()).personalLook, { accent: "#be123c" });
  await command(ben, { action: "profile.personalLook", patch: {}, look: { accent: "#15803d", background: "cool" } });
  assert.deepEqual((await bootstrap(ben, wid)).personalLook, { accent: "#15803d", background: "cool" });
  assert.equal((await bootstrap(ben, wid)).lookChoice, "own");
  await command(ben, { action: "profile.personalLook", look: null });
  assert.equal(await status(() => command(ben, { action: "profile.personalLook", patch: { background: "cool" } })), 400, "no accent anywhere");
  assert.equal(await status(() => command(anna, { action: "profile.personalLook", patch: { accent: "red" } })), 400);
  // The whole look (older clients) still works.
  await command(anna, { action: "profile.personalLook", look: { accent: "#0e7490", background: "cool" } });
  assert.deepEqual((await boot()).personalLook, { accent: "#0e7490", background: "cool" });
});

test("personal look: a pending colour is sent when the dialog closes, changes put together", () => {
  // Fake timers: nothing fires unless the test says so.
  const timers = new Map<number, () => void>();
  let next = 0;
  const sent: object[] = [];
  const patcher = pendingPatch<{ accent?: string; background?: string }>((patch) => sent.push(patch), {
    set: (fn) => (timers.set(++next, fn), next),
    clear: (t) => timers.delete(z.number().parse(t)),
  });
  // Dragging the accent picker: saved 400 ms after it rests.
  patcher.change({ accent: "#111111" }, 400);
  patcher.change({ accent: "#222222" }, 400);
  patcher.change({ background: "sepia" });
  assert.equal(timers.size, 1, "one save waits");
  assert.ok(patcher.waiting());
  // The dialog closes before it fires: sent, not dropped.
  patcher.flush();
  assert.deepEqual(sent, [{ accent: "#222222", background: "sepia" }]);
  assert.equal(timers.size, 0);
  patcher.flush();
  assert.equal(sent.length, 1, "nothing twice");
  // When it rests, the timer sends it.
  patcher.change({ accent: "#333333" }, 400);
  [...timers.values()][0]();
  assert.deepEqual(sent.at(-1), { accent: "#333333" });
  assert.equal(patcher.waiting(), false);
  // The settings flush on unmount and when the page is left.
  const src = readFileSync("modules/settings/ui/user/appearance.tsx", "utf8");
  assert.match(src, /addEventListener\("pagehide", leave\)/);
  assert.match(src, /removeEventListener\("pagehide", leave\);\s*patcher\.flush\(\);/);
  assert.match(src, /action: "profile\.personalLook", patch,/);
});

test("features: hiding one in a stale tab keeps one hidden in another tab", async () => {
  // Tab B's copy: nothing hidden. Tab A hides whiteboards (only that).
  modulesClient.setFeatureModulesFromServer({ hidden: [], own: true, standard: [] });
  await command(anna, { action: "profile.modules", hidden: [] });
  await command(anna, { action: "profile.modules", hide: ["whiteboards"] });
  // Tab B hides flashcards through the store, which sends only the change.
  const sent: Parameters<Parameters<typeof modulesClient.saveFeatureModules>[0]>[0][] = [];
  await modulesClient.saveFeatureModules(async (body) => {
    sent.push(body);
    return await command(anna, body);
  }, ["flashcards"]);
  assert.deepEqual(sent, [{ action: "profile.modules", hide: ["flashcards"], show: [] }]);
  assert.deepEqual([...(await boot()).modules.hidden].sort(), ["flashcards", "whiteboards"], "both hidden");
  assert.deepEqual([...modulesClient.featureModules().hidden].sort(), ["flashcards", "whiteboards"], "the tab takes the merged list");
  // Showing one again leaves the other.
  await command(anna, { action: "profile.modules", show: ["flashcards"] });
  assert.deepEqual((await boot()).modules.hidden, ["whiteboards"]);
  // Without an own choice the delta starts from the instance's default.
  await command(anna, { action: "profile.modules", hidden: null });
  await command(anna, { action: "profile.modules", hide: ["journal"] });
  const { hidden, own, standard } = (await boot()).modules;
  assert.ok(standard.length > 0, "new accounts start calm");
  assert.deepEqual([[...hidden].sort(), own], [[...new Set([...standard, "journal"])].sort(), true]);
  assert.equal(await status(() => command(anna, { action: "profile.modules", hide: ["nope"] })), 400);
  // The whole list (older clients).
  await command(anna, { action: "profile.modules", hidden: ["ai"] });
  assert.deepEqual((await boot()).modules.hidden, ["ai"]);
  await command(anna, { action: "profile.modules", hidden: null });
});

test("sidebar symbols: hiding one in a stale tab keeps one hidden in another tab", async () => {
  toolsClient.setHiddenSidebarToolsFromServer([]);
  await command(anna, { action: "profile.sidebarTools", hide: ["graph"] });
  await toolsClient.saveHiddenSidebarTools(["trash"], async (delta) => await command(anna, { action: "profile.sidebarTools", ...delta }));
  assert.deepEqual((await boot()).hiddenSidebarTools, ["graph", "trash"]);
  assert.deepEqual(toolsClient.hiddenSidebarTools(), ["graph", "trash"], "the tab takes the merged list");
  await command(anna, { action: "profile.sidebarTools", show: ["graph", "trash"] });
  assert.deepEqual((await boot()).hiddenSidebarTools, []);
  assert.deepEqual(await command(anna, { action: "profile.sidebarTools", hidden: ["tags"] }), { hidden: ["tags"] }, "the whole list still works");
});

test("workspace features: two owners switching different features off", async () => {
  // Ben's tab loaded nothing switched off; Anna switches whiteboards off.
  const stale: string[] = [];
  await command(anna, { action: "workspace.modules", workspaceId: wid, turnOff: ["whiteboards"] });
  const { hide: turnOff, show: turnOn } = listDelta(stale, ["flashcards"]);
  const saved = await command(ben, { action: "workspace.modules", workspaceId: wid, turnOff, turnOn });
  checkReply(saved, z.object({ workspaceOff: z.array(z.string()) }));
  assert.deepEqual([...saved.workspaceOff].sort(), ["flashcards", "whiteboards"]);
  await command(ben, { action: "workspace.modules", workspaceId: wid, turnOn: ["flashcards", "whiteboards"] });
  assert.deepEqual((await boot()).modules.workspaceOff ?? [], []);
  assert.equal(await status(() => command(ben, { action: "workspace.modules", workspaceId: wid })), 400, "neither form");
  assert.equal(await status(() => command(ben, { action: "workspace.modules", workspaceId: wid, off: [], turnOff: ["ai"] })), 400, "not both");
  await command(ben, { action: "workspace.modules", workspaceId: wid, off: [] });
});

test("keyboard shortcuts: a stale tab sends only the shortcut it changed", async () => {
  const stale = (await boot()).shortcuts ?? {};
  await command(anna, { action: "shortcuts.save", set: { search: ["Mod+Alt+K"] } });
  // Tab B, still without that, changes another one.
  const change = shortcutChange(stale, { ...stale, newPage: ["Mod+Alt+N"] });
  assert.deepEqual(change, { set: { newPage: ["Mod+Alt+N"] } });
  await command(anna, { action: "shortcuts.save", ...change });
  assert.deepEqual((await boot()).shortcuts, { search: ["Mod+Alt+K"], newPage: ["Mod+Alt+N"] }, "both kept");
  // Back to the default: null.
  await command(anna, { action: "shortcuts.save", ...shortcutChange({ newPage: ["Mod+Alt+N"] }, {}) });
  assert.deepEqual((await boot()).shortcuts, { search: ["Mod+Alt+K"] });
  assert.equal(await status(() => command(anna, { action: "shortcuts.save", set: { search: ["Nope+"] } })), 400);
  assert.equal(await status(() => command(anna, { action: "shortcuts.save" })), 400);
  // "Alle zurücksetzen" and older clients: the whole set.
  await command(anna, { action: "shortcuts.save", bindings: {} });
  assert.deepEqual((await boot()).shortcuts ?? {}, {});
});

test("notification channels: a stale tab sends only the switch it changed", async () => {
  await command(anna, { action: "notification.reset" });
  // Tab A switches the e-mail for mentions off.
  await command(anna, { action: "notification.prefs", kind: "mention", email: false });
  // Tab B – still showing e-mail on – switches push off: only that.
  await command(anna, { action: "notification.prefs", kind: "mention", push: false });
  const mention = (await boot()).notificationPrefs!.mention;
  assert.equal(mention.email, false, "the e-mail switch of the other tab kept");
  assert.equal(mention.push, false);
  assert.equal(mention.inbox, true);
  // The inbox off takes the rest along; on again, they stay off.
  await command(anna, { action: "notification.prefs", kind: "mention", inbox: false });
  await command(anna, { action: "notification.prefs", kind: "mention", inbox: true });
  assert.deepEqual((await boot()).notificationPrefs!.mention, { inbox: true, push: false, email: false, messenger: false });
  // The whole kind (older clients).
  await command(anna, { action: "notification.prefs", kind: "mention", inbox: true, push: true, email: true });
  assert.equal((await boot()).notificationPrefs!.mention.push, true);
  const src = readFileSync("modules/settings/ui/user/notifications.tsx", "utf8");
  assert.match(src, /kind: "incident", threshold \}/, "the threshold alone, not the channels it loaded");
});

test("formatting toolbar: a write on an older layout is refused, the client reloads and redoes its change", async () => {
  const start = defaultToolbarLayout();
  await command(anna, { action: "profile.toolbarLayout", toolbarLayout: null });
  // Both tabs show the default. Tab A hides "strike".
  toolbarClient.setToolbarLayoutFromServer(start, start, false);
  await command(anna, { action: "profile.toolbarLayout", toolbarLayout: setToolbarItemShown(start, "strike", false), base: start });
  // The stale base is refused.
  assert.equal(
    await status(() => command(anna, { action: "profile.toolbarLayout", toolbarLayout: setToolbarItemShown(start, "code", false), base: start })),
    409,
  );
  // Tab B hides "code" through the store: refused, reloaded, made again.
  const reload = async () => {
    const state = await command(anna, { action: "profile.toolbarLayoutState" });
    checkReply(state, z.object({ toolbarLayout: toolbarLayoutSchema, standard: toolbarLayoutSchema, custom: z.boolean() }));
    return state;
  };
  const bodies: { action: string; toolbarLayout: typeof start; base: typeof start }[] = [];
  await toolbarClient.saveToolbarLayout(setToolbarItemShown(start, "code", false), {
    save: async (layout, base) => {
      const body = { action: "profile.toolbarLayout", toolbarLayout: layout, base };
      bodies.push(body);
      return await command(anna, body);
    },
    reload,
    redo: (fresh) => setToolbarItemShown(fresh, "code", false),
  });
  assert.equal(bodies.length, 2, "refused once, then sent again");
  const hidden = (await boot()).toolbarLayout!.hidden;
  assert.ok(hidden.includes("strike") && hidden.includes("code"), "both hidden");
  assert.ok(toolbarClient.toolbarLayout().hidden.includes("strike"), "the tab shows the reloaded layout");
  // A change that cannot be made again (moved by its index): the reloaded
  // layout shows and the refusal is passed on.
  await command(anna, { action: "profile.toolbarLayout", toolbarLayout: setToolbarItemShown((await boot()).toolbarLayout!, "strike", true) });
  const refused = await toolbarClient
    .saveToolbarLayout(setToolbarItemShown(toolbarClient.toolbarLayout(), "bold", false), {
      save: async (layout, base) => await command(anna, { action: "profile.toolbarLayout", toolbarLayout: layout, base }),
      reload,
    })
    .then(
      () => 200,
      rejectionStatus,
    );
  assert.equal(refused, 409);
  assert.equal(toolbarClient.toolbarLayout().hidden.includes("strike"), false, "shows the server's layout");
  assert.equal(toolbarClient.toolbarLayout().hidden.includes("bold"), false, "the refused change is not shown");
  // Without a base (older clients) as before.
  await command(anna, { action: "profile.toolbarLayout", toolbarLayout: null });
});

test("live: a change of one's own settings reaches one's own tabs – in every workspace – and nobody else's", async () => {
  const other = await createWorkspace(anna.id, "Zweiter");
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", other, ben.id, "editor");
  const tab = (person: Identity, workspace: string) => {
    const got: { type: string; parts?: string[] }[] = [];
    const stop = watchWorkspace(person, workspace, (event) => got.push(JSON.parse(event.replace(/^data: /, "").trim())));
    return { got, stop, profile: () => got.some((s) => s.type === "changed" && !!s.parts?.includes("profile")) };
  };
  const annaHere = tab(anna, wid),
    annaThere = tab(anna, other),
    benHere = tab(ben, wid);
  const settle = async (done: () => boolean) => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline && !done()) {
      await new Promise<boolean>((resolve, reject) => {
        setTimeout(() => { tick().then(resolve, reject); }, 5);
      });
    }
  };
  for (const body of [
    { action: "profile.modules", hide: ["drawio"] },
    { action: "profile.personalLook", patch: { background: "cool" } },
    { action: "shortcuts.save", set: { search: ["Mod+Alt+J"] } },
    { action: "notification.prefs", kind: "comment", push: false },
    { action: "home.save", workspaceId: wid, scope: "workspace", layout: { ...defaultLayout(), widgets: [makeWidget("notes", "pad")] } },
    { action: "home.note", workspaceId: wid, widgetId: "pad", text: "Copied here" },
    { action: "home.reset", workspaceId: wid },
  ]) {
    for (const t of [annaHere, annaThere, benHere]) t.got.length = 0;
    await command(anna, body);
    await settle(() => annaHere.profile() && annaThere.profile());
    assert.ok(annaHere.profile(), `${body.action}: the tab here`);
    assert.ok(annaThere.profile(), `${body.action}: her tab in another workspace`);
    // A few more rounds: nothing reaches Ben.
    for (let i = 0; i < 3; i++) await tick();
    assert.equal(benHere.profile(), false, `${body.action}: not someone else's`);
  }
  // The signal names nothing but the part.
  const signal = annaHere.got.find((s) => s.parts?.includes("profile"));
  assert.deepEqual(Object.keys(signal!).sort(), ["parts", "type"]);
  // A read changes nothing: no signal.
  for (const t of [annaHere, annaThere, benHere]) t.got.length = 0;
  await command(anna, { action: "profile.toolbarLayoutState" });
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(annaHere.profile(), false);
  for (const t of [annaHere, annaThere, benHere]) t.stop();
  // The tab loads the bootstrap again.
  assert.deepEqual(wantedFor({ type: "changed", parts: ["profile"] }, "p1"), { boot: true, page: false });
});

test("documented: the delta forms, the base and the reload", () => {
  const input = (action: string) => commandActions.find((a) => a.action === action)!.input;
  assert.equal(input("profile.modules").safeParse({ action: "profile.modules", hide: ["ai"], show: [] }).success, true);
  assert.equal(input("profile.modules").safeParse({ action: "profile.modules", hidden: null }).success, true);
  assert.equal(input("profile.sidebarTools").safeParse({ action: "profile.sidebarTools", show: ["graph"] }).success, true);
  assert.equal(input("workspace.modules").safeParse({ action: "workspace.modules", workspaceId: wid, turnOff: ["ai"] }).success, true);
  assert.equal(input("shortcuts.save").safeParse({ action: "shortcuts.save", set: { search: null } }).success, true);
  assert.equal(input("profile.personalLook").safeParse({ action: "profile.personalLook", patch: { background: "sepia" } }).success, true);
  assert.equal(input("profile.toolbarLayout").safeParse({ action: "profile.toolbarLayout", toolbarLayout: null, base: null }).success, true);
  assert.ok(input("profile.toolbarLayoutState"));
});
