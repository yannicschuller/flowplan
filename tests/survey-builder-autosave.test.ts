import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import { act, createElement as h, Profiler } from "react";
import { z } from "zod";
import { formConfigSchema } from "../modules/database-model/form-settings";
import { isQuestion, surveySchema } from "../modules/database-model/survey";

const win = new Window({ url: "https://forms.example.test/" });
win.document.documentElement.lang = "en";
const globals = {
  window: win, document: win.document, Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement,
  HTMLTextAreaElement: win.HTMLTextAreaElement, MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [name, value] of Object.entries(globals)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}
after(() => win.happyDOM.close());

const { createRoot } = await import("react-dom/client");
const { QueryBoundary } = await import("../modules/ui/ui/query-boundary");
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
const cssLoader = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { SurveyBuilder } = await import("../modules/forms/ui/survey-builder").finally(() => cssLoader.deregister());

const saveCommand = z.object({
  action: z.literal("survey.save"),
  version: z.number().int(),
  questions: z.object({ opening: z.object({ title: z.string() }) }),
  survey: surveySchema,
});

const draftItems = [
  {
    kind: "question", id: "matrix", type: "matrix", title: "Rate each", field: "new:a",
    rows: [{ field: "new:a", label: "One" }, { field: "new:b", label: "Two" }], columns: ["Yes", "No"],
  },
  {
    kind: "question", id: "follow", type: "short", title: "Why?", field: "new:follow",
    showIf: { field: "new:b", op: "is", value: "Yes" },
  },
];

async function startSave(t: TestContext, withDrafts = false) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    if (host.hasChildNodes()) await act(async () => root.unmount());
    host.remove();
  });

  const opening = { kind: "question", id: "opening", type: "short", title: "Original title", field: "existing" };
  const items = withDrafts ? [opening, ...draftItems] : [opening];
  const config = formConfigSchema.parse({ survey: { enabled: true, items } });
  const fields = withDrafts
    ? { existing: "existing", "new:a": "row-a", "new:b": "row-b", "new:follow": "follow-up" }
    : { existing: "existing" };
  const firstResponse = Promise.withResolvers<{ fields: typeof fields }>();
  const requests: z.infer<typeof saveCommand>[] = [];
  const stored: string[] = [];
  let serverVersion = 7;
  const builder = h(SurveyBuilder, {
    pageTitle: "Survey", version: 7, editable: true, rows: [],
    fields: [{ id: "existing", name: opening.title, type: "text" }],
    form: { token: "survey", enabled: 1, internal: 1, anonymous: 0, config },
    onForm() {},
    act(body) {
      const request = saveCommand.parse(body);
      requests.push(request);
      if (request.version !== serverVersion) return Promise.resolve(null);
      serverVersion++;
      stored.push(request.questions.opening.title);
      if (requests.length === 1) return firstResponse.promise;
      const ids = request.survey.items.filter(isQuestion).flatMap(q => [q.field, ...q.rows.map(row => row.field)]);
      return Promise.resolve({ fields: Object.fromEntries(ids.map(id => [id, id])) });
    },
  });
  let commits = 0;
  await act(async () => {
    root.render(h(Profiler, { id: "survey", onRender: () => { commits++; } },
      h(QueryBoundary, { children: h(LocaleProvider, { locale: "en", children: builder }) })));
  });
  const rename = (title: string) => act(async () => {
    const input = host.querySelector('textarea[aria-label="Question"]');
    assert.ok(input instanceof HTMLTextAreaElement);
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    assert.ok(setter);
    setter.call(input, title);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await rename("First edit");
  await act(async () => t.mock.timers.tick(899));
  assert.equal(requests.length, 0);
  await act(async () => t.mock.timers.tick(1));
  assert.deepEqual(requests.map(r => r.version), [7]);
  assert.deepEqual(stored, ["First edit"]);

  const close = async (timing: "on acknowledgement" | "after commit") => {
    assert.equal(requests.length, 1);
    const commitsBeforeResponse = commits;
    await act(async () => {
      firstResponse.resolve({ fields });
      await firstResponse.promise;
      assert.equal(requests.length, 1, "the second debounce has not fired");
      if (timing === "on acknowledgement") root.unmount();
    });
    if (timing === "after commit") {
      assert.ok(commits > commitsBeforeResponse, "React committed the acknowledgement before closing");
      await act(async () => root.unmount());
    }
    const sentOnClose = requests.length;
    await act(async () => t.mock.timers.tick(900));
    assert.equal(requests.length, sentOnClose, "no delayed save after closing");
  };
  return { rename, close, requests, stored };
}

for (const timing of ["on acknowledgement", "after commit"] as const) {
  test(`survey close ${timing} persists the newer rename at version 8`, async (t) => {
    const { rename, close, requests, stored } = await startSave(t);
    await rename("Newer edit");
    await close(timing);
    assert.deepEqual(requests.map(r => r.version), [7, 8]);
    assert.deepEqual(stored, ["First edit", "Newer edit"]);
    assert.deepEqual(requests[1].survey.items.map(item => isQuestion(item) && item.field), ["existing"]);
  });

  test(`survey close ${timing} without a newer edit does not repeat the save`, async (t) => {
    const { close, requests, stored } = await startSave(t);
    await close(timing);
    assert.deepEqual(requests.map(r => r.version), [7]);
    assert.deepEqual(stored, ["First edit"]);
  });
}

test("survey close on acknowledgement uses the returned IDs for new questions, matrix rows and conditions", async (t) => {
  const { rename, close, requests, stored } = await startSave(t, true);
  const drafts = requests[0].survey.items.filter(isQuestion);
  assert.deepEqual(drafts.map(q => q.field), ["existing", "new:a", "new:follow"]);
  assert.deepEqual(drafts[1].rows.map(row => row.field), ["new:a", "new:b"]);
  assert.equal(drafts[2].showIf?.field, "new:b");
  await rename("Newer edit");
  await close("on acknowledgement");
  assert.deepEqual(requests.map(r => r.version), [7, 8]);
  assert.deepEqual(stored, ["First edit", "Newer edit"]);
  const questions = requests[1].survey.items.filter(isQuestion);
  assert.deepEqual(questions.map(q => q.field), ["existing", "row-a", "follow-up"]);
  assert.deepEqual(questions[1].rows.map(row => row.field), ["row-a", "row-b"]);
  assert.equal(questions[2].showIf?.field, "row-b");
});
