import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import type { ReactNode } from "react";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
const requests: string[] = [];
const replies: (() => Promise<Response>)[] = [];
const privateText = "private-credential";
async function fetchStub(input: RequestInfo | URL) {
  requests.push(String(input));
  const reply = replies.shift();
  assert.ok(reply, String(input));
  return reply();
}
class RefusedUpload {
  upload = new win.EventTarget();
  status = 400;
  response = { error: "Choose another PDF." };
  onload: (() => void) | null = null;
  open() {}
  setRequestHeader() {}
  addEventListener() {}
  send() {
    this.upload.dispatchEvent(new win.Event("loadend"));
    this.onload?.();
  }
}
const browser = {
  XMLHttpRequest: RefusedUpload,
  window: win, document: win.document, location: win.location, history: win.history,
  localStorage: win.localStorage, navigator: { userAgent: "test" }, fetch: fetchStub,
  HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
  HTMLSelectElement: win.HTMLSelectElement, Element: win.Element, Node: win.Node, ShadowRoot: win.ShadowRoot,
  Event: win.Event, CustomEvent: win.CustomEvent, MouseEvent: win.MouseEvent, KeyboardEvent: win.KeyboardEvent,
  FocusEvent: win.FocusEvent, ResizeObserver: win.ResizeObserver, MutationObserver: win.MutationObserver,
  getComputedStyle: win.getComputedStyle.bind(win), requestAnimationFrame: win.requestAnimationFrame.bind(win),
  cancelAnimationFrame: win.cancelAnimationFrame.bind(win), IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(browser)) {
  const old = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  after(() => {
    if (old) Object.defineProperty(globalThis, key, old);
    else Reflect.deleteProperty(globalThis, key);
  });
}
after(() => win.happyDOM.close());

const { act, createElement: h, StrictMode } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ApiError, setErrorToaster } = await import("../modules/ui/ui/ui");
const { ImportWizard } = await import("../modules/import-export/ui/import-wizard");
const { ImportBookStack } = await import("../modules/import-export/ui/import-bookstack");
const { takeDatabaseImport } = await import("../modules/import-export/ui/pending-database-import");
const { MarkdownExportSettings } = await import("../modules/import-export/ui/markdown-export-settings");
const { MarkdownRecordsImport } = await import("../modules/import-export/ui/markdown-records-import");
const { SheetDatabaseUpload, SheetPicker } = await import("../modules/import-export/ui/sheet-records-import");
const { PresetManager, PrintDialogHost, requestPrint } = await import("../modules/import-export/ui/print-dialog");
const { PageExportDialog } = await import("../modules/import-export/ui/page-export");
const { SpaceGitExport } = await import("../modules/import-export/ui/space-git-export");
const { actionMessage, importMessage, importResponse } = await import("../modules/import-export/ui/action-error");

const messages: string[] = [];
function record(message: string) {
  messages.push(message);
}
function mount(t: TestContext, node: ReactNode) {
  messages.length = requests.length = replies.length = 0;
  const clear = setErrorToaster((e) => record(e.detail || e.title));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    clear();
    host.remove();
    assert.doesNotMatch(messages.join(" "), /private-credential/);
    assert.equal(replies.length, 0);
  });
  return act(async () => root.render(node));
}

