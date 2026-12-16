// "Feedback" (#846): the links of the help menu (modules/app-shell/feedback.ts) – the
// GitHub issue forms prefilled with diagnostic fields only, the kind of
// page, the prefill of an instance's own form – and the instance setting
// "Feedback geht an" (modules/admin-console/feedback-target.ts): its default, the checks when
// a form is chosen, what each person learns, the fallback to "off" when the
// form disappears, and the instance settings file.
import { createdResult } from "./helpers/created-result";
import { parsedJson } from "../modules/shared/json-value";
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonValue } from "../modules/shared/json-value";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-feedback-"));
const { run, id } = await import("../modules/platform/db");
const { command, database: readDatabase, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { instanceSettings, instanceSettingsSchema } = await import("../modules/instance/instance-settings");
const { feedbackFor, feedbackStatus, feedbackFormChoices } = await import("../modules/admin-console/feedback-target");
const feedback = await import("../modules/app-shell/feedback");
const { formSettings } = await import("../modules/forms/forms");
import type { Field, Identity, View } from "../modules/shared/types";

const context = { version: "0.12.6", channel: "release", commit: "28c0c38abcdef0", browser: "Firefox 140", os: "Windows", area: "database (board view)" };
const query = (url: string) => new URL(url).searchParams;

/* ---------- The links ---------- */

test("bug link: GitHub's bug form with version, browser, system and kind of page", () => {
  const url = feedback.bugReportUrl(context);
  assert.ok(url.startsWith("https://github.com/anhdd-kuro/knote/issues/new?"));
  const q = query(url);
  assert.equal(q.get("template"), "bug_report.yml");
  assert.equal(q.get("diagnostics"), "K-Note 0.12.6 (release, build 28c0c38) · Frontend: Firefox 140, Windows · Page: database (board view)");
  // Only the template's field ids, nothing else (no title, no labels).
  assert.deepEqual([...q.keys()], ["template", "diagnostics"]);
  // Spaces, dots and brackets encoded as URLSearchParams does.
  assert.ok(url.includes("diagnostics=K-Note+0.12.6+%28release%2C+build+28c0c38%29"));
});

test("idea link: GitHub's feature request form with the version", () => {
  const q = query(feedback.ideaUrl(context));
  assert.equal(q.get("template"), "feature_request.yml");
  assert.equal(q.get("context"), "K-Note 0.12.6 (release, build 28c0c38)");
  assert.deepEqual([...q.keys()], ["template", "context"]);
  assert.equal(feedback.DISCORD_URL, "https://discord.gg/bCEdB6MPrR");
});

test("links: nothing personal – addresses, e-mails and hosts are dropped, odd values ignored", () => {
  const url = feedback.bugReportUrl({
    version: "0.12.6 <script>",
    channel: "secret",
    commit: "not-a-commit",
    browser: "Firefox 140 ada@example.org https://intranet.example.org/page",
    os: "Windows intranet.corp.local",
    area: "Quarterly plan of Ada (page=1234)",
  });
  const text = query(url).get("diagnostics")!;
  assert.ok(text.startsWith("K-Note (version unknown) · Frontend: Firefox 140, Windows"), text);
  for (const bad of ["@", "example.org", "intranet", "https", "<script>", "secret", "not-a-commit", "="]) assert.ok(!text.includes(bad), `${bad} in ${text}`);
  // The kind of page is a fixed word, never a title.
  assert.equal(feedback.feedbackArea({ screen: "page", pageKind: "Quarterly plan" }), "page");
});

test("links: every value is limited, and the address stays short", () => {
  const long = Array.from({ length: 400 }, (_, i) => `word${i}`).join(" ");
  assert.ok(feedback.cleanDiagnostic(long).length <= feedback.FEEDBACK_FIELD_MAX);
  assert.ok(!feedback.cleanDiagnostic(long).endsWith(" "));
  const url = feedback.bugReportUrl({ ...context, browser: long, os: long, area: long });
  assert.ok(url.length <= feedback.FEEDBACK_URL_MAX, String(url.length));
  const text = query(url).get("diagnostics")!;
  assert.ok(text.length < 4 * feedback.FEEDBACK_FIELD_MAX);
  // Values that would still be too long: the bare form, never a cut address.
  assert.ok(feedback.cleanDiagnostic("Ünïcødé 日本語 Safari 18.2").includes("日本語"));
});

test("kind of page: screens and page kinds by a fixed English word", () => {
  const area = feedback.feedbackArea;
  assert.equal(area({ screen: "page", pageKind: "document" }), "document");
  assert.equal(area({ screen: "page", pageKind: "whiteboard" }), "whiteboard");
  assert.equal(area({ screen: "page", pageKind: "database", viewType: "board" }), "database (board view)");
  assert.equal(area({ screen: "page", pageKind: "database", viewType: "calendar" }), "database (calendar view)");
  assert.equal(area({ screen: "page", pageKind: "database", viewType: "weird" }), "database");
  assert.equal(area({ screen: "page", pageKind: "database", viewType: "table", record: true }), "database record");
  assert.equal(area({ screen: "settings" }), "settings");
  assert.equal(area({ screen: "home" }), "home page");
  assert.equal(area({ screen: "nowhere" }), "other");
});

test("form link: the instance's form with the diagnostic fields as parameters", () => {
  const url = feedback.feedbackFormUrl("0b8a1c5e-0000-4000-8000-000000000001", "bug", context);
  assert.ok(url.startsWith("/forms/0b8a1c5e-0000-4000-8000-000000000001?"));
  const q = new URLSearchParams(url.split("?")[1]);
  assert.deepEqual(Object.fromEntries(q), { feedback: "bug", version: "0.12.6", browser: "Firefox 140", os: "Windows", area: "database (board view)" });
  assert.equal(new URLSearchParams(feedback.feedbackFormUrl("t", "idea", { ...context, version: "" }).split("?")[1]).get("version"), null);
});

/* ---------- The prefill of a form ---------- */

const fields: Field[] = [
  { id: "title", name: "Titel", type: "text" },
  { id: "v", name: "Version", type: "text" },
  { id: "b", name: "Browser", type: "text" },
  { id: "os", name: "Betriebssystem", type: "select", options: ["Windows", "macOS", "Linux"] },
  { id: "area", name: "Area", type: "text" },
  { id: "kind", name: "Art", type: "select", options: ["Fehler", "Idee", "Frage"] },
  { id: "mail", name: "Version", type: "email" },
];
const kindText = { bug: "Fehler", idea: "Idee" };

test("prefill: text and select properties by name, only with a feedback link", () => {
  const params = new URLSearchParams({ feedback: "bug", version: "0.12.6", browser: "Firefox 140", os: "Windows", area: "document" });
  assert.deepEqual(feedback.formPrefill(fields, params, kindText), { kind: "Fehler", v: "0.12.6", b: "Firefox 140", os: "Windows", area: "document" });
  // A plain object (Next.js searchParams) works the same.
  assert.deepEqual(feedback.formPrefill(fields, { feedback: "idea", version: "0.12.6" }, kindText), { kind: "Idee", v: "0.12.6" });
  // Without feedback=bug|idea nothing is filled in: no general prefill.
  assert.deepEqual(feedback.formPrefill(fields, new URLSearchParams({ version: "0.12.6", browser: "x" }), kindText), {});
  assert.deepEqual(feedback.formPrefill(fields, new URLSearchParams({ feedback: "other", version: "0.12.6" }), kindText), {});
});

test("prefill: a select only takes one of its options; other types are never filled", () => {
  // "Android" is no option of "Betriebssystem": left empty.
  assert.deepEqual(feedback.formPrefill(fields, new URLSearchParams({ feedback: "bug", os: "Android" }), kindText), { kind: "Fehler" });
  // English names and a text "Type".
  const english: Field[] = [
    { id: "type", name: "Type", type: "text" },
    { id: "os", name: "OS", type: "text" },
    { id: "cat", name: "Category", type: "select", options: ["Bug", "Idea"] },
  ];
  assert.deepEqual(feedback.formPrefill(english, new URLSearchParams({ feedback: "idea", os: "macOS" }), { bug: "Bug", idea: "Idea" }), { type: "Idea", os: "macOS" });
  // Only "Category" left for the kind: its option.
  assert.deepEqual(feedback.formPrefill(english.slice(2), new URLSearchParams({ feedback: "bug" }), kindText), { cat: "Bug" });
  // An e-mail, number, person … property named "Version" is never filled.
  assert.deepEqual(feedback.formPrefill([{ id: "m", name: "Version", type: "email" }, { id: "n", name: "Browser", type: "number" }], new URLSearchParams({ feedback: "bug", version: "1", browser: "x" }), kindText), {});
});

test("prefill: values are cleaned and limited", () => {
  const params = new URLSearchParams({ feedback: "bug", version: "1.0<b>", browser: `Chrome ${"x".repeat(500)} ada@example.org`, area: "<img src=x onerror=alert(1)>" });
  const out = feedback.formPrefill(fields, params, kindText);
  assert.equal(out.v, undefined);
  assert.equal(out.b, "Chrome");
  assert.ok(!out.area || !/[<>=]/.test(out.area), out.area);
});

/* ---------- The setting ---------- */

async function user(name: string, isAdmin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, disabled: 0, created_at: "", groups: isAdmin ? ["flowplan-admins"] : [], isAdmin };
}
const act = async <Input extends { action: string }>(who: Identity, input: Input) => command(who, input);
const admin = await user("Admin", true);
const colleague = await user("Colleague");
const outsider = await user("Outsider");
const wid = await createWorkspace(admin.id, "Company");
await run("INSERT INTO members VALUES(?,?,?)", wid, colleague.id, "viewer");
const space = createdResult(await act(admin, { action: "space.create", workspaceId: wid, name: "Support", private: false }));

