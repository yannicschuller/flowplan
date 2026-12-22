// The building blocks (#836, modules/feature-modules/feature-blocks.ts) and their three levels
// (modules/feature-modules/feature-levels.ts), pure – no database:
//   - the catalogue: about twenty blocks in five groups, ids unique and
//     stable (the twelve of #378/#386 kept, every switchable one a
//     FEATURE_MODULES id), texts in German and English, an icon the cards
//     know, dependencies that exist and have no cycle, documents, databases
//     and tasks always on;
//   - dependencies: off takes the blocks that need it along, on brings what
//     it needs (switchBlock's `also` names them for the warning);
//   - the level matrix: instance → workspace → person, each only restricts;
//     a card a level above switched off is locked and names that level;
//     fixed blocks are always on;
//   - the media slot (/features/<language>/<id>.webp and .webm, #837) and the stored
//     lists: a block a later version adds is in nobody's list, so it is on.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ALWAYS_ON,
  FEATURE_BLOCKS,
  FEATURE_GROUPS,
  GROUP_TEXTS,
  blocksOfGroup,
  dependentsOf,
  featureBlock,
  isBlockId,
  isFixedBlock,
  requirementsOf,
  switchBlock,
  withDependents,
  withRequirements,
} from "../modules/feature-modules/feature-blocks";
import { FEATURE_MODULES, hiddenModulesOf, type FeatureModule } from "../modules/instance/feature-modules";
import { cardState, offReason, resolveLevels } from "../modules/feature-modules/feature-levels";
import { FEATURE_MEDIA, featureMedia, featureStill, featureVideo } from "../modules/feature-modules/feature-media";

const ORIGINAL = ["flashcards", "whiteboards", "notebooks", "journal", "dashboards", "workflows", "drawio", "ai", "views", "forms", "meetings", "comments"];

test("the catalogue: about twenty blocks in five groups, stable ids, both languages, known icons", () => {
  assert.ok(FEATURE_BLOCKS.length >= 18 && FEATURE_BLOCKS.length <= 26, `${FEATURE_BLOCKS.length} blocks`);
  assert.deepEqual([...FEATURE_GROUPS], ["writing", "organising", "planning", "learning", "sharing"]);
  const ids = FEATURE_BLOCKS.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length, "ids unique");
  // The twelve of before stay with the same ids, and every switchable block is
  // a stored id; the fixed ones are not switchable.
  for (const id of ORIGINAL) assert.ok(FEATURE_MODULES.some((module) => module === id), id);
  assert.deepEqual([...ids].filter((id) => !isFixedBlock(id)).sort(), [...FEATURE_MODULES].sort());
  assert.deepEqual([...ALWAYS_ON], ["documents", "databases", "tasks"]);
  for (const id of ALWAYS_ON) assert.ok(featureBlock(id).fixed, id);
  const cards = readFileSync("modules/feature-modules/ui/feature-cards.tsx", "utf8");
  for (const group of FEATURE_GROUPS) {
    assert.ok(blocksOfGroup(group).length > 0, group);
    assert.ok(GROUP_TEXTS[group].title.de && GROUP_TEXTS[group].title.en, group);
  }
  for (const block of FEATURE_BLOCKS) {
    assert.ok(FEATURE_GROUPS.includes(block.group), block.id);
    assert.ok(block.label.de && block.label.en && block.description.de && block.description.en, block.id);
    assert.ok(block.description.en.endsWith("."), `${block.id}: one sentence`);
    assert.ok(block.description.en.length <= 120, `${block.id}: one short line`);
    assert.ok(new RegExp(`\\b${block.icon},`).test(cards), `${block.id}: icon ${block.icon} in FEATURE_ICONS`);
    if (block.content) assert.ok(block.content.one.de && block.content.other.en, block.id);
  }
  assert.ok(isBlockId("pdf") && isBlockId("tasks") && !isBlockId("nonsense"));
});

test("dependencies exist, have no cycle and only point at blocks", () => {
  for (const block of FEATURE_BLOCKS) {
    for (const r of block.requires) assert.ok(isBlockId(r), `${block.id} requires ${r}`);
    assert.ok(!requirementsOf(block.id).some((id) => id === block.id), `${block.id}: no cycle`);
  }
  // Fixed blocks never show up as a requirement to switch on.
  assert.deepEqual(requirementsOf("flashcards"), []);
  assert.deepEqual(requirementsOf("calendar"), ["views"]);
  assert.deepEqual(dependentsOf("views"), ["calendar"]);
  assert.deepEqual(withDependents(["views"]), ["views", "calendar"]);
  assert.deepEqual(withRequirements(["calendar"]), ["views", "calendar"]);
});

