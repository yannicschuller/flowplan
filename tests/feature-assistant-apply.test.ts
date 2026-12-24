// Applying the feature assistant's proposal (#838,
// modules/feature-modules/feature-assistant/apply.ts and onboarding.ts), pure:
//   - the cards' start: the proposal's switched-off blocks, dependencies
//     applied;
//   - a person: only their own list changes; blocks the instance or the
//     workspace switched off keep the person's old value either way (never
//     switched on, never newly hidden by the assistant); a block off takes
//     what needs it; what is newly hidden (for the content warning) and
//     what comes back;
//   - the instance: "Für alle abschalten" → modulesOff with dependents,
//     "Nur für neue Konten ausblenden" → modulesDefault with the blocks
//     switched off for the instance kept as they were; what is newly off;
//   - the AI's blocks over the questionnaire: named blocks win, unnamed
//     keep the questionnaire's value, an AI "on" brings what it needs even
//     against an AI "off", an AI "off" takes its dependents;
//   - the summary "6 von 20": every level counted;
//   - the protective settings: proposed only when they change something
//     and only when stricter; nothing is sent without a tick;
//   - the introduction: the person's step only in a new account's first
//     introduction, the instance's for administrators (also from "Instanz
//     einrichten"), never for demo accounts; answers seeded from the goal
//     and the admin step, never over the person's own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FEATURE_MODULES, type FeatureModule } from "../modules/instance/feature-modules";
import { FEATURE_BLOCKS, withDependents } from "../modules/feature-modules/feature-blocks";
import {
  TOTAL_BLOCKS,
  assistantSteps,
  confirmedSettings,
  instanceChange,
  instanceNewlyOff,
  lockedForPerson,
  mergeAiBlocks,
  onCount,
  personChange,
  proposalOff,
  proposeFeatures,
  protectiveChecklist,
  seedAnswers,
} from "../modules/feature-modules/feature-assistant";

const all = [...FEATURE_MODULES];
const without = (...ids: FeatureModule[]) => all.filter((m) => !ids.includes(m));

test("the cards start from the proposal, with what needs a switched-off block", () => {
  const p = proposeFeatures({ purpose: ["study"], team: "alone", ai: "no" });
  const off = proposalOff(p);
  assert.deepEqual(off, p.off, "a questionnaire proposal is consistent already");
  assert.ok(off.includes("ai") && off.includes("comments"));
  assert.ok(!off.includes("flashcards"));
  // A list from elsewhere (a link, an older client): dependents added.
  assert.deepEqual(proposalOff({ off: ["views"] }), ["views", "calendar"]);
  assert.equal(TOTAL_BLOCKS, FEATURE_BLOCKS.length);
  assert.equal(TOTAL_BLOCKS, 27);
});

test("a person: only their own list, dependencies applied, what is newly hidden and what comes back", () => {
  const change = personChange({ chosenOff: ["views", "flashcards"], hidden: ["flashcards", "journal"] });
  assert.deepEqual(change.hidden, ["flashcards", "views", "calendar"], "views off takes calendar sync along; journal comes back");
  assert.deepEqual(change.newlyHidden, ["views", "calendar"]);
  assert.deepEqual(change.shown, ["journal"]);
  // Nothing chosen off: everything shown.
  assert.deepEqual(personChange({ chosenOff: [], hidden: all }).hidden, []);
});