const body = () => document.body.textContent;
function field(selector: string) {
  const input = document.querySelector(selector);
  assert.ok(input instanceof HTMLInputElement, selector);
  return input;
}
const edit = (selector: string, value: string) => act(async () => {
  const input = field(selector);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const click = (label: string) => act(async () => {
  const button = [...document.querySelectorAll("button")].find((item) => item.textContent.trim() === label);
  assert.ok(button, label);
  button.click();
});
function sendForm() {
  const form = document.querySelector("form");
  assert.ok(form);
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}
const submit = (twice = false) => act(async () => {
  sendForm();
  if (twice) sendForm();
});
const pick = (...files: File[]) => act(async () => {
  const input = field('input[type="file"]');
  Object.defineProperty(input, "files", { configurable: true, value: files });
  input.dispatchEvent(new Event("change", { bubbles: true }));
});
const refused = async () => Response.json({ error: "Choose a writable space." }, { status: 403 });
const secret = async () => { throw new Error(privateText); };
const unexpected = () => assert.fail("unexpected callback");
const wizard = {
  workspace: { id: "w", name: "Work" }, spaces: [{ id: "s", name: "Team" }], canWrite: true,
  importLimit: null, onRefresh: secret, onClose: unexpected, onAnki: unexpected, onSlack: unexpected,
};

test("client errors stay private, while refusals and proxy limits explain the remedy", async () => {
  assert.equal(actionMessage(new Error(privateText)), "That did not work.");
  assert.equal(actionMessage(new ApiError(privateText, 503)), "That did not work.");
  assert.equal(actionMessage(new ApiError("Use another file.", 422)), "Use another file.");
  assert.equal(actionMessage(new ApiError("https://host/private", 422)), "That did not work.");
  await assert.rejects(importResponse(new Response("proxy", { status: 413 })), (cause) => {
    const message = importMessage(cause, { mb: 64, admin: false, fixed: true, more: false });
    assert.match(message, /64 MB/);
    assert.match(message, /smaller ZIPs/);
    return true;
  });
});

test("printing starts in the gesture and observes sync and async failures with or without a host", async (t) => {
  messages.length = 0;
  const clear = setErrorToaster((e) => record(e.detail || e.title));
  t.after(clear);
  let runs = 0;
  requestPrint({ kind: "page", run() { runs++; throw new Error(privateText); } });
  assert.equal(runs, 1);
  requestPrint({ kind: "page", run: async () => { runs++; throw new Error(privateText); } });
  assert.equal(runs, 2);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(messages.length, 2);
  assert.doesNotMatch(messages.join(" "), /private-credential/);
  await mount(t, h(PrintDialogHost, {
    settings: undefined, workspace: undefined, workspaceId: "w", owner: false,
    command() { throw new Error(privateText); },
  }));
  await act(async () => requestPrint({ kind: "page", run() { runs++; } }));
  await act(async () => {
    sendForm();
    assert.equal(runs, 3);
  });
  assert.equal(messages.length, 1);
});

test("a file read error allows another selection and a refresh error never repeats the accepted import", async (t) => {
  let writes = 0;
  await mount(t, h(ImportWizard, { ...wizard, mutate: async () => ({ id: String(++writes) }) }));
  const unreadable = new File(["a"], "moved.csv");
  Object.defineProperty(unreadable, "slice", { value: () => ({ text: secret }) });
  await pick(unreadable);
  assert.match(body(), /moved.csv/);
  assert.doesNotMatch(body(), /private-credential/);
  await pick(new File(["# Notes"], "notes.md"));
  await submit(true);
  assert.equal(writes, 1);
  assert.match(body(), /1 page created/);
  assert.doesNotMatch(body(), /Nothing was imported|private-credential/);
});

test("a batched CSV stays queued exactly once when refreshing the created database fails", async (t) => {
  let writes = 0;
  let closed = 0;
  await mount(t, h(ImportWizard, { ...wizard, mutate: async () => { writes++; return { id: "db" }; }, onClose() { closed++; } }));
  const csv = new File(["title\n" + "row\n".repeat(5001)], "batch.csv");
  await pick(csv);
  await submit(true);
  assert.equal(writes, 1);
  assert.equal(closed, 1);
  assert.equal(location.hash, "#page=db");
  assert.equal(takeDatabaseImport("db"), csv);
  assert.equal(takeDatabaseImport("db"), undefined);
});

test("a rejected write keeps Markdown choices for retry, and a rejected completion cannot repeat it", async (t) => {
  let closed = 0;
  let completed = 0;
  const node = h(MarkdownRecordsImport, {
    pageId: "p", files: [new File(["text"], "notes.md")], onClose() { closed++; }, onError: record,
    async onDone() { completed++; throw new Error(privateText); },
  });
  const render = mount(t, node);
  replies.push(async () => Response.json({ records: 1, existing: 0, matched: [], missing: [], skipped: [] }), refused, async () => Response.json({ created: 1, updated: 0 }));
  await render;
  await submit(true);
  assert.deepEqual(messages, ["Choose a writable space."]);
  assert.equal(closed, 0);
  await submit(true);
  await submit();
  assert.equal(requests.length, 3);
  assert.equal(completed, 1);
  assert.equal(closed, 1);
});

test("a StrictMode replay posts the workbook once, and retry uses the same sheet", async (t) => {
  const created: string[] = [];
  let done = 0;
  const render = mount(t, h(StrictMode, {}, h(SheetDatabaseUpload, {
    files: [new File(["cells"], "book.xlsx")], place: { spaceId: "s", parentId: null },
    onCreated(page) { created.push(page.id); }, onDone() { done++; }, onError: record,
  })));
  replies.push(async () => Response.json({ sheets: ["One", "Two"] }), refused, async () => Response.json({ id: "sheet" }));
  await render;
  assert.equal(requests.length, 1);
  await act(async () => field('input[value="1"]').click());
  await submit(true);
  assert.equal(field('input[value="1"]').checked, true);
  assert.deepEqual(messages, ["Choose a writable space."]);
  await submit();
  assert.deepEqual(created, ["sheet"]);
  assert.equal(done, 1);
  assert.equal(requests.length, 3);
});

test("a rejected sheet action reports once and re-enables the form", async (t) => {
  let attempts = 0;
  await mount(t, h(SheetPicker, {
    title: "Sheets", hint: "", action: "Choose", sheets: ["One"], onClose: unexpected,
    async onChoose() { attempts++; throw new Error(privateText); },
  }));
  await submit(true);
  assert.equal(attempts, 1);
  assert.doesNotMatch(body(), /private-credential/);
  await submit();
  assert.equal(attempts, 2);
});

test("a failed page export keeps the dialog open and shows only an actionable server refusal", async (t) => {
  await mount(t, h(PageExportDialog, { page: { id: "p", kind: "document", title: "Notes" }, legacy: unexpected, onClose: unexpected }));
  replies.push(secret, refused);
  await submit();
  assert.match(body(), /Export failed/);
  assert.doesNotMatch(body(), /private-credential/);
  await submit();
  assert.match(body(), /Choose a writable space/);
});

test("BookStack keeps credentials on a refused start and clears them only once a job exists", async (t) => {
  const jobs: string[] = [];
  await mount(t, h(ImportBookStack, {
    workspaceId: "w", spaceId: "s", canWrite: true, busy: false, onError: record,
    async wait(job) { jobs.push(job); return { books: 1, warnings: [] }; }, onImported: secret,
  }));
  await edit('input[type="url"]', "https://books.test");
  await edit("#import-bookstack-id", "token-id");
  await edit("#import-bookstack-secret", privateText);
  replies.push(async () => Response.json({ error: privateText }, { status: 400 }), async () => Response.json({ shelves: [], books: [{ id: 1, name: "Book" }] }),
    async () => Response.json({ job: "preview" }), async () => Response.json({}), async () => Response.json({ job: "import" }));
  await click("Load shelves and books");
  assert.deepEqual(messages, ["Import failed."]);
  await click("Load shelves and books");
  await click("Check");
  await click("Import");
  assert.equal(field("#import-bookstack-secret").value, privateText);
  await click("Import");
  assert.deepEqual(jobs, ["preview", "import"]);
  assert.equal(field("#import-bookstack-secret").value, "");
});

test("Git export keeps the token for retry without displaying it in a rejection", async (t) => {
  const render = mount(t, h(SpaceGitExport, { spaceId: "s", onError: record }));
  const settings = { available: true, configured: true, url: "https://git.test/team", branch: "main", username: "owner", frequency: "daily", history: false, allowedHosts: [] };
  replies.push(async () => Response.json(settings), async () => Response.json({ error: privateText }, { status: 400 }), async () => Response.json(settings));
  await render;
  await edit('input[type="password"]', privateText);
  await click("Save Git export");
  assert.equal(field('input[type="password"]').value, privateText);
  assert.equal(messages.length, 1);
  await click("Save Git export");
  assert.equal(field('input[type="password"]').value, "");
});

test("a source refusal keeps its server advice and the selected file available for a recheck", async (t) => {
  await mount(t, h(ImportWizard, { ...wizard, mutate: unexpected }));
  await pick(new File(["pdf"], "document.pdf"));
  assert.match(body(), /Choose another PDF/);
  await click("Check again");
  assert.match(body(), /Choose another PDF/);
});

test("a late CSV header cannot replace the more recent selection", async (t) => {
  const pending = Promise.withResolvers<string>();
  const slow = new File(["column\nvalue"], "older.csv");
  Object.defineProperty(slow, "slice", { value: () => ({ text: () => pending.promise }) });
  await mount(t, h(ImportWizard, { ...wizard, mutate: unexpected }));
  await pick(slow);
  await pick(new File(["notes"], "latest.md"));
  await act(async () => pending.resolve("column\nvalue"));
  assert.match(body(), /latest.md/);
  assert.doesNotMatch(body(), /older.csv/);
});

test("cancelling a multi-file import leaves the in-flight page intact and skips the next file", async (t) => {
  const first = Promise.withResolvers<{ id: string }>();
  let writes = 0;
  await mount(t, h(ImportWizard, { ...wizard, mutate: () => { writes++; return first.promise; }, onRefresh() {} }));
  await pick(new File(["one"], "one.md"), new File(["two"], "two.md"));
  await submit();
  await click("Cancel");
  await act(async () => first.resolve({ id: "p" }));
  assert.equal(writes, 1);
  assert.match(body(), /Cancelled: 1 of 2/);
});

test("a rejected preset save leaves the name editable for retry", async (t) => {
  let saves = 0;
  await mount(t, h(PresetManager, {
    presets: [], editable: true, scope: "user", emptyText: "",
    async onSave() {
      if (++saves === 1) throw new Error(privateText);
      return true;
    },
  }));
  await click("New print preset");
  const name = ".print-preset-editor input";
  await edit(name, "Paper");
  await click("Save");
  assert.equal(field(name).value, "Paper");
  await click("Save");
  assert.equal(saves, 2);
  assert.equal(document.querySelector(name), null);
});

test("a failed page-open callback cannot resubmit an already created workbook", async (t) => {
  let done = 0;
  const render = mount(t, h(SheetDatabaseUpload, {
    files: [new File(["cells"], "book.xlsx")], place: { spaceId: "s", parentId: null },
    async onCreated() { throw new Error(privateText); }, onDone() { done++; }, onError: record,
  }));
  replies.push(async () => Response.json({ sheets: ["One", "Two"] }), async () => Response.json({ id: "sheet" }));
  await render;
  await submit();
  assert.equal(done, 1);
  assert.equal(requests.length, 2);
  assert.equal(document.querySelector(".sheet-import"), null);
});

test("Markdown settings retain the selected pages when saving fails and reload only after success", async (t) => {
  let changed = 0;
  await mount(t, h(MarkdownExportSettings, {
    status: { pages: [], owner: null, runs: [], git: { configured: false, url: null, branch: null, importChanges: false, problem: null, last: null } },
    spaceGit: { enabled: false, allowedHosts: [], allowPrivate: false, spaces: 0, failing: [] },
    onChange() { changed++; }, onError: record,
  }));
  replies.push(async () => Response.json({ pages: [{ id: "p", title: "Notes", kind: "document", workspace: "Work", parent: "" }] }), refused, async () => Response.json({ ok: true }));
  await click("Choose pages");
  const selector = '.markdown-export-picker input[type="checkbox"]';
  await act(async () => field(selector).click());
  await submit(true);
  assert.equal(field(selector).checked, true);
  assert.equal(changed, 0);
  assert.deepEqual(messages, ["Choose a writable space."]);
  await submit();
  assert.equal(changed, 1);
  assert.equal(requests.length, 3);
});
