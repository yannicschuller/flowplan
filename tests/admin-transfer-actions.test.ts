import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window, type Response as BrowserResponse } from "happy-dom";
import type { ReactNode } from "react";
import type { AdminProps } from "../modules/settings/ui/admin-context";

const calls: string[] = [];
const errors: string[] = [];
const replies: Array<() => Promise<BrowserResponse>> = [];
let confirmAction = () => false;
class AdminWindow extends Window {
  confirm() { return confirmAction(); }
}
const win = new AdminWindow({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request }) {
      const url = new URL(request.url);
      calls.push(request.method === "POST" ? JSON.parse(await request.text()).action : url.pathname + url.search);
      const reply = replies.shift();
      assert.ok(reply, calls.join(", "));
      return reply();
    },
  } } },
});
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, location: win.location, fetch: win.fetch.bind(win),
  Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, ShadowRoot: win.ShadowRoot,
  NodeFilter: win.NodeFilter, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
  HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
  Event: win.Event, CustomEvent: win.CustomEvent, MouseEvent: win.MouseEvent, PointerEvent: win.PointerEvent,
  KeyboardEvent: win.KeyboardEvent, FocusEvent: win.FocusEvent, MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.happyDOM.close());

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AdminProvider } = await import("../modules/settings/ui/admin-context");
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
const { ApiError } = await import("../modules/ui/ui/ui");
const { default: SecurityCenter } = await import("../modules/settings/ui/admin/security-center");
const { InstanceMove } = await import("../modules/settings/ui/admin/instance-move");
const { SftpBackup, SftpSpaceRow } = await import("../modules/settings/ui/admin/sftp-backup");
const { PersonDirectoryGroups, DirectoryMembersDialog } = await import("../modules/settings/ui/admin/directory-groups");

const onError = (message: string) => errors.push(message);
const fallback = "That did not work. Try again.";
function answer<T extends object>(body: T, status = 200) {
  replies.push(async () => win.Response.json(body, { status }));
}
function refuse(reason: string, status = 400) {
  answer({ error: reason, token: "private-token" }, status);
}
async function mount(t: TestContext, children: ReactNode, mutate: AdminProps["mutate"] = async () => assert.fail("unexpected command")) {
  errors.length = 0;
  calls.length = 0;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    confirmAction = () => false;
    replies.length = 0;
  });
  const admin = h(AdminProvider, { userId: crypto.randomUUID(), onError, mutate, children });
  await act(async () => root.render(h(LocaleProvider, { locale: "en", children: admin })));
}
function button(label: string) {
  const result = Array.from(document.querySelectorAll("button")).find((item) => item.textContent.trim() === label);
  assert.ok(result, label);
  return result;
}
function click(label: string) {
  return act(async () => button(label).click());
}
async function typeInto(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector);
  assert.ok(input, selector);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

const events = {
  events: { events: [], more: false }, sessions: [{ id: "one", name: "Ada", sessions: 1 }],
  tokens: [], links: { published: [], shares: [] },
};
test("security confirmation failure and cancellation do not end sessions, and a refusal releases the button", async (t) => {
  win.location.hash = "#settings/instance/threats/events-sessions";
  answer(events);
  await mount(t, h(SecurityCenter));
  await click("End sessions");
  confirmAction = () => { throw new Error("private dialog"); };
  await click("End sessions");
  assert.deepEqual(calls, ["/api/admin/security"]);
  assert.deepEqual(errors, [fallback]);
  confirmAction = () => true;
  refuse("This account must keep a session.", 409);
  await click("End sessions");
  assert.deepEqual(errors, [fallback, "This account must keep a session."]);
  assert.equal(button("End sessions").disabled, false);
  answer({ ...events, sessions: [] });
  await click("End sessions");
  assert.deepEqual(calls, ["/api/admin/security", "sessions.end", "sessions.end"]);
  assert.match(document.body.textContent, /Nobody signed in/);
});