test("switching: off names what goes along, on turns on what is required", () => {
  const off = switchBlock([], "views", false);
  assert.deepEqual(off.off, ["views", "calendar"]);
  assert.deepEqual(off.also, ["calendar"]);
  // Already off: not named again.
  assert.deepEqual(switchBlock(["calendar"], "views", false).also, []);
  const on = switchBlock(["views", "calendar", "ai"], "calendar", true);
  assert.deepEqual(on.off, ["ai"]);
  assert.deepEqual(on.also, ["views"]);
  // A block without dependencies: just itself.
  assert.deepEqual(switchBlock(["ai"], "ai", true), { off: [], also: [] });
  assert.deepEqual(switchBlock([], "flashcards", false), { off: ["flashcards"], also: [] });
});

test("the level matrix: instance → workspace → person, each only restricts", () => {
  const blocks: FeatureModule[] = ["ai", "views", "flashcards"];
  // Every combination of off at the three levels, for three blocks.
  for (const instance of [false, true])
    for (const workspace of [false, true])
      for (const person of [false, true]) {
        const lists = { instanceOff: instance ? blocks : [], workspaceOff: workspace ? blocks : [], hidden: person ? blocks : [] };
        const r = resolveLevels(lists);
        for (const m of blocks) {
          const expected = instance ? "instance" : workspace ? "workspace" : person ? "person" : null;
          assert.equal(offReason(r, m), expected, `${m} ${JSON.stringify(lists)}`);
          // Off at any level: off in the end – a lower level never turns on.
          assert.equal(r.effective.includes(m), instance || workspace || person);
          // The person's card: locked by a level above, on only when no level switched it off.
          const card = cardState("person", r, m);
          assert.equal(card.on, !(instance || workspace || person));
          assert.equal(card.lockedBy, instance ? "instance" : workspace ? "workspace" : null);
          // The workspace's card: only the instance locks it.
          assert.equal(cardState("workspace", resolveLevels({ instanceOff: lists.instanceOff, workspaceOff: lists.workspaceOff }), m).lockedBy, instance ? "instance" : null);
          // The instance's card is never locked.
          assert.equal(cardState("instance", resolveLevels({ instanceOff: lists.instanceOff }), m).lockedBy, null);
        }
      }
  // A level lists only what is not already off above it.
  const r = resolveLevels({ instanceOff: ["ai"], workspaceOff: ["ai", "views"], hidden: ["ai", "views", "journal"] });
  assert.deepEqual(r, { instance: ["ai"], workspace: ["views", "calendar"], person: ["journal"], effective: FEATURE_MODULES.filter((m) => ["ai", "views", "calendar", "journal"].includes(m)) });
  // Dependencies at every level: views off in the workspace takes calendar.
  assert.equal(offReason(r, "calendar"), "workspace");
  // Fixed blocks are always on and never locked.
  for (const id of ALWAYS_ON) {
    assert.equal(offReason(r, id), null);
    assert.deepEqual(cardState("person", r, id), { id, on: true, fixed: true, lockedBy: null });
  }
});

test("media slot: /features/<language>/<id>[-dark].webp and .webm, the icon until the demos made them", () => {
  assert.equal(featureStill("flashcards"), "/features/en/flashcards.webp");
  assert.equal(featureVideo("flashcards", "de", "dark"), "/features/de/flashcards-dark.webm");
  for (const id of Object.keys(FEATURE_MEDIA)) assert.ok(isBlockId(id), id);
  for (const block of FEATURE_BLOCKS) {
    const media = featureMedia(block.id);
    if (!media) continue;
    if (media.still) assert.ok(readFileSync(`public${featureStill(block.id)}`).length > 0, block.id);
    if (media.video) assert.ok(readFileSync(`public${featureVideo(block.id)}`).length > 0, block.id);
  }
});

test("stored lists: read leniently; a block of a later version is in nobody's list", () => {
  assert.deepEqual(hiddenModulesOf(JSON.stringify(["pdf", "later-block", "calendar"])), ["pdf", "calendar"]);
  // A block nobody switched off is on at every level.
  const r = resolveLevels({ instanceOff: hiddenModulesOf(null), workspaceOff: hiddenModulesOf(undefined), hidden: [] });
  assert.deepEqual(r.effective, []);
});
