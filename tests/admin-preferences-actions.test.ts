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
      calls.push(request.method === "POST" ? JSON.parse(await request.text()).action ?? url.pathname : url.pathname + url.search);
      const reply = replies.shift();
      assert.ok(reply, calls.join(", "));
      return reply();
    },
  } } },
});
win.document.documentElement.lang = "en";
const browser = {
  navigator: win.navigator, window: win, document: win.document, location: win.location, fetch: win.fetch.bind(win),
  Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, ShadowRoot: win.ShadowRoot,
  NodeFilter: win.NodeFilter, HTMLTextAreaElement: win.HTMLTextAreaElement, HTMLInputElement: win.HTMLInputElement, HTMLButtonElement: win.HTMLButtonElement,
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
const { AdminProvider, useAdminData } = await import("../modules/settings/ui/admin-context");
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
const { ApiError } = await import("../modules/ui/ui/ui");
const { QueryBoundary } = await import("../modules/ui/ui/query-boundary");
const { notifyManager, defaultScheduler } = await import("@tanstack/react-query");
const { BannersSection } = await import("../modules/settings/ui/admin/banners");
const { LimitsFile } = await import("../modules/settings/ui/admin/limits-file");
const { SettingsFile } = await import("../modules/settings/ui/admin/settings-file");
const { ImageLibrarySettings } = await import("../modules/settings/ui/admin/image-library");
const { InstanceText, InstanceNumber, InstanceSwitch } = await import("../modules/settings/ui/admin/parts");
const { InstanceModules } = await import("../modules/settings/ui/admin/modules-default");
const { InstanceToolbarLayout } = await import("../modules/settings/ui/admin/toolbar-layout-default");
const { useLive } = await import("../modules/settings/ui/admin/use-live");
const { default: UpdateCheckNow } = await import("../modules/settings/ui/admin/update-check-now");
const { default: PushSection } = await import("../modules/settings/ui/admin/push");
const { default: MailSection } = await import("../modules/settings/ui/admin/mail");
const { default: MessengersSection } = await import("../modules/settings/ui/admin/messengers");
const { ErrorIssueDialog, MarkReportedDialog } = await import("../modules/settings/ui/admin/error-issue-dialog");

const onError = (message: string) => errors.push(message);
const fallback = "That did not work. Try again.";
function answer<T extends object>(body: T, status = 200) {
  replies.push(async () => win.Response.json(body, { status }));
}
function refuse(reason: string, status = 400) {
  answer({ error: reason, token: "private-token" }, status);
}
async function mount(t: TestContext, children: ReactNode, mutate: AdminProps["mutate"] = async () => assert.fail("unexpected command")) {
  notifyManager.setScheduler(queueMicrotask);
  errors.length = 0;
  calls.length = 0;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    notifyManager.setScheduler(defaultScheduler);
    host.remove();
    confirmAction = () => false;
    replies.length = 0;
  });
  const admin = h(AdminProvider, { userId: crypto.randomUUID(), onError, mutate, children });
  await act(async () => root.render(h(QueryBoundary, { accountId: "admin", children: h(LocaleProvider, { locale: "en", children: admin }) })));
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
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

function submit() {
  return act(async () => {
    document.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
  });
}

test("a refused banner is never reported as saved and the draft can be published once", async (t) => {
  answer({ banners: [] });
  await mount(t, h(BannersSection));
  await click("New banner");
  await click("Template: apps");
  refuse("Shorten this message.");
  await submit();
  assert.match(document.body.textContent, /Shorten this message/);
  assert.doesNotMatch(document.body.textContent, /Saved/);
  assert.ok(document.querySelector("form"));
  answer({ banners: [] });
  await submit();
  assert.equal(document.querySelector("form"), null);
  assert.deepEqual(calls, ["banners.list", "banners.save", "banners.save"]);
});