test("a person: blocks off for the instance or the workspace keep the person's value – never switched, never warned about", () => {
  const levels = { instanceOff: ["whiteboards"], workspaceOff: ["views"] } satisfies Parameters<typeof lockedForPerson>[0];
  assert.deepEqual(lockedForPerson(levels), ["whiteboards", "views", "calendar"], "with what needs a locked block");
  // The proposal wants whiteboards and views on, flashcards off; the person
  // had hidden whiteboards before and not views.
  const change = personChange({ chosenOff: ["flashcards", "calendar"], hidden: ["whiteboards"], ...levels });
  assert.ok(change.hidden.includes("whiteboards"), "the old value of a block off for the instance stays (hidden)");
  assert.ok(!change.hidden.includes("views"), "the old value of a block off for the workspace stays (shown)");
  assert.ok(!change.hidden.includes("calendar"), "calendar is locked through views: the proposal does not change it");
  assert.ok(change.hidden.includes("flashcards"));
  assert.deepEqual(change.newlyHidden, ["flashcards"], "locked blocks never count as newly hidden");
  // The proposal wants a locked block off that the person shows: unchanged.
  assert.deepEqual(personChange({ chosenOff: all, hidden: [], ...levels }).hidden, without("whiteboards", "views", "calendar"));
});

test("the instance: switched off for everyone, or hidden for new accounts with the instance's switches kept", () => {
  const input = { chosenOff: ["views", "ai"], modulesOff: ["journal"], modulesDefault: ["flashcards"] } satisfies Omit<Parameters<typeof instanceChange>[0], "target">;
  assert.deepEqual(instanceChange({ ...input, target: "off" }), { modulesOff: ["ai", "views", "calendar"] }, "the whole list, with dependents; journal comes back on");
  assert.deepEqual(instanceNewlyOff({ ...input, target: "off" }), ["ai", "views", "calendar"]);
  assert.deepEqual(instanceChange({ ...input, target: "default" }), { modulesDefault: ["ai", "views", "calendar"] }, "flashcards shown again for new accounts");
  // A block off for the instance keeps its default value.
  const kept = instanceChange({ chosenOff: [], target: "default", modulesOff: ["journal"], modulesDefault: ["journal", "ai"] });
  assert.deepEqual(kept, { modulesDefault: ["journal"] });
  assert.deepEqual(instanceNewlyOff({ chosenOff: ["ai"], target: "default", modulesOff: [], modulesDefault: ["ai"] }), [], "hidden before: not new");
  // modulesOff is never part of a "default" change and the reverse.
  assert.ok(!("modulesOff" in instanceChange({ ...input, target: "default" })));
  assert.ok(!("modulesDefault" in instanceChange({ ...input, target: "off" })));
});

test("the AI's blocks over the questionnaire: named ones win, unnamed keep their value, dependencies hold", () => {
  const base = proposalOff(proposeFeatures({ purpose: ["personal"], team: "alone" }));
  assert.ok(base.includes("flashcards") && !base.includes("journal"));
  const merged = mergeAiBlocks(base, [
    { id: "flashcards", on: true, reason: "Lernen" },
    { id: "journal", on: false, reason: "kein Tagebuch" },
  ]);
  assert.ok(!merged.includes("flashcards"));
  assert.ok(merged.includes("journal"));
  for (const m of all) if (!["flashcards", "journal"].includes(m)) assert.equal(merged.includes(m), base.includes(m), m);
  // "Calendar sync on" brings "More views", even when the AI named it off.
  const pulled = mergeAiBlocks(all, [
    { id: "calendar", on: true, reason: "Termine" },
    { id: "views", on: false, reason: "-" },
  ]);
  assert.ok(!pulled.includes("calendar") && !pulled.includes("views"));
  // "More views off" takes calendar sync along.
  assert.deepEqual(mergeAiBlocks([], [{ id: "views", on: false, reason: "" }]), ["views", "calendar"]);
  // Nothing named: the base unchanged.
  assert.deepEqual(mergeAiBlocks(base, []), withDependents(base));
});

test("the summary counts every block and every level", () => {
  assert.equal(onCount({}), 27);
  assert.equal(onCount({ hidden: ["views"] }), 25, "views and calendar sync");
  assert.equal(onCount({ instanceOff: ["ai"], workspaceOff: ["journal"], hidden: ["ai", "flashcards"] }), 24);
  assert.equal(onCount({ hidden: all }), 3, "documents, databases and tasks stay");
});

