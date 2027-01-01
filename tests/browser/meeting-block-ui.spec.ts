import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { expectButtonsFree } from "./dialog-buttons";
import { holdRequests } from "./held-upload";

// The meeting block's interface (#229, #228, #199 comment): anchored menus
// that float above the content, a calm state after processing, the pickers
// for attendees and the calendar event, the transcript lock and the notes.
// The meeting's status, the workspace settings and the day's events are
// answered by the test (no transcription service needed).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// `record`: in the text of a database's record, which opens as a dialog.
type Options = { status?: Record<string, unknown>; settings?: Record<string, unknown>; record?: boolean };
async function openMeeting(page: Page, options: Options = {}) {
  const meetingId = randomUUID();
  const date = "2026-11-11";
  const status = {
    id: meetingId,
    status: "done",
    error: null,
    durationMs: 2481000,
    sessions: [{ n: 1, offsetMs: 0, durationMs: 2481000, state: "done", by: "someone", byName: "Ada" }],
    audio: [],
    audioUntil: null,
    summarizedAt: Date.now(),
    consentRequired: false,
    transcription: true,
    ...options.status,
  };
  const settings = { consentRequired: false, consentText: "", defaultConsentText: "Diese Besprechung wird aufgezeichnet.", transcription: true, ...options.settings };
  await page.route(`**/api/meetings/${meetingId}`, (r) => r.fulfill({ json: status }));
  await page.route("**/api/meetings/settings?*", (r) => r.fulfill({ json: settings }));
  await page.route("**/api/meetings/events?*", (r) =>
    r.fulfill({
      json: {
        events: [
          { title: "Wochentermin Produkt", start: `${date}T09:00:00`, end: `${date}T10:00:00`, timed: true, source: "Team-Kalender", pageId: "p1", rowId: "r1", calendar: true },
          { title: "Kundentermin", start: `${date}T14:30:00`, end: `${date}T15:00:00`, timed: true, source: "Kalender", uid: "u1", calendar: true },
          { title: `${date} 08:23 — OK (Flowplan)`, start: `${date}T08:23:00`, end: `${date}T08:23:00`, timed: true, source: "Sync-Log", pageId: "p2", rowId: "r2", calendar: false },
        ],
      },
    }),
  );
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (data: Record<string, unknown>) => (await page.request.post("/api/command", { headers: { origin }, data })).json();
  const { id } = await create({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Besprechung ${Date.now()}`, kind: options.record ? "database" : "document" });
  const row = options.record ? `&row=${(await create({ action: "row.create", pageId: id, cells: { title: "Wochentermin" } })).id}` : "";
  await page.goto(`/#page=${id}${row}`);
  const welcome = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
  await welcome.waitFor({ timeout: 3000 }).then(() => page.keyboard.press("Escape"), () => {});
  const text = options.record ? ".record-dialog .ProseMirror" : ".page-layout .ProseMirror";
  const editor = options.record ? page.locator(text) : page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  const segments = [
    ["s1", 3, "Willkommen, heute geht es um das Budget mit Herrn Mayr."],
    ["s2", 14, "Das Budget ist freigegeben."],
    ["s3", 31, "Untertitel im Auftrag des ZDF", true],
  ] as const;
  const html =
    `<p>Davor</p><div data-meeting="${meetingId}" data-meeting-title="Wochentermin" data-meeting-date="${date}" data-meeting-attendees='[{"name":"Gast Grace"}]' data-meeting-instructions="auto" class="meeting-block"><p class="meeting-title">Wochentermin</p><div class="meeting-parts">` +
    `<div data-meeting-part="summary"><h3>Aufgaben</h3><ul><li><p>Budget umsetzen <sup data-meeting-cite="s2" data-n="1">①</sup> <sup data-meeting-cite="s1" data-n="2" data-cite-start="3">00:03</sup> <sup data-meeting-cite="gone" data-n="3" data-cite-start="3725">1:02:05</sup></p></li></ul></div>` +
    `<div data-meeting-part="agenda"><p>Budget</p></div><div data-meeting-part="transcript">` +
    segments
      .map(([sid, start, text, hidden]) => `<p data-segment="${sid}" data-start="${start}" data-end="${start + 8}" data-speaker="Ada" data-track="me" data-session="1"${hidden ? ' data-hallucination="1"' : ""}>${text}</p>`)
      .join("") +
    `</div></div></div><p></p>`;
  await page.evaluate(
    ([content, text]) => {
      const dom = document.querySelector(text) as HTMLElement & { editor: { commands: { insertContent: (html: string) => boolean } } };
      dom.editor.commands.insertContent(content);
    },
    [html, text],
  );
  const block = page.locator(".meeting-block").first();
  await expect(block.locator(".meeting-head")).toBeVisible();
  return { block, editor, boot };
}

test("the settings menu opens anchored below the gear and closes with Escape, nothing moves", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "The phone's bottom sheet has its own test.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { block } = await openMeeting(page, { status: { audio: [{ session: 1, track: "me", url: "/api/files/x" }] } });
  // Calm after processing: no prominent button, one quiet line.
  await expect(block.locator(".meeting-status-done")).toHaveText("41:21 aufgenommen · transkribiert · zusammengefasst");
  await expect(block.locator(".button.primary")).toHaveCount(0);
  const tabs = await block.locator(".meeting-tabs").boundingBox();
  const gear = block.getByRole("button", { name: "Einstellungen der Besprechung" });
  await expect(gear).toHaveAttribute("aria-haspopup", "menu");
  await gear.click();
  await expect(gear).toHaveAttribute("aria-expanded", "true");
  const menu = page.getByRole("menu", { name: "Einstellungen der Besprechung" });
  await expect(menu).toBeVisible();
  const g = (await gear.boundingBox())!;
  const m = (await menu.boundingBox())!;
  expect(m.y).toBeGreaterThanOrEqual(g.y + g.height);
  expect(m.y - (g.y + g.height)).toBeLessThan(10);
  expect(Math.abs(m.x + m.width - (g.x + g.width))).toBeLessThan(2);
  expect(await block.locator(".meeting-tabs").boundingBox()).toEqual(tabs);
  // Continue first, destructive ones last, red and apart.
  const items = menu.getByRole("menuitem");
  await expect(items.first()).toHaveText("Weiter aufnehmen");
  await expect(menu.getByRole("menuitem", { name: "Audio jetzt löschen …" })).toHaveClass(/danger/);
  await expect(menu.getByRole("menuitem", { name: "Transkript löschen …" })).toHaveClass(/danger/);
  await expect(menu.getByRole("menuitem", { name: /^Sprache/ })).toContainText("Automatisch");
  // A second level, then back with Escape, then closed.
  await menu.getByRole("menuitem", { name: /^Anweisungen/ }).click();
  await expect(page.getByRole("menuitemradio", { name: "Automatisch" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("menuitemradio", { name: "Automatisch" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu.getByRole("menuitem", { name: /^Anweisungen/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(gear).toBeFocused();
  await expect(gear).toHaveAttribute("aria-expanded", "false");
  expect(await block.locator(".meeting-tabs").boundingBox()).toEqual(tabs);
  // Delete audio asks first.
  await gear.click();
  await page.getByRole("menuitem", { name: "Audio jetzt löschen …" }).click();
  const asked = page.getByRole("alertdialog", { name: /^Audio jetzt löschen\?/ });
  await expect(asked.getByRole("button", { name: "Löschen" })).toBeVisible();
  await asked.getByRole("button", { name: "Abbrechen" }).click();
  await expect(asked).toHaveCount(0);
  await page.screenshot({ path: "test-results/meeting-block-menu.png" });
  expect(errors).toEqual([]);
});

test("date, attendee chips and + share one centre line (#228)", async ({ page }) => {
  const { block } = await openMeeting(page);
  // The boxes and what is drawn inside them (the date is a form label, whose
  // content forms stack at the top).
  const centres = await block.locator(".meeting-meta > *").evaluateAll((els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect();
      const text = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent!.trim());
      let inner: DOMRect = el.querySelector("svg")?.getBoundingClientRect() || box;
      if (text) {
        const range = document.createRange();
        range.selectNodeContents(text);
        inner = range.getBoundingClientRect();
      }
      return [box.top + box.height / 2, inner.top + inner.height / 2];
    }),
  );
  expect(centres.length).toBe(3);
  for (const [box, inner] of centres) {
    expect(Math.abs(box - centres[0][0])).toBeLessThanOrEqual(1);
    expect(Math.abs(inner - centres[0][1])).toBeLessThanOrEqual(1.5);
  }
});

test("a failed meeting shows the error with its one action and the admin detail", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const { block } = await openMeeting(page, { status: { status: "failed", error: "Der Transkriptionsdienst ist nicht erreichbar.", errorDetail: "RangeError: Invalid array length" } });
  await expect(block.getByRole("alert")).toContainText("Der Transkriptionsdienst ist nicht erreichbar.");
  await expect(block.locator(".button.primary")).toHaveCount(1);
  await expect(block.locator(".button.primary")).toHaveText("Erneut verarbeiten");
  await expect(block.locator(".meeting-error-detail")).toHaveText("Details für Admins: RangeError: Invalid array length");
});

test("while it is transcribed the line says on how much audio and for how long, and the share of a recording sent in parts", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const progress = { share: null as number | null, elapsedMs: 20_000, audioMs: 62 * 60_000 };
  const { block } = await openMeeting(page, { status: { status: "transcribing", durationMs: 62 * 60_000, sessions: [{ n: 1, offsetMs: 0, durationMs: 62 * 60_000, state: "uploaded", by: "someone", byName: "Ada" }], progress } });
  const line = block.locator(".meeting-record-state");
  await expect(line).toHaveText("Wird transkribiert …");
  // The status is asked for every few seconds.
  progress.elapsedMs = 4.5 * 60_000;
  await expect(line).toHaveText("Aufnahme von 62 Min. wird transkribiert, seit 4 Min.");
  progress.share = 0.4;
  await expect(line).toHaveText("Wird transkribiert … 40 %");
});

test("attendees: search, keyboard, a guest from the typed text", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const { block, boot } = await openMeeting(page);
  // A member whose name no other member's name contains: other specs share
  // the workspace ("Cursor Kollegin" and "Cursor Kollegin mit einem sehr
  // langen Anzeigenamen"), so the first three letters may match two people.
  const names = (boot.members as { id: string; name: string }[]).map((m) => m.name);
  const me = names.find((n) => !names.some((o) => o !== n && o.toLowerCase().includes(n.toLowerCase()))) ?? names[0];
  const plus = block.getByRole("button", { name: "Teilnehmende hinzufügen" });
  const tabs = await block.locator(".meeting-tabs").boundingBox();
  await plus.click();
  const picker = page.getByRole("dialog", { name: "Teilnehmende hinzufügen" });
  const search = picker.getByRole("combobox");
  await expect(search).toBeFocused();
  expect(await block.locator(".meeting-tabs").boundingBox()).toEqual(tabs);
  await search.fill(me.toLowerCase());
  await expect(picker.getByRole("option").first()).toContainText(me);
  await expect(picker.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(block.locator(".meeting-meta")).toContainText(`@${me}`);
  // The member is in: not offered again; the text becomes a guest.
  await search.fill("Zoe Gast");
  await expect(picker.getByRole("option")).toHaveCount(1);
  await expect(picker.getByRole("option")).toHaveText("Gast „Zoe Gast“ hinzufügen");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(block.locator(".meeting-guest", { hasText: "Zoe Gast" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(plus).toBeFocused();
});

test("the event picker lists calendar appointments, other dated rows only on request", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const { block } = await openMeeting(page);
  const button = block.getByRole("button", { name: "Termin aus dem Kalender wählen" });
  await button.click();
  const picker = page.getByRole("dialog", { name: "Termin wählen" });
  await expect(picker.getByRole("option", { name: /Wochentermin Produkt/ })).toBeVisible();
  await expect(picker.getByRole("option", { name: /Kundentermin/ })).toBeVisible();
  await expect(picker.getByText("OK (Flowplan)")).toHaveCount(0);
  await expect(picker.getByRole("option").first()).toBeFocused();
  // Time on the left, grouped by calendar.
  await expect(picker.getByRole("listbox", { name: "Team-Kalender" }).getByRole("option")).toHaveText(/^09:00\s*Wochentermin Produkt$/);
  const more = picker.getByRole("button", { name: "Weitere Einträge dieses Tages (1)" });
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await more.click();
  await expect(picker.getByRole("option", { name: /OK \(Flowplan\)/ })).toBeVisible();
  await picker.getByRole("option", { name: /Wochentermin Produkt/ }).click();
  await expect(picker).toHaveCount(0);
  await expect(block.getByLabel("Titel der Besprechung")).toHaveValue("Wochentermin Produkt");
});

test("the transcript is locked until switched on; edited passages are marked; hidden lines on request", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const { block } = await openMeeting(page);
  await block.getByRole("tab", { name: "Transkript" }).click();
  const transcript = block.locator('[data-meeting-part="transcript"]');
  const first = transcript.locator('[data-segment="s1"]');
  await expect(transcript).toHaveAttribute("contenteditable", "false");
  const toggle = block.getByRole("button", { name: "Transkript bearbeiten" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await first.click();
  await page.keyboard.type("XYZ");
  await expect(first).toHaveText("Willkommen, heute geht es um das Budget mit Herrn Mayr.");
  // The invented line is hidden, with a switch.
  await expect(transcript.locator('[data-segment="s3"]')).toBeHidden();
  await block.getByRole("button", { name: "1 ausgeblendete Zeile anzeigen" }).click();
  await expect(transcript.locator('[data-segment="s3"]')).toBeVisible();
  // Unlocked: typing changes the passage and marks it.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(transcript).not.toHaveAttribute("contenteditable", "false");
  // At the end of the passage's text (its last line, right): after a click
  // in its middle the caret once stayed there, "End" not taken (CI run of
  // 4293a898, passed on retry) – the text is then typed in the middle.
  const passage = (await first.boundingBox())!;
  await first.click({ position: { x: passage.width - 4, y: passage.height - 8 } });
  await page.keyboard.press("End");
  await page.keyboard.type(" Ende");
  await expect(first).toHaveText("Willkommen, heute geht es um das Budget mit Herrn Mayr. Ende");
  await expect(first).toHaveAttribute("data-edited", "1");
  await expect(transcript.locator('[data-segment="s2"]')).not.toHaveAttribute("data-edited", "1");
  // Find and replace.
  await block.getByRole("button", { name: "Suchen und ersetzen" }).click();
  await block.getByLabel("Suchen", { exact: true }).fill("mayr");
  await expect(block.locator(".meeting-find-count")).toHaveText("1 Treffer");
  await block.getByLabel("Ersetzen durch").fill("Maier");
  await block.getByRole("button", { name: "Alle ersetzen" }).click();
  await expect(first).toContainText("Herrn Maier.");
  // Locked again.
  await toggle.click();
  await expect(transcript).toHaveAttribute("contenteditable", "false");
});

test("citation chips show their passage's time – also older numbered ones – and open the transcript there (#199)", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const { block } = await openMeeting(page);
  const chips = block.locator('[data-meeting-part="summary"] sup[data-meeting-cite]');
  // ① of an older summary is drawn from its segment (14 s), a newer chip
  // from its segment as well, one whose passage is gone keeps its stored time.
  await expect(chips).toHaveText(["00:14", "00:03", "1:02:05"]);
  await expect(chips.nth(0)).toHaveAttribute("aria-label", "Quelle 00:14: Das Budget ist freigegeben.");
  await expect(chips.nth(2)).toHaveAttribute("aria-label", "Quelle 1:02:05");
  await chips.nth(0).hover();
  const popover = block.locator(".meeting-cite-popover");
  await expect(popover).toContainText("00:14 · Ada");
  await expect(popover).toContainText("Das Budget ist freigegeben.");
  await chips.nth(0).click();
  await expect(block.getByRole("tab", { name: "Transkript" })).toHaveAttribute("aria-selected", "true");
  await expect(block.locator('[data-meeting-part="transcript"] [data-segment="s2"]')).toBeInViewport();
  // The same with the keyboard (#2023): the focus shows the passage, Enter
  // opens it and goes along to the transcript.
  await block.getByRole("tab", { name: "Zusammenfassung" }).click();
  await chips.nth(1).focus();
  await expect(popover).toContainText("00:03");
  await page.keyboard.press("Enter");
  await expect(block.getByRole("tab", { name: "Transkript" })).toBeFocused();
  await expect(popover).toHaveCount(0);
});

test("notes keep their place as a tab and stay editable after the recording", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const { block } = await openMeeting(page);
  await expect(block.getByRole("tab", { name: "Agenda" })).toHaveCount(0);
  // With the arrow key; the tab names the part below it (#2024).
  await block.getByRole("tab", { name: "Zusammenfassung" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(block.getByRole("tab", { name: "Notizen" })).toBeFocused();
  await expect(block.getByRole("tab", { name: "Notizen" })).toHaveAttribute("aria-selected", "true");
  await expect(block.getByRole("tablist").getByRole("button")).toHaveCount(0);
  await expect(block.getByRole("tabpanel", { name: "Notizen" })).toBeVisible();
  const notes = block.locator('[data-meeting-part="agenda"]');
  await expect(notes).toBeVisible();
  await notes.locator("p").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(", Roadmap");
  await expect(notes).toHaveText("Budget, Roadmap");
});

test("transcribe again asks first whether corrected passages stay", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const bodies: Record<string, unknown>[] = [];
  const { block } = await openMeeting(page, { status: { audio: [{ session: 1, track: "me", url: "/api/files/x" }] } });
  await page.route("**/api/meetings/*/retranscribe", async (r) => {
    const body = r.request().postDataJSON();
    bodies.push(body);
    await r.fulfill({ json: { status: body.dryRun ? "done" : "transcribing", edited: 2, started: !body.dryRun } });
  });
  await block.getByRole("button", { name: "Einstellungen der Besprechung" }).click();
  await page.getByRole("menuitem", { name: "Erneut transkribieren" }).click();
  const dialog = page.getByRole("dialog", { name: "Erneut transkribieren" });
  await expect(dialog).toContainText("2 Stellen im Transkript wurden von Hand korrigiert.");
  await expectButtonsFree(dialog);
  await dialog.getByRole("button", { name: "2 korrigierte Stellen behalten" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => bodies.length).toBe(2);
  expect(bodies[0].dryRun).toBe(true);
  expect(bodies[1].dryRun).toBeUndefined();
  expect(bodies[1].force).toBeUndefined();
});

test("the summary's tasks notify their people only after “Zuständige benachrichtigen”", async ({ page }) => {
  const pendingAssignees = [
    { id: "u-ben", name: "Ben" },
    { id: "u-cleo", name: "Cleo" },
  ];
  const bodies: Record<string, unknown>[] = [];
  const { block } = await openMeeting(page, { status: { pendingAssignees } });
  await page.route("**/api/meetings/*/assignees", async (r) => {
    bodies.push(r.request().postDataJSON());
    await r.fulfill({ json: { id: "m", status: "done", error: null, durationMs: 2481000, sessions: [], audio: [], audioUntil: null, summarizedAt: Date.now(), pendingAssignees: [], consentRequired: false, transcription: true, told: 2 } });
  });
  const offer = block.locator(".meeting-assignees");
  await expect(offer).toContainText("Die KI-Zusammenfassung hat Aufgaben an Ben und Cleo vergeben. Benachrichtigt wird erst, wenn du es bestätigst.");
  // Inside the block, also on a phone.
  const area = (await block.boundingBox())!;
  for (const box of [await offer.boundingBox(), await offer.getByRole("button", { name: "Nicht benachrichtigen" }).boundingBox()]) {
    expect(box!.x).toBeGreaterThanOrEqual(area.x - 1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(area.x + area.width + 1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Only on the summary tab.
  await block.getByRole("tab", { name: "Transkript" }).click();
  await expect(offer).toHaveCount(0);
  await block.getByRole("tab", { name: "Zusammenfassung" }).click();
  await offer.getByRole("button", { name: "Zuständige benachrichtigen" }).click();
  await expect(offer).toHaveCount(0);
  expect(bodies).toEqual([{ notify: true }]);
});

test("a recording to upload waits for the consent, then uploads; no recording starts", async ({ page }) => {
  const { block } = await openMeeting(page, { settings: { consentRequired: true } });
  const sent: { path: string; body: Record<string, unknown> | null }[] = [];
  await page.route(/\/api\/meetings\/[0-9a-f-]{36}\/(start|chunk|finish)/, async (r) => {
    const path = new URL(r.request().url()).pathname.split("/").pop()!;
    sent.push({ path, body: path === "chunk" ? null : r.request().postDataJSON() });
    await r.fulfill({ json: { session: 2 } });
  });
  await block.locator('input[type="file"]').setInputFiles({ name: "termin.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("no real sound") });
  const dialog = page.getByRole("dialog", { name: "Einwilligung" });
  await expect(dialog.getByRole("button", { name: "Aufnahme starten" })).toHaveCount(0);
  const upload = dialog.getByRole("button", { name: "Hochladen" });
  await expect(upload).toBeDisabled();
  await expectButtonsFree(dialog);
  expect(sent).toEqual([]);
  // Inside the dialog, and not over its close button.
  const [area, button, close] = [(await dialog.boundingBox())!, (await upload.boundingBox())!, (await dialog.getByRole("button", { name: "Schließen" }).boundingBox())!];
  expect(button.x + button.width).toBeLessThanOrEqual(area.x + area.width);
  expect(button.x + button.width <= close.x || button.y >= close.y + close.height).toBe(true);
  await dialog.getByRole("checkbox").check();
  await upload.click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => sent.map((x) => x.path), { timeout: 20_000 }).toEqual(["start", "chunk", "finish"]);
  expect(sent[0].body).toMatchObject({ consent: true, tracks: ["mixed"] });
});

test("the consent's “Aufnahme starten” is whole and beside the close button (#1249)", async ({ page }) => {
  const { block } = await openMeeting(page, { settings: { consentRequired: true } });
  await block.getByRole("button", { name: "Einstellungen der Besprechung" }).click();
  await page.getByRole("menuitem", { name: "Weiter aufnehmen" }).click();
  const dialog = page.getByRole("dialog", { name: "Einwilligung" });
  await expect(dialog.getByRole("button", { name: "Aufnahme starten" })).toBeDisabled();
  await expectButtonsFree(dialog);
});

test("phones: the settings menu is a bottom sheet", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "Phones only.");
  const { block } = await openMeeting(page, { status: { audio: [{ session: 1, track: "me", url: "/api/files/x" }] } });
  // The player holds the recording before a time chip is tapped.
  await expect(block.locator(".meeting-audio")).toHaveAttribute("src", "/api/files/x");
  // The tabs and the question button beside them on one line, inside the block.
  const ask = (await block.getByRole("button", { name: "Frag diese Besprechung" }).boundingBox())!;
  const tabs = (await block.getByRole("tablist").boundingBox())!;
  const around = (await block.boundingBox())!;
  expect(Math.abs(ask.y + ask.height / 2 - tabs.y - tabs.height / 2)).toBeLessThan(6);
  expect(ask.x + ask.width).toBeLessThanOrEqual(around.x + around.width);
  await block.getByRole("button", { name: "Einstellungen der Besprechung" }).click();
  const sheet = page.getByRole("dialog", { name: "Besprechung" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("menuitem", { name: "Weiter aufnehmen" })).toBeVisible();
  const box = (await sheet.boundingBox())!;
  expect(box.y + box.height).toBeGreaterThan(page.viewportSize()!.height - 4);
  // It stays open (the editor drew the block anew and closed it) and leads on.
  await sheet.getByRole("menuitem", { name: "Audio jetzt löschen …" }).click();
  const asked = page.getByRole("alertdialog", { name: /^Audio jetzt löschen\?/ });
  await asked.getByRole("button", { name: "Abbrechen" }).click();
  await expect(asked).toHaveCount(0);
  await block.getByRole("button", { name: "Einstellungen der Besprechung" }).click();
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
});

test("a meeting as a full page: “Zurück” at the top left, Escape and back make it small again, Tab stays in it", async ({ page }, testInfo) => {
  const { block } = await openMeeting(page);
  const size = block.getByRole("button", { name: "Als ganze Seite", exact: true });
  const back = block.getByRole("button", { name: "Zurück", exact: true });
  await expect(back).toHaveCount(0);
  await size.click();
  await expect(block).toHaveClass(/meeting-expanded/);
  // One way back, at the top left and with its name on it (#2099): the
  // symbol at the right is gone, the focus is on the button.
  await expect(size).toHaveCount(0);
  await expect(back).toBeFocused();
  await expect(back).toHaveText("Zurück");
  const around = (await block.boundingBox())!;
  const button = (await back.boundingBox())!;
  expect(button.x - around.x).toBeLessThan(20);
  expect(button.y - around.y).toBeLessThan(20);
  expect(button.y + button.height).toBeLessThanOrEqual((await block.getByLabel("Titel der Besprechung").boundingBox())!.y);
  // Nothing moves sideways, and the handles of the page's blocks do not look
  // out beside it.
  expect(await block.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await expect(page.locator(".document-block-handle").filter({ visible: true })).toHaveCount(0);
  // It stays there over a long meeting scrolled down.
  await page.addStyleTag({ content: ".meeting-expanded .meeting-content { min-height: 3000px; }" });
  expect(await block.evaluate((el) => (el.scrollTop = 900) && el.scrollTop)).toBe(900);
  await expect.poll(async () => Math.round((await back.boundingBox())!.y)).toBe(Math.round(button.y));
  await back.click();
  await expect(block).not.toHaveClass(/meeting-expanded/);
  await expect(back).toHaveCount(0);
  await expect(size).toBeFocused();
  await size.click();
  await expect(back).toBeFocused();
  if (testInfo.project.name === "mobile") {
    await page.goBack();
    await expect(block).not.toHaveClass(/meeting-expanded/);
    await expect(block).toBeVisible();
    await expect(size).toBeVisible();
    return;
  }
  const inside = () => block.evaluate((el) => el.contains(document.activeElement));
  for (const key of ["Shift+Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab", "Tab"]) {
    await page.keyboard.press(key);
    expect(await inside()).toBe(true);
  }
  // Its menu closes first.
  await block.getByRole("button", { name: "Einstellungen der Besprechung" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(block).toHaveClass(/meeting-expanded/);
  await page.keyboard.press("Escape");
  await expect(block).not.toHaveClass(/meeting-expanded/);
  await expect(size).toBeFocused();
  // From its text as well; the caret stays there.
  await size.click();
  await block.getByText("Budget umsetzen").click();
  await page.keyboard.press("Escape");
  await expect(block).not.toHaveClass(/meeting-expanded/);
});

// The record's dialog hears Escape before the meeting does (#2081).
test("a meeting as a full page in a record: Escape makes it small again, the record stays", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "A keyboard.");
  const { block } = await openMeeting(page, { record: true });
  const record = page.locator(".modal.record-dialog");
  const size = block.getByRole("button", { name: "Als ganze Seite", exact: true });
  for (const caret of [true, false]) {
    await size.click();
    await expect(block).toHaveClass(/meeting-expanded/);
    if (caret) await block.getByText("Budget umsetzen").click();
    await page.keyboard.press("Escape");
    await expect(block).not.toHaveClass(/meeting-expanded/);
    await expect(record).toBeVisible();
  }
});

test("asking the meeting shows that it reads, and never the last answer below a new question", async ({ page }) => {
  const { block } = await openMeeting(page);
  let asked = 0,
    release = () => {};
  const answers = ["Das Budget ist **freigegeben** [S1].", "Herr Mayr."];
  await page.route("**/api/meetings/*/ask", async (route) => {
    asked++;
    await new Promise<void>((done) => (release = done));
    await route.fulfill({ contentType: "text/plain; charset=utf-8", headers: { "X-Flowplan-Segments": Buffer.from('["s2"]').toString("base64") }, body: answers.shift()! });
  });
  await block.getByRole("button", { name: "Frag diese Besprechung" }).click();
  const field = block.getByRole("textbox", { name: "Frage zur Besprechung" });
  const thinking = block.getByText("Liest das Transkript …");
  await field.fill("Was ist mit dem Budget?");
  await field.press("Enter");
  await expect(thinking).toBeVisible();
  await expect.poll(() => asked).toBe(1);
  release();
  const answer = block.locator(".meeting-answer");
  await expect(answer).toContainText("Das Budget ist freigegeben");
  await expect(thinking).toHaveCount(0);
  await field.fill("Wer war dabei?");
  await field.press("Enter");
  await expect(thinking).toBeVisible();
  await expect(answer).toHaveCount(0);
  await expect.poll(() => asked).toBe(2);
  release();
  await expect(answer).toHaveText("Herr Mayr.");
});

test("a recording on its way shows its share and can be given up", async ({ page }) => {
  const { block } = await openMeeting(page, { status: { status: "new", sessions: [], durationMs: 0, summarizedAt: null } });
  await page.route("**/api/meetings/*/start", (route) => route.fulfill({ json: { session: 1 } }));
  const given: unknown[] = [];
  await page.route("**/api/meetings/*/cancel", (route) => {
    given.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  const pieces = await holdRequests(page, "**/api/meetings/*/chunk?*");
  await block.locator('input[type="file"]').first().setInputFiles({ name: "termin.m4a", mimeType: "audio/mp4", buffer: Buffer.alloc(100_000) });
  const bar = block.getByRole("progressbar", { name: "Aufnahme hochladen" });
  // (The browser first tries to read how long the recording is.)
  await expect(bar).toBeVisible({ timeout: 20_000 });
  await pieces.arrived(1);
  await block.locator(".meeting-record-state").getByRole("button", { name: "Abbrechen" }).click();
  await expect(bar).toHaveCount(0);
  await pieces.ended(1);
  // The server forgets the session; the block is as it was before.
  await expect.poll(() => given).toEqual([{ session: 1 }]);
  await expect(block.getByRole("button", { name: "Aufnahme starten" }).first()).toBeVisible();
});
