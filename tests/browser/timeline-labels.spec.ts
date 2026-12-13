import { test, expect } from "@playwright/test";
import { namedBootstrapEntry } from "../helpers/bootstrap-result";

// The properties beside a timeline bar's title ("Neben dem Titel zeigen"):
// a person property showed the raw user id ("FINISHING · POST · cea38fa8-…")
// instead of the name; created by, select and checkbox read as on cards.
// A person title (#529) reads by name in the timeline, the calendar and
// the board too.
test("timeline labels and titles show people by name, not their ids", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const me = namedBootstrapEntry(boot.user);
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const name = `Timeline labels ${info.project.name} ${Date.now()}`;
  const area = await command({ action: "space.create", workspaceId: boot.workspace.id, name, private: true });
  const create = async (title: string) => command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: area.id, kind: "database", title });
  try {
    const plan = await create(name);
    const range = { filters: [], sorts: [], dateField: "start", endDateField: "end" };
    await command({
      action: "database.update",
      pageId: plan.id,
      version: 1,
      fields: [
        { id: "title", name: "Name", type: "text" },
        { id: "start", name: "Beginn", type: "date" },
        { id: "end", name: "Ende", type: "date" },
        { id: "phase", name: "Phase", type: "select", options: ["POST", "PRE"] },
        { id: "who", name: "Zuständig", type: "person" },
        { id: "by", name: "Erstellt von", type: "created_by" },
        { id: "done", name: "Fertig", type: "checkbox" },
      ],
      views: [{ id: "timeline", name: "Timeline", type: "timeline", ...range, timeline: { scale: "month", showWeekends: true, labelFields: ["phase", "who", "by", "done"] } }],
    });
    const row = await command({ action: "row.create", pageId: plan.id, cells: { title: "FINISHING Gæt Landet", start: "2026-09-22", end: "2026-09-30", phase: "POST", who: me.id, done: true } });

    // A database whose title is a person (#529).
    const people = await create(`${name} people`);
    await command({
      action: "database.update",
      pageId: people.id,
      version: 1,
      fields: [
        { id: "title", name: "Person", type: "person" },
        { id: "start", name: "Beginn", type: "date" },
        { id: "end", name: "Ende", type: "date" },
        { id: "state", name: "Status", type: "select", options: ["Offen", "Fertig"] },
      ],
      views: [
        { id: "timeline", name: "Timeline", type: "timeline", ...range, timeline: { scale: "month", showWeekends: true } },
        { id: "calendar", name: "Kalender", type: "calendar", ...range },
        { id: "board", name: "Board", type: "board", filters: [], sorts: [], groupBy: "state" },
      ],
    });
    const person = await command({ action: "row.create", pageId: people.id, cells: { title: me.id, start: "2026-09-22", end: "2026-09-23", state: "Offen" } });

    await page.goto(`/#page=${plan.id}`);
    const timeline = page.getByRole("region", { name: "Timeline", exact: true });
    await timeline.getByRole("button", { name: "Timeline-Einstellungen", exact: true }).first().click();
    await timeline.getByLabel("Timeline: Datum", { exact: true }).fill("2026-09-21");
    const detail = timeline.locator(`[data-row-id="${row.id}"] .timeline-range-detail`).first();
    await expect(detail).toHaveText(` · POST · ${me.name} · ${me.name} · ✓ Fertig`);
    await expect(timeline).not.toContainText(me.id);

    await page.goto(`/#page=${people.id}`);
    const peopleTimeline = page.getByRole("region", { name: "Timeline", exact: true });
    await peopleTimeline.getByRole("button", { name: "Timeline-Einstellungen", exact: true }).first().click();
    await peopleTimeline.getByLabel("Timeline: Datum", { exact: true }).fill("2026-09-21");
    await expect(peopleTimeline.locator(`[data-row-id="${person.id}"] .timeline-range-body`).first()).toHaveAttribute("aria-label", `${me.name}: 2026-09-22 bis 2026-09-23`);
    await expect(peopleTimeline).not.toContainText(me.id);
  } finally {
    const boot = await (await page.request.get("/api/bootstrap")).json(),
      space = boot.managedSpaces.find((s: { id: string }) => s.id === area.id);
    if (space) {
      await command({ action: "space.delete", spaceId: area.id, version: space.version, confirmName: name });
      await command({ action: "space.purge", spaceId: area.id, version: space.version + 1, confirmName: name });
    }
  }
});
