import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";

const slot = { id: "time", startsAt: 1_800_000_000_000, vote: "maybe" };
const previous = Promise.withResolvers<void>();
const requests: string[] = [];
const slowRead = Promise.withResolvers<void>();
const delayedRead = Promise.withResolvers<void>();
const win = new Window({
  url: "https://flowplan.test/",
  settings: { fetch: { interceptor: {
    async beforeAsyncRequest({ request, window }) {
      const url = new URL(request.url);
      const token = url.searchParams.get("t");
      requests.push(url.pathname);
      if (url.pathname === "/api/meet/invite") {
        if (token === "previous") await previous.promise;
        if (token === "broken") return Promise.reject({ message: "private participant" });
        return window.Response.json({
          title: token, agenda: "", organizer: "", startsAt: 1_800_000_000_000, duration: 30,
          timeZone: "UTC", status: token === "poll" ? "poll" : "scheduled", response: "needs", poll: token === "poll" ? [slot] : null,
        });
      }
      if (url.pathname === "/api/meet/vote") {
        if (requests.filter((entry) => entry === url.pathname).length === 1) return Promise.reject("private participant");
        return window.Response.json({ poll: [{ ...slot, vote: "yes" }] });
      }
      if (url.pathname === "/api/meet/respond") {
        const count = requests.filter((entry) => entry === url.pathname).length;
        if (count === 1) return window.Response.json({ error: "Invitation expired." }, { status: 404 });
        if (count === 2) return window.Response.json({ response: "accepted" });
        return Promise.reject(null);
      }
      if (url.pathname === "/api/scheduling/meetings") return window.Response.json({ meetings: [] });
      if (url.pathname === "/api/scheduling/meeting") {
        const count = requests.filter((entry) => entry === url.pathname).length;
        if (count === 2) await slowRead.promise;
        if (count === 3) await delayedRead.promise;
        return window.Response.json({
          id: "test", title: `Meeting ${count}`, agenda: "", status: "poll", me: { attendee: false, moderator: false },
          waiting: [], attendees: [], calls: false, guestLinks: false,
        });
      }
      assert.fail(url.pathname);
    },
  } } },
});
win.document.documentElement.lang = "en";
for (const [key, value] of Object.entries({
  window: win, document: win.document, fetch: win.fetch.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
  location: win.location, Event: win.Event, CustomEvent: win.CustomEvent, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node,
})) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.happyDOM.close());
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { InvitationAnswer } = await import("../modules/scheduling/ui/invitation-answer");

function invitation(t: TestContext) {
  requests.length = 0;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return (token: string) => act(async () => root.render(createElement(InvitationAnswer, { token })));
}

test("switching invitation tokens isolates the current participant from late replies and failed loads", async (t) => {
  const render = invitation(t);
  t.after(() => previous.resolve());
  await render("previous");
  await render("current");
  await act(async () => previous.resolve());
  assert.equal(document.querySelector("h1")?.textContent, "current");
  await render("broken");
  assert.equal(document.querySelector("button")?.textContent, undefined);
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "Unknown error.");
  assert.deepEqual(requests, Array(3).fill("/api/meet/invite"));
});

test("invitation answers keep refusal details and replace stale success or error messages", async (t) => {
  await invitation(t)("current");
  const [yes, , no] = document.querySelectorAll("button");
  await act(async () => yes.click());
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "Invitation expired.");
  await act(async () => yes.click());
  assert.equal(document.querySelector('[role="alert"]')?.textContent, undefined);
  assert.equal(yes.getAttribute("aria-pressed"), "true");
  assert.equal(document.querySelector('[role="status"]')?.textContent, "Your answer is saved.");
  await act(async () => no.click());
  assert.equal(document.querySelector('[role="status"]')?.textContent, undefined);
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "Unknown error.");
  assert.equal(yes.getAttribute("aria-pressed"), "true");
});

test("a failed poll vote keeps the previous vote private and allows retry", async (t) => {
  await invitation(t)("poll");
  const select = document.querySelector("select");
  assert.ok(select);
  const vote = () => act(async () => {
    select.value = "yes";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await vote();
  assert.equal(select.value, "maybe");
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "Unknown error.");
  await vote();
  assert.equal(select.value, "yes");
  assert.equal(document.querySelector('[role="alert"]')?.textContent, undefined);
  assert.equal(document.querySelector('[role="status"]')?.textContent, "Your vote is saved.");
});

test("meeting refreshes allow slow reads to finish and ignore older results after a newer reply", async (t) => {
  const css = registerHooks({
    load(url, context, next) {
      return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
    },
  });
  const { default: MeetingScreen } = await import("../modules/scheduling/ui/meeting-view").finally(() => css.deregister());
  requests.length = 0;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    slowRead.resolve();
    delayedRead.resolve();
    await act(async () => root.unmount());
    host.remove();
  });
  const ctx = { workspaceId: "workspace", me: { id: "member", name: "Person" }, spaces: [], members: [], guestLinks: false, mail: false };
  await act(async () => root.render(createElement(MeetingScreen, { ctx, selected: "test", databases: [], navigate: assert.fail, openPage: assert.fail })));
  const title = () => host.querySelector("#mv-title")?.textContent;
  const signal = () => act(async () => {
    win.dispatchEvent(new win.CustomEvent("flowplan:calls-changed", { detail: ["meeting:test"] }));
  });
  assert.equal(title(), "Meeting 1");
  await signal();
  await signal();
  await act(async () => slowRead.resolve());
  assert.equal(title(), "Meeting 2");
  await signal();
  assert.equal(title(), "Meeting 4");
  await act(async () => delayedRead.resolve());
  assert.equal(title(), "Meeting 4");
});