test("protective settings: proposed when they change something and are stricter; sent only when ticked", () => {
  const open = proposeFeatures({ signup: "open", users: "many" }).settings;
  const none = { allowSignup: false, publicMinAgeDays: 0, publicDailyLimit: 0 };
  const items = protectiveChecklist(open, none);
  assert.deepEqual(
    items.map((i) => [i.key, i.value, i.current]),
    [
      ["allowSignup", true, false],
      ["publicMinAgeDays", 7, 0],
      ["publicDailyLimit", 10, 0],
    ],
    "the stricter limit of many users",
  );
  // Nothing ticked: nothing sent.
  assert.deepEqual(confirmedSettings(items, []), {});
  assert.deepEqual(confirmedSettings(items, ["publicDailyLimit"]), { publicDailyLimit: 10 });
  assert.deepEqual(confirmedSettings(items, ["allowSignup", "publicMinAgeDays", "publicDailyLimit", "unknown"]), { allowSignup: true, publicMinAgeDays: 7, publicDailyLimit: 10 });
  // Already so, or already stricter: not proposed.
  assert.deepEqual(protectiveChecklist(open, { allowSignup: true, publicMinAgeDays: 30, publicDailyLimit: 5 }), []);
  assert.deepEqual(
    protectiveChecklist(open, { allowSignup: true, publicMinAgeDays: 3, publicDailyLimit: 50 }).map((i) => i.key),
    ["publicMinAgeDays", "publicDailyLimit"],
  );
  // Invited only: closing sign-up is proposed when it is open.
  assert.deepEqual(protectiveChecklist(proposeFeatures({ signup: "invited" }).settings, { allowSignup: true }).map((i) => [i.key, i.value]), [["allowSignup", false]]);
  assert.deepEqual(protectiveChecklist(proposeFeatures({ signup: "invited" }).settings, { allowSignup: false }), []);
  // Unknown settings in a proposal are ignored.
  assert.deepEqual(protectiveChecklist([{ key: "publicDemo", value: true, question: "signup", answer: "open" }], {}), []);
});

test("the introduction: the person's step once, the instance's for administrators, never in a demo", () => {
  assert.deepEqual(assistantSteps({ firstRun: true, isAdmin: false, demo: false }), { person: true, instance: false }, "a new account");
  assert.deepEqual(assistantSteps({ firstRun: false, isAdmin: false, demo: false }), { person: false, instance: false }, "the introduction opened again");
  assert.deepEqual(assistantSteps({ firstRun: true, isAdmin: true, demo: false }), { person: true, instance: true }, "a new administrator");
  assert.deepEqual(assistantSteps({ firstRun: false, isAdmin: true, demo: false, initialStep: "setup" }), { person: false, instance: true }, "Instanz einrichten");
  assert.deepEqual(assistantSteps({ firstRun: false, isAdmin: true, demo: false }), { person: false, instance: false });
  assert.deepEqual(assistantSteps({ firstRun: true, isAdmin: true, demo: true }), { person: false, instance: false });
});

test("answers seeded from the goal and the admin step, never over the person's own", () => {
  assert.deepEqual(seedAnswers({}, { goal: "study" }), { purpose: ["study"] });
  assert.deepEqual(seedAnswers({}, { goal: "team" }), { purpose: ["work"], team: ["team"] });
  assert.deepEqual(seedAnswers({}, { goal: "other" }), {});
  assert.deepEqual(seedAnswers({}, { goal: null }), {});
  // The admin step's answers win over the goal; the person's own over both.
  assert.deepEqual(seedAnswers({}, { goal: "personal", answers: { team: ["small"], ai: ["no"] } }), { purpose: ["personal"], team: ["small"], ai: ["no"] });
  assert.deepEqual(seedAnswers({ purpose: ["club"] }, { goal: "study", answers: { purpose: ["work"] } }), { purpose: ["club"] });
  // Unknown answers are dropped.
  assert.deepEqual(seedAnswers({}, { answers: { purpose: ["bogus"], team: ["alone", "team"] } }), { team: ["alone"] });
});
