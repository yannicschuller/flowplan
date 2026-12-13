// The overview page of a sub-space (#858, modules/workspaces/ui/subspace-overview.tsx):
// the wiki home lists every page of its own (a recently changed one too),
// a sub-space's own symbol replaces the folder, and what the cards show –
// tags, a date, up to two page properties – is the sub-space's choice
// (spaces.card_fields, schema 161, "space.overview" { cards }), with the
// values from GET /api/space-cards for readable pages only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Space } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-subspace-overview-"));
const { id, run, one, all, SCHEMA_VERSION } = await import("../modules/platform/db");
const { command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { spaceCardValues } = await import("../modules/workspaces/subspaces");
const { DEFAULT_SPACE_ICON } = await import("../modules/workspaces/space-appearance");
const { cardDate, cardFieldsOf, DEFAULT_CARD_FIELDS, hasOwnSpaceIcon, wikiLists } = await import("../modules/workspaces/subspace-tree");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}-${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const act = async <Input extends { action: string }>(who: Identity, input: Input): Promise<any> => await command(who, input);
const space = async (sid: string) => (await one<Space>("SELECT * FROM spaces WHERE id=?", sid))!;
async function rejects(promise: Promise<unknown>, status: number) {
  await assert.rejects(promise, (e: { status?: number }) => e.status === status);
}

test("the wiki home lists every page of its own; recently changed takes none away", () => {
  const own = [
    { id: "a", title: "Alpha", updated_at: "2026-01-01 10:00:00" },
    { id: "b", title: "Beta", updated_at: "2026-03-01 10:00:00" },
    { id: "c", title: "Gamma", updated_at: "2026-02-01 10:00:00" },
  ];
  const deeper = [{ id: "d", title: "Tief", updated_at: "2026-04-01 10:00:00" }, { id: "j", title: "Tag", updated_at: "2026-05-01 10:00:00", journal_date: "2026-05-01" }];
  const { pages, recent } = wikiLists(own, [...own, ...deeper], []);
  // Aurelie's case: the two pages changed last stay in the list of pages.
  assert.deepEqual(pages.map((p) => p.id), ["a", "b", "c"]);
  assert.deepEqual(recent.map((p) => p.id), ["d", "b", "c", "a"]);
  // Pinned pages show above, not twice; tree order is kept.
  assert.deepEqual(wikiLists(own, own, ["b"]).pages.map((p) => p.id), ["a", "c"]);
  assert.equal(wikiLists(own, own, [], 2).recent.length, 2);
});

test("a sub-space's own symbol, else the folder", () => {
  assert.equal(DEFAULT_SPACE_ICON, "folder");
  assert.equal(hasOwnSpaceIcon({ icon: "folder", icon_color: "none" }), false);
  assert.equal(hasOwnSpaceIcon({ icon: "", icon_color: undefined }), false);
  assert.equal(hasOwnSpaceIcon({ icon: "📚", icon_color: "none" }), true);
  assert.equal(hasOwnSpaceIcon({ icon: "icon:book:blue" }), true);
  assert.equal(hasOwnSpaceIcon({ icon: "folder", icon_color: "green" }), true);
});

test("what the cards show: the stored choice, read leniently", () => {
  assert.deepEqual(cardFieldsOf(null), DEFAULT_CARD_FIELDS);
  assert.deepEqual(cardFieldsOf("{"), DEFAULT_CARD_FIELDS);
  assert.deepEqual(cardFieldsOf("[]"), DEFAULT_CARD_FIELDS);
  const a = "0b7a1e3c-6f0e-4c39-9b8e-0d6c1f1c2a11",
    b = "1b7a1e3c-6f0e-4c39-9b8e-0d6c1f1c2a11",
    c = "2b7a1e3c-6f0e-4c39-9b8e-0d6c1f1c2a11";
  assert.deepEqual(cardFieldsOf(JSON.stringify({ tags: false, date: "created", properties: [a, a, "x", 3, b, c] })), { tags: false, date: "created", properties: [a, b] });
  assert.deepEqual(cardFieldsOf({ date: "tomorrow" }), DEFAULT_CARD_FIELDS);
  const page = { updated_at: "2026-02-01 10:00:00", created_at: "2026-01-01 10:00:00" };
  assert.equal(cardDate(page, DEFAULT_CARD_FIELDS), page.updated_at);
  assert.equal(cardDate(page, { ...DEFAULT_CARD_FIELDS, date: "created" }), page.created_at);
  assert.equal(cardDate(page, { ...DEFAULT_CARD_FIELDS, date: "" }), null);
});

test("schema 161: spaces.card_fields, also in the PostgreSQL schema", async () => {
  assert.ok(SCHEMA_VERSION >= 161);
  // Works on SQLite and PostgreSQL alike: the column exists or the query fails.
  await all("SELECT card_fields FROM spaces LIMIT 1");
  assert.match(readFileSync("modules/platform/db-driver/postgres-schema.json", "utf8"), /card_fields TEXT/);
});

test("the cards' choice: who may write, properties of the space's context only; values for readable pages only", async () => {
  const owner = await user("Owner"),
    bob = await user("Bob"),
    carol = await user("Carol"),
    stranger = await user("Stranger");
  const wid = await createWorkspace(owner.id, "Acme", false, false);
  await createWorkspace(stranger.id, "Other", false, false);
  await run("INSERT INTO members VALUES(?,?,?)", wid, bob.id, "editor");
  await run("INSERT INTO members VALUES(?,?,?)", wid, carol.id, "viewer");
  const firma = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const handbuch = (await act(bob, { action: "space.create", workspaceId: wid, name: "Handbuch", parentId: firma })).id;
  const personal = (await act(owner, { action: "space.create", workspaceId: wid, name: "Personal", parentId: firma, private: true })).id;
  const summary = (await act(owner, { action: "property.save", workspaceId: wid, name: "Kurzbeschreibung", type: "text" })).id;
  const due = (await act(owner, { action: "property.save", workspaceId: wid, name: "Fällig", type: "date" })).id;
  const created = (await act(owner, { action: "property.save", workspaceId: wid, name: "Angelegt", type: "created_at" })).id;
  const elsewhere = (await act(owner, { action: "property.save", workspaceId: wid, name: "Nur Personal", type: "text", spaceId: personal })).id;
  const onboarding = (await act(bob, { action: "page.create", workspaceId: wid, spaceId: handbuch, title: "Onboarding" })).id;
  const urlaub = (await act(bob, { action: "page.create", workspaceId: wid, spaceId: handbuch, title: "Urlaub" })).id;
  await act(bob, { action: "page.properties", pageId: onboarding, values: { [summary]: "Alles für die erste Woche", [due]: "2026-12-24" }, addTags: ["Neu"] });

  // Viewers may not choose; editors may.
  await rejects(act(carol, { action: "space.overview", spaceId: handbuch, cards: { tags: true, date: "", properties: [summary] } }), 403);
  await assert.rejects(act(bob, { action: "space.overview", spaceId: handbuch, cards: { tags: true, date: "", properties: [summary, due, created] } }), { name: "ZodError" });
  await assert.rejects(act(bob, { action: "space.overview", spaceId: handbuch, cards: { tags: true, date: "soon", properties: [] } }), { name: "ZodError" });
  // Computed properties and those of another space are left out.
  const saved = await act(bob, { action: "space.overview", spaceId: handbuch, cards: { tags: false, date: "created", properties: [created, elsewhere] } });
  assert.deepEqual(saved.cards, { tags: false, date: "created", properties: [] });
  const chosen = await act(bob, { action: "space.overview", spaceId: handbuch, cards: { tags: true, date: "updated", properties: [summary, due] } });
  assert.deepEqual(chosen.cards, { tags: true, date: "updated", properties: [summary, due] });
  assert.deepEqual(JSON.parse((await space(handbuch)).card_fields!), chosen.cards);
  // Other overview changes keep the choice.
  await act(bob, { action: "space.overview", spaceId: handbuch, overview: "cards" });
  assert.deepEqual(cardFieldsOf((await space(handbuch)).card_fields), chosen.cards);

  // Everyone who reads the pages sees the values; empty ones are left out.
  for (const who of [bob, carol]) {
    const { values } = await spaceCardValues(who, handbuch);
    assert.deepEqual(values, { [onboarding]: { [summary]: "Alles für die erste Woche", [due]: "2026-12-24" } });
    assert.equal(values[urlaub], undefined);
  }
  await rejects(spaceCardValues(stranger, handbuch), 403);
  // The choice just made, named before it is saved: only properties the
  // space's pages can have.
  assert.deepEqual((await spaceCardValues(carol, handbuch, [due, elsewhere])).values, { [onboarding]: { [due]: "2026-12-24" } });
  assert.deepEqual((await spaceCardValues(carol, handbuch, [])).values, {});
  await assert.rejects(spaceCardValues(carol, handbuch, [summary, due, created]), { name: "ZodError" });

  // A sub-space with its own access: nothing for who cannot read its pages.
  const secret = (await act(owner, { action: "page.create", workspaceId: wid, spaceId: personal, title: "Gehälter" })).id;
  await act(owner, { action: "page.properties", pageId: secret, values: { [summary]: "geheimwortzebra" } });
  await act(owner, { action: "space.overview", spaceId: personal, cards: { tags: true, date: "", properties: [summary] } });
  assert.deepEqual((await spaceCardValues(owner, personal)).values, { [secret]: { [summary]: "geheimwortzebra" } });
  assert.deepEqual((await spaceCardValues(bob, personal)).values, {});
  // A page in the trash is left out.
  await run("UPDATE pages SET deleted_at=CURRENT_TIMESTAMP WHERE id=?", secret);
  assert.deepEqual((await spaceCardValues(owner, personal)).values, {});

  // A copy of the space keeps what its cards show.
  const s = await space(firma);
  const copy = (await act(owner, { action: "space.duplicate", spaceId: firma, version: s.version, name: "Firma 2", visibility: "team" })).id;
  const handbuchCopy = (await one<Space>("SELECT * FROM spaces WHERE parent_id=? AND name='Handbuch'", copy))!;
  assert.deepEqual(cardFieldsOf(handbuchCopy.card_fields), chosen.cards);
});