// A database with a form view "fb-form" (instead of the built-in one) and
// an enabled form.
async function formDatabase(title: string, options: { enabled?: boolean; internal?: boolean } = {}) {
  const page = createdResult(await act(admin, { action: "page.create", workspaceId: wid, spaceId: space.id, title, kind: "database" }));
  const d = await readDatabase(page.id);
  const views: View[] = [...d.views.filter((v) => v.type !== "form"), { ...d.views[0], id: "fb-form", name: "Feedback form", type: "form" }];
  await act(admin, { action: "database.update", pageId: page.id, version: d.version, fields: [...d.fields, { id: "ver", name: "Version", type: "text" }], views });
  await act(admin, { action: "form.update", pageId: page.id, enabled: options.enabled ?? true, internal: options.internal ?? true, anonymous: false });
  return page.id;
}
const saveSettings = (settings: Record<string, JsonValue | undefined>, who: Identity = admin) => command(who, { action: "admin.settings", settings });

test("setting: GitHub by default, the three targets in the schema", async () => {
  const s = await instanceSettings();
  assert.equal(s.feedback, "github");
  assert.equal(s.feedbackForm, null);
  assert.equal(instanceSettingsSchema.pick({ feedback: true }).safeParse({ feedback: "elsewhere" }).success, false);
  assert.equal(instanceSettingsSchema.pick({ feedbackForm: true }).safeParse({ feedbackForm: { pageId: "x", viewId: "v" } }).success, false);
  assert.equal(instanceSettingsSchema.pick({ feedbackForm: true }).safeParse({ feedbackForm: { pageId: id(), viewId: "v", extra: 1 } }).success, false);
  assert.deepEqual(await feedbackFor(colleague), { target: "github" });
  const boot = z.looseObject({ instance: z.looseObject({ feedback: z.unknown().optional() }).optional() }).parse(await bootstrap(colleague));
  assert.deepEqual(boot.instance?.feedback, { target: "github" });
  assert.deepEqual(await feedbackStatus(), { target: "github", effective: "github", form: null, problem: null });
});

