import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import { act, createElement, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { formConfigSchema } from "../modules/database-model/form-settings";
import { surveySchema } from "../modules/database-model/survey";
import type { Field } from "../modules/shared/types";

const win = new Window({ url: "https://forms.example.test/" });
win.document.documentElement.lang = "en";
for (const [key, value] of Object.entries({
  window: win, document: win.document, HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement,
  MutationObserver: win.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  after(() => {
    if (original) Object.defineProperty(globalThis, key, original);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.happyDOM.close());
const { hydrateRoot } = await import("react-dom/client");
// The cell editor also imports the view fallback's stylesheet.
const hooks = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { FormFlow } = await import("../modules/forms/ui/form-flow");
const { SurveyRunner } = await import("../modules/forms/ui/survey-runner");
const { default: TicketClient } = await import("../modules/forms/ui/ticket-client");
hooks.deregister();

async function hydrate(t: TestContext, ui: ReactElement) {
  const host = document.body.appendChild(document.createElement("div"));
  host.innerHTML = renderToString(ui);
  const controls = host.querySelectorAll("input, textarea, select, button");
  assert.ok(controls.length);
  for (const control of controls) assert.ok(control.hasAttribute("disabled"), control.outerHTML);
  const form = host.querySelector("form");
  if (form) assert.equal(form.getAttribute("method"), "dialog");
  const errors: unknown[] = [];
  await act(async () => {
    const root = hydrateRoot(host, ui, { onRecoverableError: (error) => errors.push(error) });
    t.after(async () => {
      await act(async () => root.unmount());
      host.remove();
    });
  });
  assert.deepEqual(errors, []);
  assert.equal(host.querySelector("form"), form, "React kept the server-rendered form");
  return host;
}

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "due", name: "Due", type: "date" },
  { id: "doc", name: "Attachment", type: "files" },
  { id: "topic", name: "Topic", type: "select", options: ["One", "Two", "Three"] },
];

test("form text, date, picker and submit become usable together after hydration", async (t) => {
  const host = await hydrate(t, createElement(FormFlow, { fields, config: formConfigSchema.parse({}), submitLabel: "Send", onSubmit: async () => {} }));
  for (const selector of ["input[type=text]", "input[type=date]", "input[type=file]", ".files-input-choose", "select", "button.primary"]) {
    assert.equal(host.querySelector<HTMLInputElement>(selector)?.disabled, false, selector);
  }
});

for (const welcome of [false, true]) {
  test(`survey with welcome=${welcome} enables questions and retains focus after starting`, async (t) => {
    const survey = surveySchema.parse({
      enabled: true, welcome: { enabled: welcome },
      items: [
        { kind: "question", id: "name", field: "title", type: "short" },
        { kind: "question", id: "choice", field: "topic", type: "single", randomize: true },
        { kind: "question", id: "file", field: "doc", type: "file" },
      ],
    });
    const texts = { title: "Survey", description: "", submitLabel: "Send", successTitle: "Thanks", successMessage: "" };
    const host = await hydrate(t, createElement(SurveyRunner, { titled: true, fields, survey, texts, onSubmit: async () => {} }));
    if (welcome) {
      await act(async () => host.querySelector("button")!.click());
      assert.equal(document.activeElement, host.querySelector("h1"));
    }
    assert.equal(host.querySelectorAll("input:not([disabled])").length, 5);
    assert.equal(host.querySelector<HTMLButtonElement>("form button.primary")?.disabled, false);
  });
}

test("ticket keeps the draft until a new customer reply appears in the response", async (t) => {
  const previous = { id: "old", team: false, name: "", body: "Hello", created_at: 1 };
  const initial = { title: "Support", subject: "Ticket", created_at: 0, status: [], answers: [], messages: [previous] };
  const host = await hydrate(t, createElement(TicketClient, { token: "example", initial }));
  const input = host.querySelector("textarea")!;
  assert.equal(input.disabled, false);
  await act(async () => {
    Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Hello");
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  const send = host.querySelector("button")!;
  assert.equal(send.disabled, false);
  t.mock.method(globalThis, "fetch", async () => Response.json(initial), { times: 1 });
  await act(async () => send.click());
  assert.ok(host.querySelector("[role=alert]"));
  assert.equal(input.value, "Hello");
  t.mock.method(globalThis, "fetch", async () => Response.json({ ...initial, messages: [previous, { ...previous, id: "new" }] }));
  await act(async () => send.click());
  assert.equal(input.value, "");
  assert.equal(host.querySelectorAll(".ticket-messages li").length, 2);
});