test("banner deletion handles rejected confirmation and cancellation without posting", async (t) => {
  answer({ banners: [{ id: "one", state: "active", message: "News" }] });
  await mount(t, h(BannersSection));
  confirmAction = () => { throw new Error("private dialog"); };
  await click("Delete");
  assert.equal(document.querySelector('[role="alert"]')?.textContent, fallback);
  confirmAction = () => false;
  await click("Delete");
  assert.deepEqual(calls, ["banners.list"]);
  confirmAction = () => true;
  answer({ banners: [] });
  await click("Delete");
  assert.deepEqual(calls, ["banners.list", "banners.delete"]);
});

for (const Panel of [SettingsFile, LimitsFile]) {
  test(`${Panel.name} keeps the checked file on cancellation or refusal and requires a fresh check after applying`, async (t) => {
    const writes: unknown[] = [];
    const result = { ok: true, changes: [{ section: "instance", path: "name", area: "setting", field: "maxUploadMb", before: 1, after: 2 }], notes: [], secrets: [], errors: [] };
    answer({});
    await mount(t, h(Panel), async ({ dryRun }) => {
      writes.push(dryRun);
      if (writes.length === 2) throw new ApiError("Check your file.", 400);
      return { ...result, applied: !dryRun };
    });
    const text = await typeInto("textarea", "{}");
    await click("Check");
    await click("Apply");
    assert.deepEqual(writes, [true]);
    confirmAction = () => { throw new Error("private json"); };
    await click("Apply");
    assert.deepEqual(errors, [fallback]);
    confirmAction = () => true;
    await click("Apply");
    assert.equal(errors.at(-1), "Check your file.");
    assert.equal(text.value, "{}");
    answer({});
    await click("Apply");
    assert.deepEqual(writes, [true, false, false]);
    assert.equal(button("Apply").disabled, true);
    assert.match(document.body.textContent, /1 changes applied/);
  });
}

test("the image key stays editable on refusal and an echoed key stays out of feedback", async (t) => {
  let attempts = 0;
  const empty = { source: null, hint: "", unreadable: false, envKey: false };
  const view = { enabled: true, choice: "pexels" as const, provider: "pexels" as const, keys: { pexels: empty, pixabay: empty }, openverseCredentials: false };
  await mount(t, h(ImageLibrarySettings, { view }), async () => {
    if (++attempts === 1) throw new ApiError("Rejected my-private-value", 400);
    return {};
  });
  const input = await typeInto('input[type="password"]', "my-private-value");
  await submit();
  assert.doesNotMatch(document.body.textContent, /my-private-value/);
  assert.ok(document.querySelector(".save-state.error"));
  assert.equal(input.value, "my-private-value");
  answer({});
  await submit();
  assert.equal(input.value, "");
  assert.equal(attempts, 2);
});

test("the update check handles non-Error failures and reloads only for a successful check", async (t) => {
  let n = 0;
  await mount(t, h(UpdateCheckNow, { checkedAt: null }), async () => {
    if (++n === 1) throw null;
    if (n === 2) throw new ApiError("Wait a minute.", 429);
    return { reached: true, update: null };
  });
  await click("Check now");
  assert.equal(document.querySelector('[role="status"]')?.textContent, fallback);
  await click("Check now");
  assert.match(document.body.textContent, /Wait a minute/);
  assert.deepEqual(calls, []);
  answer({});
  await click("Check now");
  assert.deepEqual(calls, ["/api/admin?view=base"]);
  assert.match(document.body.textContent, /latest version/);
});

test("push status offers a retry after a failed initial read without exposing a gateway response", async (t) => {
  refuse("private relay", 502);
  await mount(t, h(PushSection));
  assert.doesNotMatch(errors.join(), /private relay/);
  refuse("Relay unavailable.", 400);
  await click("Try again");
  assert.equal(errors.at(-1), "Relay unavailable.");
  assert.deepEqual(calls, ["/api/admin/push", "/api/admin/push"]);
});