test("security event filters ignore a late refusal after resetting to all events", async (t) => {
  win.location.hash = "#settings/instance/threats/events-sessions";
  answer(events);
  await mount(t, h(SecurityCenter));
  const delayed = Promise.withResolvers<BrowserResponse>();
  replies.push(() => delayed.promise);
  await click("Critical");
  await click("All");
  await act(async () => delayed.resolve(win.Response.json({ error: "Ignored." }, { status: 409 })));
  assert.deepEqual(errors, []);
  replies.push(async () => Promise.reject({ message: "private exception" }));
  await click("Warning");
  assert.deepEqual(errors, [fallback]);
  assert.doesNotMatch(document.body.textContent, /No events\./);
  assert.match(document.body.textContent, /That did not work/);
  await click("All");
  assert.match(document.body.textContent, /No events\./);
  assert.equal(calls.length, 3);
});

const blockPage = { addresses: [], blocks: [], thresholds: {}, rules: [], setup: {} };
test("a refused block keeps its network, and a successful submission clears it once", async (t) => {
  win.location.hash = "#settings/instance/threats/blocks-rules";
  answer(blockPage);
  await mount(t, h(SecurityCenter));
  const network = await typeInto(".security-block-form input", "192.0.2.0/24");
  refuse("You cannot block your own network.");
  await click("Block network");
  assert.deepEqual(errors, ["You cannot block your own network."]);
  assert.equal(network.value, "192.0.2.0/24");
  answer(blockPage);
  await click("Block network");
  assert.equal(network.value, "");
  assert.deepEqual(calls, ["/api/admin/security", "block.add", "block.add"]);
});

const move = {
  source: { token: null }, stepUp: "recent-sign-in",
  target: { content: { fresh: true }, incoming: { source: "source.test", startedAt: 1, firstCopyAt: 2, finalAt: 3 } },
};
test("applying a move reloads status before notifying, and a failed notification cannot repeat the apply", async (t) => {
  answer(move);
  const onChange = async () => {
    calls.push("notify");
    throw new Error("private callback");
  };
  await mount(t, h(InstanceMove, { onError, onChange }));
  refuse("Finish the first copy.", 409);
  await click("Apply");
  assert.deepEqual(errors, ["Finish the first copy."]);
  assert.deepEqual(calls, ["/api/admin/instance-move", "apply"]);
  answer({ notified: false });
  refuse("private gateway", 503);
  await click("Apply");
  assert.deepEqual(calls, ["/api/admin/instance-move", "apply", "apply", "/api/admin/instance-move", "notify"]);
  assert.deepEqual(errors, ["Finish the first copy.", "Something went wrong on the server. Try again.", fallback]);
  assert.match(document.body.textContent, /old instance could not be notified/);
  refuse("Cannot cancel a staged move.");
  await click("Cancel the move");
  assert.match(document.body.textContent, /old instance could not be notified/);
});

test("a move token stays available until revocation succeeds and echoed tokens stay out of errors", async (t) => {
  answer(move);
  await mount(t, h(InstanceMove, { onError, onChange: async () => assert.fail() }));
  answer({ token: "fpmove_private", url: "https://source.test", expiresAt: 100, source: { token: { active: true } } });
  await click("Prepare the move");
  refuse("Cannot revoke fpmove_private");
  await click("Revoke");
  assert.deepEqual(errors, [fallback]);
  assert.ok(document.querySelector(".move-fresh"));
  answer({ source: { token: null } });
  await click("Revoke");
  assert.equal(document.querySelector(".move-fresh"), null);
  assert.deepEqual(calls, ["/api/admin/instance-move", "prepare", "revoke", "revoke"]);
});


