// The card list's actions on more cards than one request takes
// (components/study/card-list.tsx), against a small server: part after part,
// what went through before a part failed can be undone, and an undo that was
// interrupted goes on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";

registerHooks({
  resolve: (name, context, next) => (name === "next/error" ? { url: "data:text/javascript,export const catchError=()=>({children})=>children", shortCircuit: true } : next(name, context)),
  load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "", shortCircuit: true } : next(url, context)),
});
const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["document", "location", "history", "localStorage", "sessionStorage", "HTMLElement", "HTMLInputElement", "Element", "Node", "NodeFilter", "Event", "CustomEvent", "MutationObserver", "ResizeObserver", "getComputedStyle", "matchMedia", "requestAnimationFrame", "cancelAnimationFrame"])
  g[key] = (win as unknown as Record<string, unknown>)[key];
Object.assign(g, { window: win, EventTarget: win.EventTarget, IS_REACT_ACT_ENVIRONMENT: true });
Object.defineProperty(globalThis, "navigator", { value: { onLine: true, userAgent: "", platform: "" }, configurable: true });

const server = {
  cards: [] as { rowId: string; suspended: boolean }[],
  actions: new Map<string, string[]>(),
  // Called with each action on cards: "fail" answers with an error, "lost" does it and the line goes.
  next: (() => "ok") as (action: string) => "ok" | "fail" | "lost",
  sent: [] as string[],
};
globalThis.fetch = (async (_: string, init?: RequestInit) => {
  const b = JSON.parse(String(init!.body)) as { action: string; op: string; id: string; cards: { rowId: string }[] };
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  if (b.action === "study.cards")
    return answer({ day: "2030-01-01", truncated: false, cards: server.cards.map((c, i) => ({ ...c, sub: "f", kind: "basic", front: `Wort ${i}`, back: "", state: "new", due: null, dueIn: null, interval: null, stability: null, difficulty: null, reps: 0, lapses: 0, buried: false, flag: 0, leech: false })) });
  const how = server.next(b.action);
  server.sent.push(b.action);
  if (how === "fail") return answer({ error: "Gerade nicht." }, 500);
  const set = (ids: string[], on: boolean) => server.cards.filter((c) => ids.includes(c.rowId)).forEach((c) => (c.suspended = on));
  let body: unknown;
  if (b.action === "study.card") {
    const ids = b.cards.map((c) => c.rowId).filter((rowId) => !server.cards.find((c) => c.rowId === rowId)!.suspended);
    set(ids, true);
    const id = `a${server.actions.size}`;
    server.actions.set(id, ids);
    body = { action: { id, changed: ids.length, skipped: b.cards.length - ids.length } };
  } else {
    const ids = server.actions.get(b.id)!;
    if (!ids.length) return answer({ error: "Diese Aktion ist schon rückgängig gemacht." }, 409);
    set(ids, false);
    server.actions.set(b.id, []);
    body = { cards: ids };
  }
  if (how === "lost") throw new TypeError("network");
  return answer(body);
}) as typeof fetch;

const React = await import("react");
const { act, createElement: h } = React;
const { createRoot } = await import("react-dom/client");
const { default: StudyCardList } = await import("../components/study/card-list");

const settle = () => act(async () => new Promise<void>((done) => setTimeout(done, 60)));
const suspended = () => server.cards.filter((c) => c.suspended).length;
async function open(count: number) {
  Object.assign(server, { cards: Array.from({ length: count }, (_, i) => ({ rowId: `r${i}`, suspended: false })), actions: new Map(), next: () => "ok", sent: [] });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(h(StudyCardList, { pageId: "deck", onClose: () => {}, onChanged: () => {} })));
  await settle();
  const press = async (name: string) => {
    const button = [...document.querySelectorAll("button")].find((b) => b.textContent === name);
    assert.ok(button, name);
    await act(async () => button.click());
    await settle();
  };
  await act(async () => document.querySelector<HTMLInputElement>('input[aria-label="Alle gezeigten auswählen"]')!.click());
  return {
    press,
    offers: (name: string) => [...document.querySelectorAll("button")].some((b) => b.textContent === name),
    notice: () => document.querySelector(".study-notice.study-list-notice")?.textContent ?? "",
    page: () => document.body.textContent ?? "",
    close: () => act(async () => root.unmount()),
  };
}

test("all selected cards, in parts; the undo takes back all of them", async () => {
  const list = await open(1201);
  await list.press("Aussetzen");
  assert.equal(suspended(), 1201);
  assert.equal(server.sent.length, 3);
  assert.match(list.notice(), /^1201 Karten ausgesetzt\./);
  await list.press("Rückgängig");
  assert.equal(suspended(), 0);
  assert.match(list.notice(), /^Rückgängig gemacht\./);
  await list.close();
});

test("a part fails: what went through is said and can be undone", async () => {
  const list = await open(1201);
  let parts = 0;
  server.next = () => (++parts === 3 ? "fail" : "ok");
  await list.press("Aussetzen");
  assert.equal(suspended(), 1000);
  assert.match(list.notice(), /^1000 Karten ausgesetzt\./);
  assert.match(list.page(), /Gerade nicht|schiefgelaufen/);
  await list.press("Rückgängig");
  assert.equal(suspended(), 0);
  await list.close();
});

test("an undo whose answer got lost goes on with the other parts at the next try", async () => {
  const list = await open(1201);
  await list.press("Aussetzen");
  let asked = 0;
  server.next = () => (++asked === 1 ? "lost" : "ok");
  await list.press("Rückgängig");
  assert.equal(suspended(), 1000);
  assert.ok(list.offers("Rückgängig"));
  await list.press("Rückgängig");
  assert.equal(suspended(), 0);
  assert.equal(list.offers("Rückgängig"), false);
  await list.close();
});
