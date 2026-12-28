import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import type { ReactNode } from "react";
import { Window } from "happy-dom";

const calls: { url: string; body: string }[] = [];
const replies: (() => Promise<InstanceType<typeof win.Response>>)[] = [];
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request }) {
      const url = new URL(request.url);
      calls.push({ url: url.pathname + url.search, body: await request.text() });
      const reply = replies.shift();
      assert.ok(reply, url.pathname);
      return reply();
    },
  } } },
});
win.document.documentElement.lang = "en";
for (const [key, value] of Object.entries({
  window: win, document: win.document, fetch: win.fetch.bind(win), location: win.location, navigator: { userAgent: win.navigator.userAgent, onLine: true },
  HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
  HTMLSelectElement: win.HTMLSelectElement, HTMLOptGroupElement: win.HTMLOptGroupElement,
  Element: win.Element, Node: win.Node, ShadowRoot: win.ShadowRoot, NodeFilter: win.NodeFilter,
  MutationObserver: win.MutationObserver, ResizeObserver: win.ResizeObserver, DOMRect: win.DOMRect,
  Event: win.Event, CustomEvent: win.CustomEvent, FocusEvent: win.FocusEvent, KeyboardEvent: win.KeyboardEvent,
  localStorage: undefined,
  getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
})) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.happyDOM.close());

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QueryBoundary } = await import("../modules/ui/ui/query-boundary");
const { JournalDayBar } = await import("../modules/journal/ui/journal-day-bar");
const { JournalSettingsDialog, JournalReview } = await import("../modules/journal/ui/journal-parts");
const { JournalView } = await import("../modules/journal/ui/journal-view");
const { JournalAiSummary } = await import("../modules/journal/ui/journal-ai-summary");
const { MeetingNoteButton } = await import("../modules/journal/ui/meeting-note-button");
const { JournalDaysPanel } = await import("../modules/journal/ui/journal-days-settings");

function mount(t: TestContext) {
  calls.length = replies.length = 0;
  const errors: string[] = [];
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const render = (children: ReactNode) => act(async () => {
    root.render(h(QueryBoundary, { accountId: "member", children }));
  });
  const props = {
    pageId: "journal", editable: true, onClose() {}, onChanged() {}, onOpen() {},
    onError: (message: string) => errors.push(message),
  };
  return { render, errors, props };
}
function button(label: string) {
  const found = [...document.querySelectorAll("button")].find((b) =>
    b.textContent.trim() === label || b.getAttribute("aria-label") === label);
  assert.ok(found, label);
  return found;
}
function input(label: string) {
  const found = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  assert.ok(found, label);
  return found;
}
const click = (label: string) => act(async () => button(label).click());
const typeText = (field: HTMLInputElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
});
const edit = (label: string, text: string) => typeText(input(label), text);
const trackers = [{ id: "rating", name: "Rating", kind: "scale" as const }];
const settings = { template: "", trackers, locked: false };
const entry = { place: "Home", values: {}, lat: null, lon: null };
const review = async () => win.Response.json({
  days: [{ id: "one", date: "2026-02-02", title: "Day" }], words: 1, done: [], open: 0, trackers: [], images: [], places: [],
});
const refused = async () => win.Response.json({ error: "Access refused." }, { status: 403 });

test("saving a tracker keeps edits typed after submission and sends them on the next save", async (t) => {
  const { render, props } = mount(t);
  const first = Promise.withResolvers<void>();
  t.after(() => first.resolve());
  replies.push(async () => {
    await first.promise;
    return win.Response.json({ ...settings, trackers: [{ ...trackers[0], name: "First" }] });
  }, async () => win.Response.json({ ...settings, trackers: [{ ...trackers[0], name: "Second" }] }));
  await render(h(JournalSettingsDialog, { ...props, settings }));
  await click("Trackers");
  await edit("Tracker name", "First");
  await click("Save trackers");
  await edit("Tracker name", "Second");
  await act(async () => first.resolve());
  assert.equal(input("Tracker name").value, "Second");
  await click("Save trackers");
  assert.deepEqual(calls.map((call) => JSON.parse(call.body).trackers[0].name), ["First", "Second"]);
  assert.doesNotMatch(document.body.textContent, /Not saved/);
});