test("a newer monitoring range starts immediately and ignores the first read's late refusal", async (t) => {
  const old = Promise.withResolvers<BrowserResponse>();
  replies.push(() => old.promise);
  function Range() {
    const [url, setUrl] = useState("/first");
    const live = useLive<{ name: string }>(url);
    return h("button", { onClick: () => setUrl("/second") }, live.data?.name ?? (live.error || "Next"));
  }
  const { useState } = await import("react");
  await mount(t, h(Range));
  answer({ name: "Current" });
  await click("Next");
  await act(async () => old.resolve(win.Response.json({ error: "old response" }, { status: 400 })));
  assert.deepEqual(calls, ["/first", "/second"]);
  assert.equal(document.body.textContent, "Current");
});

test("Enter followed by blur commits the numeric setting once and a refusal permits retry", async (t) => {
  const first = Promise.withResolvers<void>();
  let writes = 0;
  await mount(t, h(InstanceNumber, { field: "maxUploadMb", label: "Size" }), async () => {
    if (++writes === 1) await first.promise;
  });
  const input = await typeInto("input", "25");
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await act(async () => input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  await act(async () => first.reject(new ApiError("Smaller number.", 400)));
  assert.equal(writes, 1);
  assert.match(document.body.textContent, /Smaller number/);
  answer({ settings: { maxUploadMb: 25 } });
  await act(async () => input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  assert.equal(writes, 2);
});

test("Enter during a pending text save cannot post the draft twice", async (t) => {
  const save = Promise.withResolvers<void>();
  let writes = 0;
  await mount(t, h(InstanceText, { field: "name", label: "Name", maxLength: 30 }), async () => {
    writes++;
    await save.promise;
  });
  const input = await typeInto("input", "new name");
  await click("Save");
  await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  await act(async () => save.reject(new Error("private upstream")));
  assert.equal(writes, 1);
  assert.equal(input.value, "new name");
  assert.doesNotMatch(document.body.textContent, /private upstream/);
  assert.equal(button("Save").disabled, false);
});

test("a successful switch remains on after reloading the saved value", async (t) => {
  await mount(t, h(InstanceSwitch, { field: "imageLibrary", label: "Images" }), async () => ({}));
  answer({ settings: { imageLibrary: true } });
  const control = document.querySelector<HTMLButtonElement>('[role="switch"]')!;
  await act(async () => control.click());
  assert.equal(control.getAttribute("aria-checked"), "true");
});
function Loaded({ children }: { children: ReactNode }) {
  return useAdminData().data ? children : null;
}

test("a refused toolbar update cannot replace a queued newer layout", async (t) => {
  const first = Promise.withResolvers<void>();
  const writes: unknown[] = [];
  answer({ settings: {} });
  await mount(t, h(Loaded, { children: h(InstanceToolbarLayout) }), async ({ settings }) => {
    writes.push(settings);
    if (writes.length === 1) await first.promise;
  });
  await click("Customise …");
  const [a, b] = document.querySelectorAll<HTMLInputElement>(".toolbar-layout-check input:checked");
  await act(async () => a.click());
  await act(async () => b.click());
  assert.equal(writes.length, 1);
  answer({ settings: {} });
  await act(async () => first.reject(new ApiError("Old layout.", 409)));
  assert.equal(writes.length, 2);
  assert.notDeepEqual(writes[1], { toolbarLayoutDefault: null });
  assert.equal(a.checked, false);
  assert.equal(b.checked, false);
});

test("failed feature changes roll back to the last confirmed list and cannot be applied while pending", async (t) => {
  const first = Promise.withResolvers<void>();
  let writes = 0;
  answer({ settings: { modulesDefault: [] } });
  await mount(t, h(Loaded, { children: h(InstanceModules) }), async () => {
    if (++writes === 1) return first.promise;
    throw new ApiError("Feature unavailable.", 400);
  });
  confirmAction = () => true;
  const [a, b] = document.querySelectorAll<HTMLButtonElement>('.feature-cards [role="switch"]:not([disabled])');
  await act(async () => a.click());
  const busy = button("Apply to all").disabled;
  await act(async () => b.click());
  await act(async () => first.reject(new ApiError("Earlier refusal.", 400)));
  assert.equal(writes, 2);
  assert.equal(a.getAttribute("aria-checked"), "true");
  assert.equal(b.getAttribute("aria-checked"), "true");
  assert.equal(busy, true);
  assert.match(document.body.textContent, /Feature unavailable/);
});

test("applying module defaults respects cancellation, reports confirmation errors and permits retry", async (t) => {
  let writes = 0;
  answer({ settings: { modulesDefault: [] } });
  await mount(t, h(Loaded, { children: h(InstanceModules) }), async () => {
    if (++writes === 1) throw new ApiError("Defaults changed.", 409);
    return { standard: [], changed: 4 };
  });
  await click("Apply to all");
  confirmAction = () => { throw new Error("private"); };
  await click("Apply to all");
  assert.equal(writes, 0);
  assert.deepEqual(errors, [fallback]);
  confirmAction = () => true;
  await click("Apply to all");
  assert.match(errors.at(-1) ?? "", /Defaults changed/);
  await click("Apply to all");
  assert.match(document.body.textContent, /4 accounts/);
});

test("mail refusal hides gateway data and a successful retry starts just one refresh", async (t) => {
  const data = { mail: { configured: true, sentWeek: 0 } };
  answer(data);
  await mount(t, h(MailSection));
  const input = await typeInto("input", "test@example.test");
  refuse("private smtp", 502);
  await submit();
  assert.doesNotMatch(document.body.textContent, /private smtp/);
  assert.equal(input.value, "test@example.test");
  const refresh = Promise.withResolvers<BrowserResponse>();
  answer({});
  replies.push(() => refresh.promise);
  await submit();
  const sent = document.body.textContent.includes("Test email sent");
  const enabled = !button("Send test email").disabled;
  await act(async () => refresh.resolve(win.Response.json(data)));
  assert.ok(sent && enabled);
  assert.deepEqual(calls, ["/api/admin?view=base", "/api/admin/mail-test", "/api/admin/mail-test", "/api/admin?view=base"]);
});

test("a rejected bot token is never repeated in the save status and is cleared on success", async (t) => {
  const data = {
    bot: { apiUrlDefault: true, apiUrl: "https://api.telegram.org" }, services: { telegram: true }, allowedHosts: [],
    deliveries: { delivered: 0 }, targets: Object.fromEntries(["telegram", "gotify", "ntfy", "matrix"].map((key) => [key, { active: 0, disabled: 0 }])),
  };
  answer(data);
  await mount(t, h(MessengersSection));
  const input = await typeInto('input[type="password"]', "test-bot-private");
  refuse("Rejected test-bot-private");
  await submit();
  assert.equal(input.value, "test-bot-private");
  assert.doesNotMatch(document.body.textContent, /test-bot-private/);
  answer(data);
  await submit();
  assert.equal(input.value, "");
});

test("copy failure is visible and can be retried without exposing clipboard errors", async (t) => {
  const report = { signature: "abc", name: "Failure", message: "Message", route: "/", action: "", status: 500, dbCode: "", inRange: 1, rangeLabel: "Today", count: 1, firstSeen: "", lastSeen: "", version: "", commit: "", frames: [] };
  let n = 0;
  t.mock.method(win.navigator.clipboard, "writeText", async () => {
    if (++n === 1) throw new Error("private clipboard");
  });
  await mount(t, h(ErrorIssueDialog, { report: { ...report, kind: "request" }, onClose: () => assert.fail() }));
  await click("Copy report");
  assert.equal(document.querySelector('[role="alert"]')?.textContent, "Copying failed.");
  await click("Copy report");
  assert.ok(button("Copied"));
  assert.equal(document.querySelector('[role="alert"]'), null);
});

test("marking a report keeps its URL after a refusal and closes once on retry", async (t) => {
  let closed = 0;
  const urls: string[] = [];
  await mount(t, h(MarkReportedDialog, { onClose: () => closed++, onSave: async (url) => {
    urls.push(url);
    if (urls.length === 1) throw null;
  } }));
  const input = await typeInto("#error-issue-url", "https://example.test/issue");
  await submit();
  assert.equal(closed, 0);
  assert.equal(document.querySelector('[role="alert"]')?.textContent, fallback);
  await submit();
  assert.deepEqual(urls, [input.value, input.value]);
  assert.equal(closed, 1);
});

for (const Panel of [SettingsFile, LimitsFile]) {
  test(`${Panel.name} invalidates an old preview on failed recheck and shows validation errors returned at apply time`, async (t) => {
    const result = { changes: [{ area: "setting", field: "maxUploadMb", path: "maxUploadMb", before: 1, after: 2 }], ok: true, notes: [], secrets: [] };
    let attempts = 0;
    answer({});
    await mount(t, h(Panel), async ({ dryRun }) => {
      if (++attempts === 2) throw new Error("private settings");
      return dryRun ? result : { ...result, ok: false, errorCount: 1, errors: [{ code: "invalid", path: "maxUploadMb" }] };
    });
    await typeInto("textarea", "{}");
    await click("Check");
    await click("Check");
    assert.deepEqual(errors, [fallback]);
    assert.equal(button("Apply").disabled, true);
    await click("Check");
    confirmAction = () => true;
    await click("Apply");
    assert.equal(button("Apply").disabled, true);
    assert.match(document.body.textContent, /maxUploadMb: invalid/);
    assert.equal(calls.length, 1);
  });

  test(`${Panel.name} preserves the draft when a local file cannot be read`, async (t) => {
    answer({});
    await mount(t, h(Panel));
    const draft = await typeInto("textarea", "original");
    const picker = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([], "settings.json");
    t.mock.method(file, "text", async () => { throw new Error("private path"); });
    Object.defineProperty(picker, "files", { value: [file], configurable: true });
    await act(async () => picker.dispatchEvent(new Event("change", { bubbles: true })));
    assert.deepEqual(errors, [fallback]);
    assert.equal(draft.value, "original");
    assert.equal(button("Check").disabled, false);
  });
}

test("a completed command supersedes an earlier live refresh", async (t) => {
  const old = Promise.withResolvers<BrowserResponse>();
  replies.push(() => old.promise);
  function Screen() {
    const { data, setData } = useLive<{ name: string }>("/overview");
    return h("button", { onClick: () => setData({ name: "Current" }) }, data?.name ?? "Update");
  }
  await mount(t, h(Screen));
  await click("Update");
  await act(async () => old.resolve(win.Response.json({ name: "Old" })));
  assert.equal(document.body.textContent, "Current");
});

async function choose(selector: string, value: string) {
  const select = document.querySelector<HTMLSelectElement>(selector);
  assert.ok(select);
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

test("AI quota unit changes handle cancelled and failed confirmation before sending the command", async (t) => {
  const { AiQuotasSection } = await import("../modules/settings/ui/admin/ai-quotas");
  answer({
    settings: { timeZone: "UTC", unit: "tokens", weekStart: "monday", warnAt: 75 },
    rules: [{ scope: "instance", target: "", limits: { day: 10 } }], currency: "USD", priced: true,
    model: { rules: [] }, missingPrices: [], people: [], groups: [],
  });
  await mount(t, h(AiQuotasSection, { part: "limits" }));
  await choose("#quotas select", "cost");
  confirmAction = () => { throw new Error("private"); };
  await choose("#quotas select", "cost");
  assert.equal(calls.length, 1);
  assert.match(document.body.textContent, /That did not work/);
  confirmAction = () => true;
  refuse("Choose another unit.");
  await choose("#quotas select", "cost");
  assert.equal(calls.at(-1), "admin.aiQuotas");
  assert.match(document.body.textContent, /Choose another unit/);
});

test("selecting the first feedback form sends one combined patch and preserves a safe refusal", async (t) => {
  const { FeedbackSettings } = await import("../modules/settings/ui/admin/feedback");
  const patches: unknown[] = [];
  const choice = { pageId: "p", viewId: "v" };
  answer({ settings: { feedback: "off" }, feedbackForms: [{ ...choice, title: "Request" }] });
  await mount(t, h(FeedbackSettings), async ({ settings }) => {
    patches.push(settings);
    throw new ApiError("Enable the form.", 409);
  });
  await choose("#feedback select", "form");
  assert.deepEqual(patches, [{ feedback: "form", feedbackForm: choice }]);
  assert.match(document.body.textContent, /Enable the form/);
});

test("a cancelled restore keeps the pending backup on refusal, sanitizes gateway data and reloads on success", async (t) => {
  const { default: StorageSection } = await import("../modules/settings/ui/admin/storage");
  const data = { backup: { enabled: false }, encryption: {}, restorePending: { users: 1, workspaces: 1, pages: 2, files: 0 } };
  win.location.hash = "#settings/instance/storage/move-restore";
  t.after(() => { win.location.hash = ""; });
  answer(data);
  answer({});
  answer({ source: {}, target: { content: { fresh: true } } });
  await mount(t, h(StorageSection));
  refuse("Backup is already being applied.", 409);
  await click("Cancel restore");
  assert.deepEqual(errors, ["Backup is already being applied."]);
  refuse("private dump", 502);
  await click("Cancel restore");
  assert.doesNotMatch(errors.join(), /private dump/);
  answer({});
  answer({ ...data, restorePending: null });
  await click("Cancel restore");
  assert.ok(document.querySelector('input[type="file"]'));
  assert.equal(calls.at(-1), "/api/admin?view=base,people");
});

test("two form submissions before the next render send a single key update", async (t) => {
  const sent = Promise.withResolvers<void>();
  let writes = 0;
  const empty = { source: null, hint: "", unreadable: false, envKey: false };
  const view = { enabled: true, choice: "pexels" as const, provider: "pexels" as const, keys: { pexels: empty, pixabay: empty }, openverseCredentials: false };
  await mount(t, h(ImageLibrarySettings, { view }), async () => {
    writes++;
    await sent.promise;
  });
  await typeInto('input[type="password"]', "new-value");
  await act(async () => {
    const form = document.querySelector("form")!;
    for (let i = 0; i < 2; i++) form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
  });
  answer({});
  await act(async () => sent.resolve());
  assert.equal(writes, 1);
  assert.deepEqual(calls, ["/api/admin?view=base"]);
});

for (const Panel of [SettingsFile, LimitsFile]) {
  test(`${Panel.name} cannot confirm and apply the same preview twice before rerender`, async (t) => {
    const result = { changes: [{ area: "setting", field: "maxUploadMb", path: "maxUploadMb", before: 1, after: 2 }], ok: true, notes: [], secrets: [] };
    let writes = 0;
    let confirmations = 0;
    answer({});
    await mount(t, h(Panel), async ({ dryRun }) => {
      if (!dryRun) writes++;
      return { ...result, applied: !dryRun };
    });
    await typeInto("textarea", "{}");
    await click("Check");
    confirmAction = () => { confirmations++; return true; };
    answer({});
    await act(async () => {
      const apply = button("Apply");
      apply.click();
      apply.click();
    });
    assert.equal(confirmations, 1);
    assert.equal(writes, 1);
    assert.deepEqual(calls, ["/api/admin?view=base", "/api/admin?view=base"]);
  });
}