const sftp = {
  settings: { host: "backup.test", username: "user", port: 22, auth: "password", directory: "data", keep: 5, enabled: true, uploads: false, hostKey: "key" },
  status: { enabled: true, space: null, last: null, run: null },
};
test("SFTP keeps secrets out of errors, checks a saved target once, and respects removal cancellation", async (t) => {
  answer(sftp);
  await mount(t, h(SftpBackup, { onError }));
  const password = await typeInto('.sftp-form input[type="password"]', "private-password");
  refuse("Rejected private-password");
  await click("Save");
  assert.deepEqual(errors, [fallback]);
  assert.equal(password.value, "private-password");
  assert.deepEqual(calls, ["/api/admin/sftp-backup", "save"]);
  const untrusted = { ...sftp, settings: { ...sftp.settings, hostKey: null } };
  answer(untrusted);
  answer({ ...untrusted, test: { state: "unknown", fingerprint: "key" } });
  await click("Save");
  assert.equal(password.value, "");
  assert.equal(button("Back up now").disabled, true);
  answer(sftp);
  refuse("Check write permission on the folder.");
  await click("Trust this key");
  assert.deepEqual(errors, [fallback, "Check write permission on the folder."]);
  assert.equal(button("Test connection").disabled, false);
  await click("Remove");
  confirmAction = () => { throw new Error("private dialog"); };
  await click("Remove");
  assert.deepEqual(calls, ["/api/admin/sftp-backup", "save", "save", "test", "trust", "test"]);
  assert.equal(errors.at(-1), fallback);
  confirmAction = () => true;
  answer({ ...sftp, settings: { ...sftp.settings, host: "" } });
  await click("Remove");
  assert.equal(calls.at(-1), "remove");
  assert.ok(button("Set up a backup target …"));
});

