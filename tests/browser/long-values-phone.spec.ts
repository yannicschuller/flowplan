import { test, expect, type Page } from "@playwright/test";

// Long values stay in their place on narrow phones: a choice ends in "…" in
// the table's cards and the list, and a shared page is never wider than the
// screen, whatever its title or its values are.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LONG = "Rückfrage beim Kunden und Freigabe durch die Leitung";

const width = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

test("long choices and titles fit a phone, in the app and shared", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The phone's own layout.");
  // The specs start with tables shown as tables (playwright.config.ts); here the cards.
  await page.addInitScript(() => {
    try {
      localStorage.removeItem("flowplan-phone-table");
    } catch {
      // No storage on the empty first page.
    }
  });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const db = (await command({ action: "page.create", ...where, title: "Lange Werte", kind: "database" })).id as string;
  const { database } = await (await page.request.get(`/api/pages/${db}`)).json();
  const view = (id: string, name: string, type: string) => ({ id, name, type, filters: [], sorts: [] });
  await command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "state", name: "Status", type: "select", options: [LONG], optionColors: { [LONG]: "purple" } },
      { id: "tags", name: "Tags", type: "multiselect", options: [LONG, "Marketing"], optionColors: { [LONG]: "orange" } },
    ],
    views: [view("table", "Tabelle", "table"), view("list", "Liste", "list")],
  });
  const row = (await command({ action: "row.create", pageId: db, cells: { title: "Angebot", state: LONG, tags: ["Marketing", LONG] } })).id as string;
  const doc = (await command({ action: "page.create", ...where, title: "Rindfleischetikettierungsüberwachungsaufgaben" })).id as string;
  const share = async (pageId: string) => (await command({ action: "share.create", pageId, role: "viewer", name: "Gast" })).token as string;

  for (const size of [320, 390]) {
    await page.setViewportSize({ width: size, height: 844 });
    for (const [id, place] of [
      ["table", ".phone-card"],
      ["list", ".record-list-item"],
    ]) {
      // Another query each time loads anew; the view leaves the address once it is open.
      await page.goto(`/?${id}${size}#page=${db}&view=${id}`);
      const card = page.locator(place).filter({ hasText: "Angebot" });
      const chips = card.locator(".tag", { hasText: LONG });
      await expect(chips).toHaveCount(2);
      const edge = (await card.boundingBox())!;
      for (const chip of await chips.all()) {
        const box = (await chip.boundingBox())!;
        expect(box.x + box.width, `${id} at ${size} px`).toBeLessThanOrEqual(edge.x + edge.width);
      }
    }
  }
  const shared = { page: await share(doc), record: `${await share(db)}/${db}?row=${row}` };
  for (const size of [320, 390])
    for (const [name, path] of Object.entries(shared)) {
      await page.setViewportSize({ width: size, height: 750 });
      await page.goto(`/share/${path}`);
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
      expect(await width(page), `${name} at ${size} px`).toBeLessThanOrEqual(size);
    }
});
