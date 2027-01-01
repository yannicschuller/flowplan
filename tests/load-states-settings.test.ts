// A failed or running load is not an empty result (#2027): settings, instance
// administration, sign-in, booking and the public pages. Rendered with a
// server that answers, refuses or does not answer at all.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";
import type { Bootstrap } from "../lib/types";

registerHooks({ load: (url, context, next) => (url.endsWith(".css") ? { format: "module", source: "", shortCircuit: true } : next(url, context)) });

const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["document", "location", "history", "localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement", "HTMLSelectElement", "HTMLFormElement", "FormData", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "FocusEvent", "MutationObserver"]) g[key] = (win as unknown as Record<string, unknown>)[key];
Object.assign(g, {
  window: win,
  EventTarget: win.EventTarget,
  getComputedStyle: win.getComputedStyle.bind(win),
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
  IS_REACT_ACT_ENVIRONMENT: true,
});
(win as unknown as { matchMedia: unknown }).matchMedia = (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {} });

type Body = Record<string, unknown>;
class Refused extends Error {
  constructor(public status = 500, message = "boom") {
    super(message);
  }
}
const unreachable = new TypeError("Failed to fetch");
const never = () => new Promise<never>(() => {});
// What the server says: data, `Refused` for an error, `unreachable` for none.
let server: (url: string, body: Body) => unknown = () => ({});
const asked: { url: string; body: Body }[] = [];
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Body) : {};
  asked.push({ url: String(url), body });
  const answer = await server(String(url), body);
  if (answer === unreachable) throw unreachable;
  const refused = answer instanceof Refused ? answer : null;
  return new Response(JSON.stringify(refused ? { error: refused.message } : answer), { status: refused?.status ?? 200, headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

const React = await import("react");
const { act, createElement: h } = React;
const { createRoot } = await import("react-dom/client");

const settle = (ms = 20) => act(async () => new Promise<void>((done) => setTimeout(done, ms)));
async function show(element: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  await settle();
  return async () => {
    await act(async () => root.unmount());
    host.remove();
  };
}
const text = () => document.body.textContent || "";
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent!.trim() === name);
const press = async (name: string) => {
  assert.ok(button(name), `no button "${name}" in: ${text().slice(0, 400)}`);
  await act(async () => button(name)!.click());
  await settle();
};
const type = async (input: Element, value: string) => {
  const proto = input.tagName === "TEXTAREA" ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const submit = async () => {
  await act(async () => void document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await settle();
};
const byLabel = (label: string) => {
  const found = [...document.querySelectorAll("label")].find((l) => l.textContent!.includes(label));
  return (found?.htmlFor ? document.getElementById(found.htmlFor) : found?.querySelector("input, textarea"))! as HTMLInputElement;
};
const AGAIN = "Erneut versuchen";
const BUSY = /Wird geladen …|Lädt …/;

const { UserSettingsProvider } = await import("../components/settings/user-context");
const { AdminProvider } = await import("../components/settings/admin-context");
const boot = { workspace: { id: "w", name: "Team", role: "owner" }, user: { id: "u", name: "Ada", isAdmin: true }, pages: [], spaces: [], members: [], linkRules: [] } as unknown as Bootstrap;
const errors: string[] = [];
const inSettings = (section: React.ReactElement, change: Partial<Bootstrap> = {}) =>
  h(UserSettingsProvider, {
    boot: { ...boot, ...change },
    mutate: async () => ({}),
    onError: (s: string) => void errors.push(s),
    onRefresh: async () => {},
    onWorkspaceExit: () => {},
    theme: "system",
    setTheme: () => {},
    describePlace: () => ({ title: "" }),
    children: section,
  } as React.ComponentProps<typeof UserSettingsProvider>);

test("useLoad: the newest request counts, and a failed refresh keeps what is shown", async () => {
  const { useLoad } = await import("../components/use-load");
  const waiting: { resolve: (v: string) => void; reject: (e: Error) => void }[] = [];
  let state!: ReturnType<typeof useLoad<string>>;
  const said: string[] = [];
  function Probe({ name }: { name: string }) {
    state = useLoad(() => new Promise<string>((resolve, reject) => waiting.push({ resolve, reject })), { key: name, onError: (m) => said.push(m) });
    return null;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(h(Probe, { name: "a" })));
  assert.deepEqual([state.data, state.error], [null, null], "running");
  await act(async () => waiting[0].reject(new Error("no")));
  assert.equal((state.error as Error).message, "no");
  // Two tries, the older one answers last.
  await act(async () => void state.reload());
  assert.equal(state.error, null, "a new try takes the old error away");
  await act(async () => void state.reload());
  await act(async () => waiting[2].resolve("new"));
  await act(async () => waiting[1].resolve("old"));
  assert.equal(state.data, "new");
  await act(async () => void state.reload());
  await act(async () => waiting[3].reject(new Error("offline")));
  assert.deepEqual([state.data, state.error, said], ["new", null, ["offline"]]);
  // Something else is shown: nothing of the former stays, not even late.
  await act(async () => void state.reload());
  await act(async () => root.render(h(Probe, { name: "b" })));
  assert.equal(state.data, null);
  await act(async () => waiting[4].resolve("a, late"));
  assert.equal(state.data, null);
  await act(async () => waiting[5].resolve("b"));
  assert.equal(state.data, "b");
  await act(async () => root.unmount());
});

test("booking: a month's times are loading, failed or empty, and only the last one says that nothing is free", async () => {
  const { SlotPicker } = await import("../components/appointments/slot-picker");
  const section = () => document.querySelector(".booking-times")?.textContent ?? document.body.textContent!;
  const now = Date.now();
  const day = (offset: number) => now + offset * 86_400_000;
  let answer: () => Promise<number[]> = never;
  const picker = (lastDay: number) => h(SlotPicker, { load: () => answer(), zone: "UTC", onZone: () => {}, lastDay, start: null, onPick: () => {} });
  let close = await show(picker(day(10)));
  assert.match(section(), /Freie Zeiten werden geladen …/);
  await close();
  answer = async () => Promise.reject(new Refused());
  close = await show(picker(day(10)));
  assert.doesNotMatch(section(), /nichts frei|Keine freien Zeiten/);
  answer = async () => [day(0)];
  await press(AGAIN);
  assert.equal(document.querySelectorAll(".booking-time").length, 1);
  // The next month: its days are off until its times are there.
  const turn = async (to: string) => {
    await act(async () => document.querySelector<HTMLButtonElement>(`button[aria-label="${to} Monat"]`)!.click());
    await settle();
  };
  await close();
  let calls = 0;
  answer = async () => (calls++ ? never() : [day(0)]);
  close = await show(picker(day(200)));
  await turn("Nächster");
  assert.match(section(), /Freie Zeiten werden geladen …/);
  await close();
  calls = 0;
  answer = async () => (calls++ ? Promise.reject(new Refused()) : [day(0)]);
  close = await show(picker(day(200)));
  await turn("Nächster");
  answer = async () => [];
  await press(AGAIN);
  assert.doesNotMatch(section(), /werden geladen/);
  await close();
  close = await show(picker(day(10)));
  assert.match(section(), /Keine freien Zeiten/);
  await close();
});

test("the Git connection offers its setup only when the server said there is none", async () => {
  const { GitSettings } = await import("../components/git-settings");
  let answer: unknown = new Refused();
  server = () => answer;
  const close = await show(h(GitSettings, { pageId: "p", hasIds: true, editable: true, act: async () => true }));
  assert.equal(button("Git-Anbindung einrichten"), undefined);
  answer = null;
  await press(AGAIN);
  assert.ok(button("Git-Anbindung einrichten"));
  await close();
});

test("lists of the settings: loading, failed and empty are three things", async () => {
  const { PluginSettings } = await import("../components/plugin-settings");
  const { FlowletSettings } = await import("../components/flowlet-settings");
  const { PasskeysRow } = await import("../components/account-security");
  const onError = () => {};
  const lists: [React.ReactElement, RegExp, unknown][] = [
    [h(PluginSettings, { workspaceId: "w", owner: true, pages: [], onError }), /Noch keine Block-Erweiterungen/, { plugins: [] }],
    [h(FlowletSettings, { workspaceId: "w", owner: true, onError }), /Noch keine Flowlets/, { plugins: [] }],
  ];
  for (const [element, empty, none] of lists) {
    let answer: () => unknown = never;
    server = () => answer();
    let close = await show(element);
    assert.match(text(), BUSY);
    assert.doesNotMatch(text(), empty);
    await close();
    answer = () => new Refused();
    close = await show(element);
    assert.doesNotMatch(text(), empty);
    answer = () => none;
    await press(AGAIN);
    assert.match(text(), empty);
    assert.equal(button(AGAIN), undefined);
    await close();
  }
  server = () => new Refused();
  const close = await show(h(PasskeysRow));
  server = () => ({ passkeys: [{ id: "k", name: "MacBook", created_at: 1, last_used_at: null }] });
  await press(AGAIN);
  assert.match(text(), /MacBook/);
  await close();
});

test("sections of one's own settings: a failed load says so and can be tried again", async () => {
  for (const [path, url] of [
    ["../components/settings/user/meetings", "/api/meetings/settings"],
    ["../components/settings/user/security", "/api/security"],
    ["../components/settings/user/sharing", "/api/sharing"],
  ]) {
    const Section = (await import(path)).default as React.ComponentType;
    server = (to) => (to.startsWith(url) ? new Refused() : {});
    const close = await show(inSettings(h(Section)));
    assert.ok(button(AGAIN), path);
    const before = asked.filter((r) => r.url.startsWith(url)).length;
    server = (to) => (to.startsWith(url) ? never() : {});
    await press(AGAIN);
    assert.equal(asked.filter((r) => r.url.startsWith(url)).length, before + 1, path);
    assert.equal(button(AGAIN), undefined, path);
    await close();
  }
});

test("the workspace's groups, invitations and connected apps: a failed load is not an empty list", async () => {
  const { ConnectedAppsSettings, useConnectedApps } = await import("../components/connected-apps");
  const Apps = () => h(ConnectedAppsSettings, { ...useConnectedApps(() => {}), onError: () => {} });
  const workspace = { invites: [], groups: [], groupMembers: [], grants: [] };
  for (const [Section, url, empty, none] of [
    [(await import("../components/settings/user/groups")).default, "/api/settings?", /Noch keine Gruppen/, workspace],
    [(await import("../components/settings/user/members")).default, "/api/settings?", /Keine offenen Einladungen/, workspace],
    [Apps, "/api/oauth/apps", /Keine verbundenen Apps/, { apps: [], available: "yes" }],
  ] as [React.ComponentType, string, RegExp, unknown][]) {
    server = (to) => (to.startsWith(url) ? new Refused() : {});
    const close = await show(inSettings(h(Section)));
    assert.doesNotMatch(text(), empty);
    server = (to) => (to.startsWith(url) ? none : {});
    await press(AGAIN);
    assert.match(text(), empty);
    assert.equal(button(AGAIN), undefined);
    await close();
  }
});

test("instance: a section that could not load is not „loading“ for ever, and „Aktualisieren“ asks its own data again", async () => {
  const { useAdmin, useAdminData } = await import("../components/settings/admin-context");
  const { AdminPending } = await import("../components/settings/shell");
  const { FlowletAdminSettings } = await import("../components/settings/admin/flowlets");
  function Base() {
    const { data } = useAdminData("base");
    return data ? h("p", null, "da") : h(AdminPending);
  }
  function Refresh() {
    const { refresh } = useAdmin();
    return h("button", { onClick: refresh }, "Aktualisieren");
  }
  const admin = (userId: string, ...children: React.ReactElement[]) => h(AdminProvider, { userId, mutate: async () => ({}), onError: (s: string) => void errors.push(s) } as unknown as React.ComponentProps<typeof AdminProvider>, ...children);
  let rows: unknown = new Refused();
  server = (url) => (url.startsWith("/api/admin/flowlets") ? rows : url.startsWith("/api/admin?") ? new Refused() : {});
  let close = await show(admin("a", h(Base, { key: 1 })));
  server = () => ({});
  await press(AGAIN);
  assert.match(text(), /da/);
  await close();
  server = (url) => (url.startsWith("/api/admin/flowlets") ? rows : {});
  close = await show(admin("b", h(Refresh, { key: 1 }), h(FlowletAdminSettings, { key: 2 })));
  assert.doesNotMatch(text(), /Noch keine Flowlets/);
  rows = { flowlets: [] };
  await press("Aktualisieren");
  assert.match(text(), /Noch keine Flowlets/);
  rows = { flowlets: [{ id: "f", name: "Uhr", version: "1.0", workspace: "Team", enabled: true, blocked: false, publisher: null }] };
  await press("Aktualisieren");
  assert.match(text(), /Uhr/);
  await close();
});

test("instance: storage that could not be checked is not „being checked“ for ever", async () => {
  const { StorageUsage, useStorageOverview } = await import("../components/admin-storage");
  function Usage() {
    return h(StorageUsage, { storage: useStorageOverview(() => {}) });
  }
  server = () => new Refused();
  const close = await show(h(Usage));
  assert.doesNotMatch(text(), /Speicher wird geprüft/);
  server = () => never();
  await press(AGAIN);
  assert.match(text(), /Speicher wird geprüft …/);
  await close();
});

test("typed LDAP attributes stay when the same settings are loaded again", async () => {
  const { AdminContactsLdap } = await import("../components/admin-contacts-ldap");
  const status = () => ({ server: true, enabled: true, baseDn: "", baseDnSource: "default", filter: "", filterSource: "default", intervalMinutes: 60, attributes: ["mail"], envAttributes: [], records: 0, databases: 0, lastSync: null }) as unknown as React.ComponentProps<typeof AdminContactsLdap>["status"];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = () => act(async () => root.render(h(AdminContactsLdap, { status: status(), busy: "", act: async () => ({}) })));
  await render();
  const field = [...host.querySelectorAll("input")].find((i) => i.value === "mail")!;
  await type(field, "mail, phone");
  await render();
  assert.equal(field.value, "mail, phone");
  await act(async () => root.unmount());
  host.remove();
});

test("a banner that was refused is not „Gespeichert“", async () => {
  const { BannersSection } = await import("../components/settings/admin/banners");
  server = (_, body) => (body.action === "banners.list" ? { banners: [] } : new Refused(400, "Der Link ist ungültig."));
  const close = await show(h(BannersSection));
  await press("Neuer Banner");
  await press("Vorlage: Apps");
  await submit();
  assert.match(text(), /Der Link ist ungültig\./);
  assert.ok([...document.querySelectorAll(".save-state.saved, .confirm-button[data-state=done]")].length === 0);
  await close();
});

test("an extension's settings: a number is typed freely, saved as a number, and the save says so", async () => {
  const { PluginSettings } = await import("../components/plugin-settings");
  const plugin = { id: "x", name: "Umfrage", version: "1.0", description: "", url: "", origin: "https://p.example", blocks: [], permissions: [], requested: [], settingsSchema: { step: { type: "number", label: "Schritt" } }, settings: { step: 3 }, enabled: true, public: false };
  let refuse = false;
  server = (url) => (url === "/api/command" ? (refuse ? new Refused(400, "Geht nicht.") : {}) : { plugins: [plugin] });
  const close = await show(h(PluginSettings, { workspaceId: "w", owner: true, pages: [], onError: () => {} }));
  const field = () => document.getElementById("plugin-x-step") as HTMLInputElement;
  await type(field(), "");
  assert.equal(field().value, "", "emptied, not 0");
  await submitOf(field());
  assert.deepEqual(asked.filter((r) => r.url === "/api/command").at(-1)!.body.settings, {});
  assert.match(text(), /Gespeichert/);
  refuse = true;
  await type(field(), "12.5");
  await submitOf(field());
  assert.deepEqual(asked.filter((r) => r.url === "/api/command").at(-1)!.body.settings, { step: 12.5 });
  assert.match(text(), /Geht nicht\./);
  assert.equal(field().value, "12.5", "what was typed stays");
  await close();
});
const submitOf = async (field: HTMLInputElement) => {
  await act(async () => void field.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await settle();
};

test("meeting settings say in their group that a change was saved, or why not", async () => {
  const Section = (await import("../components/settings/user/meetings")).default;
  const stored = { instructions: "general", prompt: "", retention: "delete", retentionDays: 30, consentRequired: false, consentText: "", glossary: "", languages: [], results: { mode: "off", types: [], taskDatabaseId: null }, defaultConsentText: "", transcription: true };
  let refuse = false;
  server = (_, body) => (body.settings ? (refuse ? new Refused(400, "Nicht erlaubt.") : { ...stored, ...(body.settings as object) }) : stored);
  const close = await show(inSettings(h(Section)));
  const consent = () => document.querySelector<HTMLElement>("#consent [role=switch]")!;
  await act(async () => consent().click());
  await settle();
  assert.match(document.getElementById("consent")!.textContent!, /Gespeichert/);
  assert.doesNotMatch(document.getElementById("audio")!.textContent!, /Gespeichert/);
  refuse = true;
  await act(async () => consent().click());
  await settle();
  assert.match(document.getElementById("consent")!.textContent!, /Nicht erlaubt\./);
  assert.equal(consent().getAttribute("aria-checked"), "true", "back to what the server has");
  await close();
});

test("automatic links: a refused save marks the incomplete rules and goes to the first field", async () => {
  const Section = (await import("../components/settings/user/link-rules")).default;
  server = () => ({});
  const close = await show(inSettings(h(Section)));
  await press("Regel hinzufügen");
  assert.equal(document.querySelector("[aria-invalid=true]"), null, "a new rule is only unfinished");
  await submit();
  assert.match(text(), /Das Muster fehlt\./);
  const field = document.activeElement as HTMLInputElement;
  assert.equal(field.getAttribute("aria-invalid"), "true");
  assert.match(document.getElementById(field.getAttribute("aria-describedby")!)!.textContent!, /Das Muster fehlt\./);
  await close();
});

test("an emptied display name shows the one that still counts", async () => {
  const { ProfileNameRow } = await import("../components/account-security");
  const before = asked.length;
  const close = await show(h(ProfileNameRow, { name: "Ada", onRenamed: () => {} }));
  const field = document.getElementById("profile-name") as HTMLInputElement;
  await type(field, "  ");
  await act(async () => void field.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  assert.equal(field.value, "Ada");
  assert.equal(asked.length, before, "nothing was sent");
  await close();
});

test("a customer's reply: said to have arrived, and a lost connection in the page's words", async () => {
  const TicketClient = (await import("../components/ticket-client")).default;
  const ticket = { title: "Hilfe", subject: "Drucker", created_at: 1, status: [], answers: [], messages: [] };
  server = () => unreachable;
  const close = await show(h(TicketClient, { token: "t", brand: { logo: null, name: "" }, initial: ticket } as unknown as React.ComponentProps<typeof TicketClient>));
  const field = document.querySelector("textarea")!;
  await type(field, "Er druckt wieder.");
  await submit();
  assert.match(text(), /Der Server ist gerade nicht erreichbar/);
  assert.doesNotMatch(text(), /Failed to fetch/);
  assert.equal(field.value, "Er druckt wieder.");
  server = () => ticket;
  await submit();
  assert.match(document.querySelector(".ticket-reply [role=status]")!.textContent!, /Deine Antwort ist beim Team\./);
  assert.equal(document.activeElement, field);
  assert.equal(field.value, "");
  await close();
});

test("links that no longer work lead somewhere", async () => {
  const ResetPassword = (await import("../components/reset-password")).default;
  const EmailChangeLink = (await import("../components/email-change-link")).default;
  const AccountLink = (await import("../components/account-link")).default;
  const SerialUnsubscribe = (await import("../components/serial-unsubscribe")).default;
  const links = () => [...document.querySelectorAll(".login-body a")].map((a) => a.getAttribute("href"));
  let close = await show(h(ResetPassword, { token: "", newLink: true }));
  assert.match(text(), /Link abgelaufen/);
  assert.equal(document.querySelector("input[type=password]"), null);
  assert.deepEqual(links(), ["/login?forgot=1", "/login"]);
  await close();
  close = await show(h(ResetPassword, { token: "" }));
  assert.deepEqual(links(), ["/login"], "no e-mail, no promise of a new link");
  assert.match(text(), /Bitte die Administration/);
  await close();
  for (const element of [h(EmailChangeLink, { token: "t", cancel: false }), h(AccountLink, { token: "t", keep: false })]) {
    server = () => unreachable;
    close = await show(element);
    const go = document.querySelector<HTMLButtonElement>(".login-body button")!;
    await act(async () => go.click());
    await settle();
    assert.ok(document.querySelector(".login-body button"), "without an answer it can be pressed again");
    server = () => new Refused(400, "Der Link ist abgelaufen oder wurde schon benutzt.");
    await act(async () => document.querySelector<HTMLButtonElement>(".login-body button")!.click());
    await settle();
    assert.deepEqual([document.querySelector(".login-body button"), links()], [null, ["/"]]);
    await close();
  }
  close = await show(h(SerialUnsubscribe, { token: "" }));
  assert.match(text(), /schreib dem Absender/);
  await close();
});

test("an invitation that did not load can be loaded again", async () => {
  const module = await import("../components/scheduling/invitation-answer");
  const Answer = (module as unknown as Record<string, React.ComponentType<{ token: string }>>).default ?? Object.values(module)[0];
  server = () => new Refused(503);
  const close = await show(h(Answer as React.ComponentType<{ token: string }>, { token: "t" }));
  server = () => ({ title: "Planung", organizer: "", status: "cancelled", agenda: "", startsAt: 1, duration: 30, timeZone: "UTC", response: null, poll: null, join: null });
  await press(AGAIN);
  assert.match(text(), /Planung/);
  await close();
});

test("one's own booking that did not load can be loaded again, a link that ended cannot", async () => {
  const { BookingManage } = await import("../components/appointments/booking-manage");
  server = () => new Refused(503);
  let close = await show(h(BookingManage, { token: "t" }));
  server = () => ({ state: "cancelled", type: "Erstgespräch", color: "blue", host: "Ada", start: 0, end: 1_800_000, timeZone: "UTC", place: "phone", again: null, canMove: false, lastDay: 0 });
  await press(AGAIN);
  assert.match(text(), /Erstgespräch/);
  await close();
  server = () => new Refused(404, "Dieser Link gilt nicht mehr.");
  close = await show(h(BookingManage, { token: "t" }));
  assert.match(text(), /Dieser Link gilt nicht mehr/);
  assert.equal(button(AGAIN), undefined);
  await close();
});

test("the reach of a tag: without an answer nothing is promised and nothing can be changed", async () => {
  const Section = (await import("../components/settings/user/tags")).default;
  const tag = { id: "t", name: "Wichtig", color: "blue", spaceId: null, parentId: null, icon: null };
  let answer: () => unknown = () => new Refused();
  server = (_, body) => (body.action === "meta.usage" ? answer() : {});
  const close = await show(inSettings(h(Section), { taxonomy: { manage: true, manageSpaces: [], tags: [tag], properties: [] }, spaces: [{ id: "s", name: "Technik" }] } as unknown as Partial<Bootstrap>));
  const open = document.querySelector<HTMLButtonElement>('button[aria-label="Geltungsbereich von Wichtig ändern"]')!;
  assert.ok(open, text().slice(0, 400));
  await act(async () => open.click());
  await settle();
  const change = () => button("Ändern")!;
  assert.match(text(), /Konnte nicht geprüft werden/);
  assert.doesNotMatch(text(), /nichts geht verloren/);
  assert.equal(change().disabled, true);
  answer = () => ({ usage: [], clashes: [] });
  await press(AGAIN);
  assert.match(text(), /nichts geht verloren/);
  assert.equal(change().disabled, false);
  await close();
});

test("a public form sent without its script posts, never into the address", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { FormFlow } = await import("../components/form-flow");
  const TicketClient = (await import("../components/ticket-client")).default;
  const form = renderToStaticMarkup(h(FormFlow, { fields: [], config: { hiddenFields: [], fieldOrder: [], blocks: [], logic: {}, required: [] }, internal: false, members: [], related: {}, onSubmit: async () => {} } as unknown as React.ComponentProps<typeof FormFlow>));
  const ticket = renderToStaticMarkup(h(TicketClient, { token: "t", brand: { logo: null, name: "" }, initial: { title: "", subject: "", created_at: 1, status: [], answers: [], messages: [] } } as unknown as React.ComponentProps<typeof TicketClient>));
  for (const html of [form, ticket]) assert.match(html, /<form[^>]*method="post"[^>]*action="\/api\/auth\/no-script"|<form[^>]*action="\/api\/auth\/no-script"[^>]*method="post"/);
  assert.match(ticket, /<noscript>/);
});
