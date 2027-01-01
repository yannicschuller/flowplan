// Buttons whose work takes a moment: a second press in that time does not
// start it again, and the pressed button says that it works – a notebook's
// "Blatt hinzufügen" and what a meeting's page sends
// (components/use-once.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, mount, pass } from "./helpers/react-page";
import { createElement as h } from "react";

type Call = { body: Record<string, unknown>; answer: (value: unknown) => Promise<void> };
const calls: Call[] = [];
let read: (url: string) => unknown = () => ({});
globalThis.fetch = ((url: string, init?: RequestInit) => {
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  if (!body) return Promise.resolve(Response.json(read(String(url))));
  return new Promise<Response>((done) =>
    calls.push({
      body,
      answer: async (value) => {
        done(Response.json(value));
        await pass(60);
      },
    }),
  );
}) as typeof fetch;

const { default: NotebookView } = await import("../components/notebook/notebook-view");
const { default: MeetingScreen } = await import("../components/scheduling/meeting-view");
const { DEFAULT_PAPER } = await import("../lib/notebook-paper");
const { emptyInk } = await import("../lib/ink/model");

// Two presses in the same moment: before anything could be drawn.
const twice = async (button: HTMLButtonElement) => {
  await act(async () => {
    button.click();
    button.click();
  });
  await pass();
};

test("a notebook gets one sheet per press, and the buttons say that it is on its way", async (t) => {
  calls.length = 0;
  const sheet = (id: string) => ({ id, position: 0, paper: {}, background: null, ink: emptyInk(), version: 0 });
  const notebook = { paper: DEFAULT_PAPER, sheets: [sheet("a")], canEdit: true, outline: [], attachments: [], updatedAt: 1 };
  const { host, draw, end } = mount();
  t.after(end);
  await draw(h(NotebookView, { pageId: "11111111-1111-4111-8111-111111111111", userId: "u", title: "Heft", notebook, editable: true, onError: () => {} }));
  await pass();
  const add = () => host.querySelector<HTMLButtonElement>(".notebook-add-end")!;
  await twice(add());
  const added = () => calls.filter((c) => c.body.action === "notebook.sheet.add");
  assert.equal(added().length, 1);
  assert.equal(add().disabled, true);
  assert.equal(add().getAttribute("aria-busy"), "true");
  await added()[0].answer({ ...notebook, updatedAt: 2, sheets: [sheet("a"), sheet("b")], created: ["b"] });
  // Ready for the next one.
  assert.equal(add().disabled, false);
  assert.equal(add().hasAttribute("aria-busy"), false);
  await act(async () => add().click());
  assert.equal(added().length, 2);
});

test("a meeting's time is taken once, and its button turns until the meeting is set", async (t) => {
  calls.length = 0;
  const id = "22222222-2222-4222-8222-222222222222";
  const at = Date.UTC(2026, 9, 15, 9);
  const slot = (key: string, startsAt: number) => ({ id: key, start: "", startsAt, yes: 2, maybe: 0, no: 0, mine: null });
  let meeting: Record<string, unknown> = {
    id, workspaceId: "w", spaceId: null, title: "Jour fixe", agenda: "", start: "", timeZone: "UTC", duration: 30, rule: null, startsAt: at, endsAt: null, status: "poll",
    organizer: { id: "u", name: "Mara" }, attendees: [], me: { organizer: true, moderator: true, attendee: null, response: null }, pageId: null, calendar: null, next: null, running: false,
    remindMin: 10, link: "", calls: false, guestLinks: false, guest: null, poll: [slot("s1", at), slot("s2", at + 3_600_000)], waiting: [],
  };
  read = (url) => (url.includes("/api/scheduling/meeting?") ? meeting : { meetings: [], rooms: [], polls: [] });
  const { host, draw, end } = mount();
  t.after(end);
  const ctx = { workspaceId: "w", me: { id: "u", name: "Mara" }, members: [], spaces: [], guestLinks: false, mail: false };
  await draw(h(MeetingScreen, { ctx, selected: id, databases: [], navigate: () => {}, openPage: () => {} }));
  await pass(60);
  const takes = () => [...host.querySelectorAll<HTMLButtonElement>("button[aria-label^='Diese Zeit nehmen']")];
  assert.equal(takes().length, 2);
  await twice(takes()[0]);
  assert.deepEqual(calls.map((c) => [c.body.action, c.body.slotId]), [["scheduling.decide", "s1"]]);
  assert.deepEqual(takes().map((b) => [b.disabled, b.getAttribute("aria-busy")]), [[true, "true"], [true, null]]);
  meeting = { ...meeting, status: "scheduled", poll: null };
  await calls[0].answer({ ok: true });
  assert.equal(takes().length, 0);
  assert.equal(calls.length, 1);
});