test("setting: a form must be a readable, enabled form view", async () => {
  const pageId = await formDatabase("Feedback");
  const disabled = await formDatabase("Closed", { enabled: false });
  const d = await readDatabase(pageId);
  // "form" needs a form.
  await assert.rejects(() => saveSettings({ feedback: "form" }), /Wähle zuerst ein Formular/);
  // Not a form view, an unknown view, a disabled form, an unknown page.
  await assert.rejects(() => saveSettings({ feedback: "form", feedbackForm: { pageId, viewId: d.views[0].id } }), /kein Formular/);
  await assert.rejects(() => saveSettings({ feedback: "form", feedbackForm: { pageId, viewId: "nope" } }), /kein Formular/);
  await assert.rejects(() => saveSettings({ feedback: "form", feedbackForm: { pageId: disabled, viewId: "fb-form" } }), /nicht aktiviert/);
  await assert.rejects(() => saveSettings({ feedback: "form", feedbackForm: { pageId: id(), viewId: "fb-form" } }), /nicht gefunden/);
  // Only administrators.
  await assert.rejects(() => saveSettings({ feedback: "off" }, colleague));
  // The administrator's choices: the enabled form views they can read.
  const choices = await feedbackFormChoices(admin);
  assert.deepEqual(
    choices.map((c) => [c.title, c.viewId, c.view]),
    [["Feedback", "fb-form", "Feedback form"]],
  );
  assert.deepEqual(await feedbackFormChoices(outsider), []);
  await saveSettings({ feedback: "form", feedbackForm: { pageId, viewId: "fb-form" } });
  const s = await instanceSettings();
  assert.equal(s.feedback, "form");
  assert.deepEqual(s.feedbackForm, { pageId, viewId: "fb-form" });
  const status = await feedbackStatus();
  assert.equal(status.effective, "form");
  assert.equal(status.problem, null);
  assert.equal(status.form?.title, "Feedback");
});

