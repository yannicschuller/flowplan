// The colour of a device calendar in the settings
// (modules/calendar/ui/device-calendars-settings.tsx): the old colour picked
// again while another one is being saved is the choice that stays.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { z } from "zod";

const win = new Window({ url: "https://flowplan.test/" });
const browser = {
  window: win, document: win.document, navigator: win.navigator,
  HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event,
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [name, value] of Object.entries(browser)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { DeviceCalendarRows } = await import("../modules/calendar/ui/device-calendars-settings");

const OLD = "#aa0000",
  NEW = "#00bb00";
const wait = (ms: number) => act(async () => await new Promise((done) => setTimeout(done, ms)));

// The settings with one calendar; the server keeps what it is sent, and its
// first answer waits for `release`.
async function mount() {
  const server = { color: OLD, sent: new Array<string>(), refuse: false };
  let release = () => {};
  const first = new Promise<void>((done) => {
    release = done;
  });
  mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const { color } = z.object({ color: z.string() }).parse(JSON.parse(String(init.body)));
    server.sent.push(color);
    if (server.refuse) return Response.json({ error: "No" }, { status: 400 });
    server.color = color;
    if (server.sent.length === 1) await first;
    return Response.json({ ok: true });
  });
  function Settings() {
    const [color, setColor] = React.useState(OLD);
    const link = { deviceId: "d", deviceName: "Phone", platform: "ios", calendarId: "c", title: "Work", account: null, customColor: color, databaseId: "b", databaseTitle: "Work", lastSync: null, count: 1 };
    return React.createElement(DeviceCalendarRows, { devices: { links: [link], load: async () => setColor(server.color) }, onError: () => {} });
  }
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(Settings)));
  const field = host.querySelector("input");
  assert.ok(field);
  const pick = (color: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")?.set?.call(field, color);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  return { server, field, pick, release, unmount: () => act(async () => root.unmount()) };
}

test("the old colour picked again while the new one is being saved is kept", async () => {
  const { server, field, pick, release, unmount } = await mount();
  await pick(NEW);
  await wait(650);
  assert.deepEqual(server.sent, [NEW]);
  await pick(OLD);
  await act(async () => release());
  await wait(700);
  assert.deepEqual(server.sent, [NEW, OLD]);
  assert.equal(server.color, OLD);
  assert.equal(field.value, OLD);
  await unmount();
});

test("the colour the calendar has sends nothing, a refused one can be picked again", async () => {
  const { server, pick, release, unmount } = await mount();
  release();
  await pick(NEW);
  await pick(OLD);
  await wait(650);
  assert.deepEqual(server.sent, []);
  server.refuse = true;
  await pick(NEW);
  await wait(650);
  await pick(NEW);
  await wait(650);
  assert.deepEqual(server.sent, [NEW, NEW]);
  await unmount();
});