test("PIN and calendar errors hide secrets and preserve a safe server refusal", async (t) => {
  const { render, props, errors } = mount(t);
  const url = "https://calendar.test/path?token=secret";
  replies.push(async () => win.Response.json({ error: "Invalid PIN 673924" }, { status: 400 }), refused,
    async () => win.Response.json({ databases: [] }), async () => win.Response.json({ error: url }, { status: 400 }));
  await render(h(JournalSettingsDialog, { ...props, settings }));
  await act(async () => document.querySelector<HTMLButtonElement>('[id$="-tab-lock"]')?.click());
  await edit("New PIN", "673924");
  await edit("Repeat PIN", "673924");
  await act(async () => document.querySelector<HTMLButtonElement>(".journal-settings .button.primary")?.click());
  await act(async () => document.querySelector<HTMLButtonElement>(".journal-settings .button.primary")?.click());
  await click("Day bar");
  await edit("iCal-Adresse", url);
  await click("Save");
  assert.deepEqual(errors, ["That did not work.", "Access refused.", "That did not work."]);
  assert.equal(input("iCal-Adresse").value, url);
  assert.equal(calls.length, 4);
  assert.doesNotMatch(calls.map((call) => call.url).join(" "), /secret|673924/);
});

test("day edits stay ordered through draft creation, a refresh and a refused save", async (t) => {
  const { render, props, errors } = mount(t);
  const first = Promise.withResolvers<void>();
  t.after(() => first.resolve());
  const day = () => render(h(JournalDayBar, {
    ...props, trackers, entry: { ...entry }, ensure: async () => true, options: { place: true, events: false },
  }));
  replies.push(async () => {
    await first.promise;
    return win.Response.json({ ...entry, values: { rating: 2 } });
  }, refused, async () => win.Response.json({ ...entry, values: { rating: 2 }, place: "Office" }));
  await day();
  await click("2");
  await click("4");
  await edit("Place", "Office");
  await day();
  assert.equal(calls.length, 1);
  assert.equal(input("Place").value, "Office");
  assert.equal(button("4").getAttribute("aria-pressed"), "true");
  await act(async () => first.resolve());
  assert.deepEqual(errors, ["Access refused."]);
  assert.equal(button("2").getAttribute("aria-pressed"), "true");
  await act(async () => { input("Place").dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
  assert.deepEqual(calls.map((call) => JSON.parse(call.body).entry), [{ values: { rating: 2 } }, { values: { rating: 4 } }, { place: "Office" }]);
});

test("a late existing summary cannot replace another month's review", async (t) => {
  const { render, props } = mount(t);
  const first = Promise.withResolvers<void>();
  t.after(() => first.resolve());
  replies.push(review, review, async () => {
    await first.promise;
    return win.Response.json({ existing: true, id: "march" });
  }, review);
  await render(h(JournalReview, { ...props, today: "2026-03-15" }));
  await click("Month");
  await click("Create monthly summary");
  await click("Earlier");
  await act(async () => first.resolve());
  assert.match(calls[3].url, /from=2026-02-01/);
  assert.equal(button("Create monthly summary").disabled, false);
  assert.doesNotMatch(document.body.textContent, /Open monthly summary/);
});

test("an old roll cannot open another journal's draft and offline retries stop on refusal", async (t) => {
  const { render, props, errors } = mount(t);
  const old = Promise.withResolvers<{ dayId: string; draft: boolean }>();
  const attempts: string[] = [];
  const onRoll = async (id: string) => {
    attempts.push(id);
    if (id === "old") return old.promise;
    if (attempts.length === 2) throw new TypeError("connection");
    return Promise.reject({ message: "private journal" });
  };
  const show = (pageId: string) => render(h(JournalView, { ...props, pageId, days: [], onRoll, onToday() {} }));
  await show("old");
  await show("new");
  await act(async () => old.resolve({ dayId: "draft", draft: true }));
  assert.match(document.body.textContent, /offline/);
  await act(async () => { window.dispatchEvent(new Event("online")); });
  await act(async () => { window.dispatchEvent(new Event("online")); });
  assert.deepEqual(attempts, ["old", "new", "new"]);
  assert.deepEqual(errors, ["That did not work."]);
  assert.equal(document.querySelector<HTMLButtonElement>(".journal-today")?.disabled, true);
});

test("an unavailable clipboard reports failure and a failed AI save keeps the preview retryable", async (t) => {
  const { render, props } = mount(t);
  const opened: string[] = [];
  replies.push(async () => new win.Response("Summary"), async () => Promise.reject({ message: "secret" }),
    async () => win.Response.json({ existing: false, id: "saved" }));
  await render(h(JournalAiSummary, {
    ...props, from: "2026-01-01", to: "2026-01-31", label: "January", existingId: null,
    onSaved() {}, onOpen: (id) => opened.push(id), onDiscard() {},
  }));
  await click("Copy");
  assert.equal(document.querySelector('[role="status"]')?.textContent, "Copying did not work. Please allow access to the clipboard.");
  await click("Save as page");
  assert.equal(document.querySelector('[role="status"]')?.textContent, "That did not work.");
  assert.deepEqual(opened, []);
  await click("Save as page");
  assert.deepEqual(opened, ["saved"]);
});

test("a draft that opens elsewhere never writes a tracker to the old day", async (t) => {
  const { render, props, errors } = mount(t);
  await render(h(JournalDayBar, {
    ...props, entry, trackers, ensure: async () => false, options: { place: false, events: false },
  }));
  await click("2");
  assert.deepEqual(calls, []);
  assert.deepEqual(errors, []);
  assert.equal(button("2").getAttribute("aria-pressed"), "false");
});

test("meeting creation excludes noteId and allows a retry after an opaque rejection", async (t) => {
  const { render, props, errors } = mount(t);
  const event = { title: "Sync", start: "2026-01-01", end: "2026-01-02", timed: false, noteId: "" };
  replies.push(async () => Promise.reject({ message: "private meeting" }), async () => win.Response.json({ id: "note" }));
  await render(h(MeetingNoteButton, { ...props, dayId: "day", event }));
  await click("Create meeting note");
  assert.deepEqual(errors, ["That did not work."]);
  await click("Create meeting note");
  assert.equal("noteId" in JSON.parse(calls[1].body).event, false);
  assert.equal(document.querySelector("a")?.getAttribute("href"), "/#page=note");
});

test("empty day cleanup keeps the selection on refusal and refreshes only after success", async (t) => {
  const { render, props, errors } = mount(t);
  let changes = 0;
  replies.push(async () => Promise.reject("private day"),
    async () => win.Response.json({ days: [{ id: "day", date: "2026-01-01", title: "Day" }] }),
    refused, async () => win.Response.json({ removed: 1 }));
  await render(h(JournalDaysPanel, {
    ...props, mode: "write", keepCompleted: false, onKeepCompleted() {}, busy: false, onMode() {}, onChanged() { changes++; },
  }));
  await click("Find empty days");
  await click("Find empty days");
  await click("Move 1 day to the trash");
  assert.deepEqual(errors, ["That did not work.", "Access refused."]);
  assert.equal(changes, 0);
  await click("Move 1 day to the trash");
  assert.equal(changes, 1);
  assert.deepEqual(JSON.parse(calls[3].body).dayIds, ["day"]);
});

test("a refused relock reports the refusal without refreshing the unlocked journal", async (t) => {
  const { render, props, errors } = mount(t);
  let changes = 0;
  replies.push(refused);
  await render(h(JournalView, {
    ...props, days: [], editable: false, settings: { ...settings, locked: true },
    onRoll: async () => null, onChanged() { changes++; },
  }));
  await click("Lock journal now");
  assert.deepEqual(errors, ["Access refused."]);
  assert.equal(changes, 0);
});

test("bar settings block concurrent writes and keep the committed value after a failed refresh", async (t) => {
  const { render, props, errors } = mount(t);
  const first = Promise.withResolvers<void>();
  t.after(() => first.resolve());
  replies.push(async () => win.Response.json({ databases: [] }), async () => {
    await first.promise;
    return win.Response.json({ ...settings, options: { place: false, events: true } });
  }, refused);
  await render(h(JournalSettingsDialog, { ...props, settings, onChanged: async () => { throw new Error("Refresh failed."); } }));
  await click("Day bar");
  const [place, events] = document.querySelectorAll<HTMLInputElement>('input[role="switch"]');
  await act(async () => place.click());
  assert.equal(events.disabled, true);
  await act(async () => first.resolve());
  assert.equal(place.checked, false);
  assert.equal(events.disabled, false);
  await act(async () => place.click());
  assert.equal(place.checked, false);
  assert.deepEqual(errors, ["Refresh failed.", "Access refused."]);
});

test("a declined place save keeps the latest text and can retry even when it matches the initial place", async (t) => {
  const { render, props, errors } = mount(t);
  const first = Promise.withResolvers<void>();
  t.after(() => first.resolve());
  replies.push(async () => {
    await first.promise;
    return win.Response.json({ ...entry, place: "Office" });
  }, refused, async () => win.Response.json(entry));
  await render(h(JournalDayBar, { ...props, entry, trackers, options: { place: true, events: false } }));
  const blur = () => act(async () => { input("Place").dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
  await edit("Place", "Office");
  await blur();
  await edit("Place", "Home");
  await blur();
  await act(async () => first.resolve());
  assert.equal(input("Place").value, "Home");
  assert.deepEqual(errors, ["Access refused."]);
  await blur();
  assert.deepEqual(calls.map((call) => JSON.parse(call.body).entry.place), ["Office", "Home", "Home"]);
});

test("an AI read with an opaque rejection can retry and keeps the existing page until replacement is confirmed", async (t) => {
  const { render, props } = mount(t);
  const opened: string[] = [];
  replies.push(async () => Promise.reject({ message: "private prompt" }), async () => new win.Response("Preview"),
    async () => win.Response.json({ existing: true, id: "other" }),
    async () => win.Response.json({ existing: false, id: "other", replaced: true }));
  await render(h(JournalAiSummary, {
    ...props, from: "2026-01-01", to: "2026-01-31", label: "January", existingId: null,
    onSaved() {}, onOpen: (id) => opened.push(id), onDiscard() {},
  }));
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "That did not work.");
  await click("Retry");
  await click("Save as page");
  assert.deepEqual(opened, []);
  assert.equal("replace" in JSON.parse(calls[2].body), false);
  await click("Replace with this one");
  assert.equal(JSON.parse(calls[3].body).replace, true);
  assert.deepEqual(opened, ["other"]);
});

test("changing periods ignores a late read failure and reloading the original period does not show obsolete numbers", async (t) => {
  const { render, props, errors } = mount(t);
  const old = Promise.withResolvers<void>();
  const latest = Promise.withResolvers<void>();
  t.after(() => { old.resolve(); latest.resolve(); });
  replies.push(async () => win.Response.json({ days: [] }), async () => {
    await old.promise;
    return refused();
  }, async () => {
    await latest.promise;
    return win.Response.json({ days: [] });
  });
  await render(h(JournalReview, { ...props, today: "2026-03-15" }));
  await click("Earlier");
  await click("Later");
  await act(async () => old.resolve());
  assert.deepEqual(errors, []);
  assert.match(document.body.textContent, /Compiling/);
  await act(async () => latest.resolve());
  assert.match(document.body.textContent, /There are no entries/);
});

test("leaving a period during the refresh after creation does not open its summary over the new period", async (t) => {
  const { render, props } = mount(t);
  const refreshed = Promise.withResolvers<void>();
  t.after(() => refreshed.resolve());
  const opened: string[] = [];
  replies.push(review, review, async () => win.Response.json({ existing: false, id: "march" }), review);
  await render(h(JournalReview, {
    ...props, today: "2026-03-15", onChanged: () => refreshed.promise, onOpen: (id) => opened.push(id),
  }));
  await click("Month");
  await click("Create monthly summary");
  await click("Earlier");
  await act(async () => refreshed.resolve());
  assert.deepEqual(opened, []);
  assert.equal(button("Create monthly summary").disabled, false);
});

test("discarding an AI preview while saving does not navigate when the save finishes", async (t) => {
  const { render, props } = mount(t);
  const first = Promise.withResolvers<void>();
  t.after(() => first.resolve());
  const actions: string[] = [];
  replies.push(async () => new win.Response("Preview"), async () => {
    await first.promise;
    return win.Response.json({ existing: false, id: "saved" });
  });
  await render(h(JournalAiSummary, {
    ...props, from: "2026-01-01", to: "2026-01-31", label: "January", existingId: null,
    onSaved() { actions.push("saved"); }, onOpen() { actions.push("open"); }, onDiscard() { actions.push("discard"); },
  }));
  await click("Save as page");
  await click("Discard");
  await render(null);
  await act(async () => first.resolve());
  assert.deepEqual(actions, ["discard", "saved"]);
});

test("calendar and list switch in memory when local storage is unavailable", async (t) => {
  const { render, props, errors } = mount(t);
  await render(h(JournalView, { ...props, days: [], editable: false, onRoll: async () => null }));
  await click("Calendar");
  assert.equal(button("Calendar").getAttribute("aria-pressed"), "true");
  await click("List");
  assert.equal(button("List").getAttribute("aria-pressed"), "true");
  assert.deepEqual(errors, []);
});

test("Enter starts a single pattern save immediately, reports a refusal and retains a newer draft", async (t) => {
  const { render, props, errors } = mount(t);
  const first = Promise.withResolvers<void>();
  t.after(() => first.resolve());
  const options = { place: true, events: true, dayTitleFormat: "custom" as const, dayTitleCustom: "YYYY" };
  replies.push(async () => {
    await first.promise;
    return refused();
  }, async () => win.Response.json({ ...settings, options: { ...options, dayTitleCustom: "DD" } }));
  await render(h(JournalSettingsDialog, { ...props, settings: { ...settings, options } }));
  await click("Days");
  const field = document.querySelector<HTMLInputElement>('input[aria-labelledby="journal-day-pattern-label"]');
  assert.ok(field);
  const press = (key: string) => act(async () => {
    field.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key }));
  });
  await typeText(field, " MM ");
  await press("Tab");
  assert.equal(calls.length, 0);
  await press("Enter");
  assert.equal(calls.length, 1);
  assert.equal(button("Save").disabled, true);
  await typeText(field, "DD");
  await press("Enter");
  assert.equal(calls.length, 1);
  await act(async () => first.resolve());
  assert.deepEqual(errors, ["Access refused."]);
  assert.equal(field.value, "DD");
  await press("Enter");
  assert.deepEqual(calls.map((call) => JSON.parse(call.body).options.dayTitleCustom), ["MM", "DD"]);
  assert.equal(button("Saved").disabled, true);
});