test("setting: members get the form's token, others a refusal instead of a 404", async () => {
  const token = (await formSettings((await instanceSettings()).feedbackForm!.pageId))!.token;
  assert.deepEqual(await feedbackFor(colleague), { target: "form", token });
  assert.deepEqual(await feedbackFor(admin), { target: "form", token });
  // Not a member of the form's workspace: no token.
  assert.deepEqual(await feedbackFor(outsider), { target: "form", token: null });
  // A public form: everyone signed in.
  await act(admin, { action: "form.update", pageId: (await instanceSettings()).feedbackForm!.pageId, internal: false });
  assert.deepEqual(await feedbackFor(outsider), { target: "form", token });
  await act(admin, { action: "form.update", pageId: (await instanceSettings()).feedbackForm!.pageId, internal: true });
});

test("setting: when the form disappears the entries are off and the administration says why", async () => {
  const { pageId } = (await instanceSettings()).feedbackForm!;
  // Switched off.
  await act(admin, { action: "form.update", pageId, enabled: false });
  assert.deepEqual(await feedbackFor(colleague), { target: "off" });
  let status = await feedbackStatus();
  assert.equal(status.effective, "off");
  assert.equal(status.problem, "form disabled");
  await act(admin, { action: "form.update", pageId, enabled: true });
  assert.equal((await feedbackStatus()).effective, "form");
  // The view removed.
  const d = await readDatabase(pageId);
  await act(admin, { action: "database.update", pageId, version: d.version, fields: d.fields, views: d.views.filter((v) => v.id !== "fb-form") });
  assert.deepEqual(await feedbackFor(colleague), { target: "off" });
  assert.equal((await feedbackStatus()).problem, "not a form");
  // Back, then the page deleted.
  const again = await readDatabase(pageId);
  await act(admin, { action: "database.update", pageId, version: again.version, fields: again.fields, views: [...again.views, { ...again.views[0], id: "fb-form", name: "Feedback form", type: "form" }] });
  assert.equal((await feedbackStatus()).effective, "form");
  await act(admin, { action: "page.delete", pageId });
  status = await feedbackStatus();
  assert.equal(status.effective, "off");
  assert.equal(status.problem, "page gone");
  assert.equal(status.target, "form");
  assert.deepEqual(await feedbackFor(colleague), { target: "off" });
  const boot = z.looseObject({ instance: z.looseObject({ feedback: z.unknown().optional() }).optional() }).parse(await bootstrap(colleague));
  assert.deepEqual(boot.instance?.feedback, { target: "off" });
});