test("a finished SFTP run notifies once, even after repeated visibility changes and a rejected refresh", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = { id: "one", phase: "prepare", startedAt: 1, running: true, bytesDone: 0, bytesTotal: 0 };
  answer({ ...sftp, status: { ...sftp.status, run } });
  const onChange = async () => {
    calls.push("notify");
    return Promise.reject(null);
  };
  await mount(t, h(SftpBackup, { onError, onChange }));
  const finished = Promise.withResolvers<BrowserResponse>();
  replies.push(() => finished.promise);
  await act(async () => {
    t.mock.timers.tick(2000);
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await act(async () => finished.resolve(win.Response.json(sftp)));
  await act(async () => t.mock.timers.tick(4000));
  assert.deepEqual(calls, ["/api/admin/sftp-backup", "/api/admin/sftp-backup", "notify"]);
  assert.deepEqual(errors, [fallback]);
  assert.equal(button("Back up now").disabled, false);
});

test("an unavailable SFTP space reading reports the refusal without a meter or response data", async (t) => {
  refuse("The target is locked.", 403);
  await mount(t, h(SftpSpaceRow));
  assert.match(document.querySelector('[role="alert"]')?.textContent ?? "", /The target is locked/);
  assert.doesNotMatch(document.body.textContent, /private-token/);
  assert.equal(document.querySelector('[role="meter"]'), null);
  assert.deepEqual(calls, ["/api/admin/sftp-backup"]);
});

test("a configured target displays its cached space without requesting a new reading", async (t) => {
  answer({ ...sftp, status: { space: { total: 100, free: 25, folder: 50, at: 1 } } });
  await mount(t, h(SftpSpaceRow));
  assert.equal(document.querySelector('[role="meter"]')?.getAttribute("aria-valuenow"), "75");
  assert.deepEqual(calls, ["/api/admin/sftp-backup"]);
});

const user = { id: "one", name: "Ada" };
const group = { name: "Ops", sources: ["ldap"], fixed: ["ldap"], removable: false };
test("manual membership changes respect directory ownership, keep refused input and refresh in order", async (t) => {
  let reads = 0;
  let writes = 0;
  await mount(t, h(PersonDirectoryGroups, { user }), async (body) => {
    calls.push(String(body.action));
    if (body.action === "admin.directoryGroups") {
      if (++reads === 2) return Promise.reject(null);
      return { groups: [group], names: ["Ops"], existing: ["Ops"] };
    }
    if (++writes === 1) throw new ApiError("Group is managed externally.", 409, false, { token: "private-token" });
    return { ok: true };
  });
  assert.equal(document.querySelector(".dir-group-item button"), null);
  const name = await typeInto(".dir-group-add input", "Team");
  await act(async () => { name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
  assert.deepEqual(errors, ["Group is managed externally."]);
  assert.equal(name.value, "Team");
  answer({ users: [user] });
  await click("Add");
  assert.equal(name.value, "");
  assert.deepEqual(errors, ["Group is managed externally.", fallback]);
  assert.deepEqual(calls, ["admin.directoryGroups", "admin.directoryGroupAdd", "admin.directoryGroupAdd", "admin.directoryGroups", "/api/admin?view=base"]);
});

test("the members dialog keeps the search on refusal and clears it after one successful add", async (t) => {
  answer({ users: [user] });
  let writes = 0;
  await mount(t, h(DirectoryMembersDialog, { name: "Ops", onClose: () => assert.fail() }), async (body) => {
    calls.push(String(body.action));
    if (body.action === "admin.directoryGroupMembers") return { name: "Ops", members: [] };
    if (++writes === 1) throw new Error("private member");
    return { ok: true };
  });
  const search = await typeInto(".dir-members-search input", "Ada");
  await act(async () => document.querySelector<HTMLButtonElement>(".merge-candidate")!.click());
  assert.deepEqual(errors, [fallback]);
  assert.equal(search.value, "Ada");
  answer({ users: [user] });
  await act(async () => document.querySelector<HTMLButtonElement>(".merge-candidate")!.click());
  assert.equal(search.value, "");
  assert.equal(writes, 2);
  assert.deepEqual(calls.slice(-3), ["admin.directoryGroupAdd", "admin.directoryGroupMembers", "/api/admin?view=base"]);
});


test("security retry hides a private gateway response and loads the overview once", async (t) => {
  win.location.hash = "#settings/instance/threats/events-sessions";
  refuse("private gateway", 503);
  await mount(t, h(SecurityCenter));
  assert.doesNotMatch(document.body.textContent, /private gateway/);
  answer(events);
  await click("Try again");
  assert.ok(button("End sessions"));
  assert.deepEqual(calls, ["/api/admin/security", "/api/admin/security"]);
});

test("incident pagination reports only the current refusal and releases the load button", async (t) => {
  win.location.hash = "#settings/instance/threats/overview";
  answer({
    summary: { openIncidents: 0, events: 0, warnings: 0, failedSignIns: 0, signIns: 0, refused: 0, exports: 0, adminSessions: 0, blocks: 0 },
    setup: { tlsUnverified: [] }, hourly: [], incidents: { items: [], total: 1, open: 0, done: 1, more: true },
  });
  await mount(t, h(SecurityCenter));
  refuse("Reload incidents before continuing.", 409);
  await click("Load more");
  assert.deepEqual(errors, ["Reload incidents before continuing."]);
  assert.equal(button("Load more").disabled, false);
  refuse("Search is unavailable.");
  await act(async () => document.querySelector<HTMLButtonElement>('.security-incident-filters [aria-label="Status"] button:last-child')!.click());
  assert.equal(document.querySelector(".security-incident-count")?.textContent, "Search is unavailable.");
  assert.equal(calls.length, 3);
});

test("closing the backup wizard starts both refreshes once and handles a throwing callback", async (t) => {
  answer({ ...sftp, settings: { ...sftp.settings, host: "" } });
  const onChange = () => {
    calls.push("notify");
    throw new Error("private callback");
  };
  await mount(t, h(SftpBackup, { onError, onChange }));
  answer({ settings: {} });
  await act(async () => {
    button("Set up a backup target …").click();
    await import("../modules/settings/ui/backup-target-wizard");
  });
  answer(sftp);
  await click("Cancel");
  assert.deepEqual(calls, ["/api/admin/sftp-backup", "/api/admin?view=base", "/api/admin/sftp-backup", "notify"]);
  assert.deepEqual(errors, [fallback]);
  assert.ok(button("Back up now"));
});

test("transfer progress reads recover on the next scheduled tick and stop when the job ends", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  answer({ ...move, target: { ...move.target, job: { kind: "copy", progress: null } } });
  await mount(t, h(InstanceMove, { onError, onChange: async () => assert.fail() }));
  replies.push(async () => Promise.reject(null));
  await act(async () => t.mock.timers.tick(1000));
  assert.deepEqual(errors, [fallback]);
  assert.ok(document.querySelector('[role="progressbar"]'));
  answer(move);
  await act(async () => t.mock.timers.tick(1000));
  await act(async () => t.mock.timers.tick(2000));
  assert.equal(document.querySelector('[role="progressbar"]'), null);
  assert.deepEqual(calls, Array(3).fill("/api/admin/instance-move"));
});

