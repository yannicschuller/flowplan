import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { keepInstanceAi } from "./instance-ai";

keepInstanceAi();

// Results on a meeting block (#1317, components/ai-results.tsx): with the
// workspace's results switched on, the summary's offer leads to one panel
// with the tasks and decisions of the summary and the rest the AI found.
// The task target is switched to a database (its properties guessed) and
// remembered, an item edited, one discarded – and only "Annehmen" sends
// anything. The meeting's status, the settings and the AI's proposal are
// answered by the test.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.setTimeout(120_000);

test("a meeting's results: review, switch the target, edit, discard, accept", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const meetingId = randomUUID();
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  await command({ action: "profile.onboarded" });
  // A provider is needed for the AI to count as on; the proposal is mocked.
  await command({ action: "admin.ai", settings: { enabled: true, provider: { kind: "openai", baseUrl: "http://127.0.0.1:9/v1", model: "mock-model", embeddingModel: "" }, features: { actions: true } } });
  await command({ action: "ai.settings", enabled: true });
  const { id: pageId } = await command({ action: "page.create", spaceId: boot.spaces[0].id, title: `Weekly ${Date.now()}`, kind: "document" });

  const status = {
    id: meetingId,
    status: "done",
    error: null,
    durationMs: 1_800_000,
    sessions: [{ n: 1, offsetMs: 0, durationMs: 1_800_000, state: "done", by: "someone", byName: "Ada" }],
    audio: [],
    audioUntil: null,
    summarizedAt: Date.now(),
    pendingAssignees: [{ id: "u-ben", name: "Ben" }],
    consentRequired: false,
    transcription: true,
  };
  const settings = { consentRequired: false, consentText: "", defaultConsentText: "Diese Besprechung wird aufgezeichnet.", transcription: true, results: { mode: "button", types: ["task", "decision", "page"], taskDatabaseId: null } };
  await page.route(`**/api/meetings/${meetingId}`, (r) => r.fulfill({ json: status }));
  await page.route("**/api/meetings/settings?*", (r) => r.fulfill({ json: settings }));
  await page.route("**/api/meetings/events?*", (r) => r.fulfill({ json: { events: [] } }));
  const db = randomUUID();
  const ids = { task: "1".repeat(32), decision: "2".repeat(32), page: "3".repeat(32) };
  const proposals: unknown[] = [];
  await page.route("**/api/ai/results/propose", async (r) => {
    proposals.push(r.request().postDataJSON());
    await r.fulfill({
      json: {
        source: { key: `meeting:${meetingId}`, kind: "meeting", title: "Wochentermin", date: "2026-11-11", pageId, meetingId, summarized: true, pendingAssignees: true },
        items: [
          { id: ids.task, type: "task", text: "Angebot schicken", assignee: boot.user.id, due: "2026-11-13", source: { sid: "s1", start: 14 }, fromSummary: true },
          { id: ids.decision, type: "decision", text: "Wir starten im Mai", reason: null, source: { sid: "s2", start: 83 }, fromSummary: true },
          { id: ids.page, type: "page", text: "Konzept Mai", markdown: "# Konzept" },
        ],
        targets: { tasks: { kind: "summary" }, decisions: { kind: "summary" } },
        remembered: { tasks: false, decisions: false },
        catalog: {
          spaces: [{ id: boot.spaces[0].id, name: boot.spaces[0].name }],
          databases: [{ id: db, title: "Action Items", fields: [{ id: "title", name: "Aufgabe", type: "text" }, { id: "who", name: "Verantwortlich", type: "person" }, { id: "when", name: "Fällig am", type: "date" }] }],
          currentPage: { id: pageId, title: "Weekly" },
          records: [],
          members: [{ id: boot.user.id, name: boot.user.name }],
        },
        spaceId: boot.spaces[0].id,
        types: ["task", "decision", "page"],
      },
    });
  });
  const runs: Record<string, unknown>[] = [];
  await page.route("**/api/ai/results/run", async (r) => {
    runs.push(r.request().postDataJSON());
    await r.fulfill({ json: { results: [{ id: ids.task, type: "task", ok: true, pageId: db, rowId: randomUUID() }, { id: ids.page, type: "page", ok: true, pageId: randomUUID(), title: "Konzept Mai" }], told: 0 } });
  });

  await page.goto(`/#page=${pageId}`);
  const welcome = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
  await welcome.waitFor({ timeout: 3000 }).then(() => page.keyboard.press("Escape"), () => {});
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  const html =
    `<div data-meeting="${meetingId}" data-meeting-title="Wochentermin" data-meeting-date="2026-11-11" data-meeting-attendees="[]" data-meeting-instructions="auto" class="meeting-block"><p class="meeting-title">Wochentermin</p><div class="meeting-parts">` +
    `<div data-meeting-part="summary"><h3>Aufgaben</h3><ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2026-11-13"><p>Angebot schicken</p></li></ul><h3>Entscheidungen</h3><ul><li><p>Wir starten im Mai</p></li></ul></div>` +
    `<div data-meeting-part="agenda"><p></p></div><div data-meeting-part="transcript"><p data-segment="s1" data-start="14" data-end="20" data-speaker="Ada" data-track="me" data-session="1">Ben schickt das Angebot bis Freitag.</p><p data-segment="s2" data-start="83" data-end="90" data-speaker="Ada" data-track="me" data-session="1">Wir starten im Mai.</p></div></div></div><p></p>`;
  await page.evaluate((content) => {
    const dom = document.querySelector(".page-layout .ProseMirror") as HTMLElement & { editor: { commands: { insertContent: (html: string) => boolean } } };
    dom.editor.commands.insertContent(content);
  }, html);
  const block = page.locator(".meeting-block").first();
  const offer = block.locator(".meeting-assignees");
  await expect(offer).toContainText("Prüfe die Ergebnisse", { timeout: 30_000 });
  await offer.getByRole("button", { name: "Ergebnisse prüfen" }).click();

  const panel = page.getByRole("dialog", { name: "Ergebnisse" });
  const tasks = panel.getByRole("region", { name: "Aufgaben" });
  await expect(tasks.getByRole("textbox", { name: "Text" })).toHaveValue("Angebot schicken");
  await expect(tasks.locator(".ai-results-source")).toHaveText("00:14");
  expect(proposals).toEqual([{ workspaceId: boot.workspace.id, source: { kind: "meeting", meetingId }, today: expect.any(String) }]);

  // The tasks into "Action Items": its properties are guessed, and kept for this meeting.
  await tasks.getByLabel("Ziel").selectOption({ label: "Datenbank: Action Items" });
  await expect(tasks.getByLabel("Zuständig", { exact: true }).first()).toBeVisible();
  await tasks.getByLabel("Für diese Quelle merken").check();
  await tasks.getByRole("textbox", { name: "Text" }).fill("Angebot an Contoso schicken");
  // The decision stays out.
  await panel.getByRole("region", { name: "Entscheidungen" }).getByRole("button", { name: "Verwerfen: Wir starten im Mai" }).click();
  await expect(panel.getByRole("region", { name: "Entscheidungen" })).toHaveCount(0);
  // On to the next result (#2025).
  await expect(panel.getByRole("button", { name: "Verwerfen: Konzept Mai" })).toBeFocused();
  expect(runs).toEqual([]);
  // Closing asks: what was edited here is kept nowhere else.
  await page.keyboard.press("Escape");
  const question = page.getByRole("alertdialog");
  await question.getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(tasks.getByRole("textbox", { name: "Text" })).toHaveValue("Angebot an Contoso schicken");

  await panel.getByRole("button", { name: "Annehmen (2)" }).click();
  await expect(panel.getByRole("status")).toContainText("2 Ergebnisse angenommen.");
  expect(runs).toHaveLength(1);
  const sent = runs[0] as { items: { id: string; text: string }[]; targets: { tasks: unknown }; remember: { tasks: boolean } };
  expect(sent.items.map((i) => [i.id, i.text])).toEqual([
    [ids.task, "Angebot an Contoso schicken"],
    [ids.page, "Konzept Mai"],
  ]);
  expect(sent.targets.tasks).toEqual({ kind: "database", databaseId: db, fields: { title: "title", assignee: "who", due: "when" } });
  expect(sent.remember.tasks).toBe(true);
  // Nothing sideways on a phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