test("settings file: the target travels, the form (a page of a workspace) does not", async () => {
  const pageId = await formDatabase("Feedback 2");
  await saveSettings({ feedback: "form", feedbackForm: { pageId, viewId: "fb-form" } });
  const file = z.looseObject({ instance: z.record(z.string(), parsedJson.optional()) }).parse(await command(admin, { action: "admin.settingsExport" }));
  assert.equal(file.instance.feedback, "form");
  assert.equal(file.instance.feedbackForm, undefined);
  // Round trip: no changes, the form stays.
  const check = z.looseObject({ errors: z.array(z.unknown()), changes: z.array(z.unknown()) }).parse(await command(admin, { action: "admin.settingsImport", file, dryRun: true }));
  assert.deepEqual(check.errors, []);
  assert.deepEqual(check.changes, []);
  // "off" and back to GitHub through the file.
  for (const target of ["off", "github"] as const) {
    const res = z.looseObject({ errors: z.array(z.unknown()) }).parse(await command(admin, { action: "admin.settingsImport", file: { format: "flowplan-settings", version: 1, instance: { feedback: target } }, dryRun: false }));
    assert.deepEqual(res.errors, []);
    assert.equal((await instanceSettings()).feedback, target);
  }
  // The form is kept for a later "form"; the file cannot name one.
  assert.deepEqual((await instanceSettings()).feedbackForm, { pageId, viewId: "fb-form" });
  const res = z.looseObject({ errors: z.array(z.looseObject({ path: z.string(), code: z.string() })) }).parse(await command(admin, { action: "admin.settingsImport", file: { format: "flowplan-settings", version: 1, instance: { feedbackForm: { pageId, viewId: "fb-form" } } }, dryRun: true }));
  assert.deepEqual(res.errors.map((e) => [e.path, e.code]), [["instance.feedbackForm", "unknown_field"]]);
  // An unknown target is refused with its path.
  const bad = z.looseObject({ errors: z.array(z.looseObject({ path: z.string(), code: z.string() })) }).parse(await command(admin, { action: "admin.settingsImport", file: { format: "flowplan-settings", version: 1, instance: { feedback: "elsewhere" } }, dryRun: true }));
  assert.deepEqual(bad.errors.map((e) => [e.path, e.code]), [["instance.feedback", "invalid"]]);
});

test("settings file: \"form\" on an instance without a chosen form is refused", async () => {
  await run("DELETE FROM instance_settings WHERE key IN ('feedback','feedbackForm')");
  const file = { format: "flowplan-settings", version: 1, instance: { feedback: "form" } };
  const res = z.looseObject({ errors: z.array(z.looseObject({ path: z.string(), code: z.string(), message: z.string().optional() })) }).parse(await command(admin, { action: "admin.settingsImport", file, dryRun: true }));
  assert.equal(res.errors.length, 1);
  assert.equal(res.errors[0].path, "instance");
  assert.match(res.errors[0].message ?? "", /Wähle zuerst ein Formular/);
  await assert.rejects(() => command(admin, { action: "admin.settingsImport", file, dryRun: false }), /nichts wurde geändert/);
  assert.equal((await instanceSettings()).feedback, "github");
});
