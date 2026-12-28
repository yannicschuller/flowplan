// The feature assistant's rules (#836, modules/feature-modules/feature-assistant/), pure:
//   - the questions: ten for everyone (three of them – chat, calls,
//     guests – skipped for "Allein"), two for admins, stable ids, both
//     languages; answers read leniently (unknown ones dropped, one answer
//     for a single-choice question, answers to skipped questions dropped);
//   - the proposal per class of answer: what each answer turns on or
//     suggests off, "on" winning over a soft "off", a plain "no" to AI
//     (and chat with another tool, never calls, no guests) forcing it off, dependencies applied (with "needed by" as reason),
//     every switchable block exactly once in on or off, a reason for every
//     block, no answer = everything on;
//   - the admin answers' instance settings (open sign-up limits publishing);
//   - the reasons as sentences ("Because you chose “Learning”: Flashcards on");
//   - feature-catalog.json is what `pnpm run feature-catalog` writes now
//     (format, version, every text in every language).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { translate } from "../modules/i18n/i18n";
import { FEATURE_MODULES, type FeatureModule } from "../modules/instance/feature-modules";
import { ALWAYS_ON, FEATURE_BLOCKS, isBlockId } from "../modules/feature-modules/feature-blocks";
import { QUESTIONS, RULES, SETTING_RULES, answerOf, askedQuestions, normaliseAnswers, proposeFeatures, reasonText, type Proposal } from "../modules/feature-modules/feature-assistant";
import { CATALOG_LOCALES, featureCatalog, featureCatalogJson } from "../modules/feature-modules/feature-assistant/catalog";

const en = translate("en"); // cuts a context ("Learning||topic")
const de = (german: string) => german;
const isOn = (p: Proposal, m: FeatureModule) => p.on.includes(m);
const reasons = (p: Proposal, m: FeatureModule) => p.reasons[m].map((r) => reasonText(en, m, r));

function wellFormed(p: Proposal) {
  // Every switchable block exactly once; fixed blocks always on.
  assert.deepEqual([...p.on.filter((id) => !ALWAYS_ON.some((fixed) => fixed === id)), ...p.off].sort(), [...FEATURE_MODULES].sort());
  for (const id of ALWAYS_ON) assert.ok(p.on.includes(id), id);
  for (const block of FEATURE_BLOCKS) assert.ok(p.reasons[block.id].length > 0, `reason for ${block.id}`);
  // Dependencies applied: whatever is on has what it needs.
  for (const id of p.on) for (const need of FEATURE_BLOCKS.find((b) => b.id === id)!.requires) assert.ok(p.on.includes(need), `${id} needs ${need}`);
}

test("the questions: ten for everyone, two for admins, stable ids, both languages", () => {
  assert.deepEqual(
    QUESTIONS.map((q) => q.id),
    ["purpose", "team", "talk", "video", "guests", "writing", "planning", "mail", "automation", "ai", "signup", "users"],
  );
  assert.equal(QUESTIONS.filter((q) => q.audience === "everyone").length, 10);
  assert.equal(QUESTIONS.filter((q) => q.audience === "admin").length, 2);
  for (const q of QUESTIONS) {
    assert.ok(q.label.de && q.label.en, q.id);
    assert.equal(new Set(q.answers.map((a) => a.id)).size, q.answers.length, q.id);
    for (const a of q.answers) assert.ok(a.label.de && a.label.en, `${q.id}.${a.id}`);
  }
  // Every rule names a real answer and real blocks.
  for (const r of [...RULES, ...SETTING_RULES]) assert.ok(answerOf(r.question, r.answer), `${r.question}.${r.answer}`);
  for (const r of RULES) for (const m of [...(r.on ?? []), ...(r.off ?? [])]) assert.ok(FEATURE_MODULES.includes(m), m);
  // Only the questions about how a team keeps in touch can be skipped, and
  // only by answers that exist.
  for (const q of QUESTIONS.filter((q) => q.skipIf)) {
    assert.ok(["talk", "video", "guests"].includes(q.id), q.id);
    for (const a of q.skipIf!.answers) assert.ok(answerOf(q.skipIf!.question, a), `${q.id} skipIf ${a}`);
  }
  // Every answer of the questions for everyone does something (else why ask).
  for (const q of QUESTIONS.filter((q) => q.audience === "everyone"))
    for (const a of q.answers) if (!(q.id === "writing" && a.id === "typing") && !(q.id === "planning" && a.id === "little")) assert.ok(RULES.some((r) => r.question === q.id && r.answer === a.id), `${q.id}.${a.id}`);
});

test("answers read leniently", () => {
  assert.deepEqual(normaliseAnswers(null), {});
  assert.deepEqual(normaliseAnswers({ purpose: ["study", "nonsense", "study"], team: ["alone", "team"], ai: "maybe", later: "x" }), { purpose: ["study"], team: ["alone"] });
  assert.deepEqual(normaliseAnswers({ writing: "pen" }), { writing: ["pen"] });
  // The questions about chat, calls and guests don't count for "Allein".
  assert.deepEqual(normaliseAnswers({ team: "alone", talk: "flowplan", video: "often", guests: "yes" }), { team: ["alone"] });
  assert.deepEqual(normaliseAnswers({ team: "small", talk: "flowplan", video: "often", guests: "yes" }), { team: ["small"], talk: ["flowplan"], video: ["often"], guests: ["yes"] });
  assert.deepEqual(normaliseAnswers({ talk: "other" }), { talk: ["other"] });
});

test("the questions asked: chat, calls and guests skipped for Allein", () => {
  const ids = (answers: Record<string, string[]>) => askedQuestions(QUESTIONS, answers).map((q) => q.id);
  assert.deepEqual(ids({}), QUESTIONS.map((q) => q.id));
  assert.deepEqual(ids({ team: ["team"] }), QUESTIONS.map((q) => q.id));
  assert.deepEqual(ids({ team: ["alone"] }), ["purpose", "team", "writing", "planning", "mail", "automation", "ai", "signup", "users"]);
});

test("how a team keeps in touch: chat, calls, scheduling, guest links", () => {
  // Flowplan's chat, often on calls, guests: all four on, with reasons.
  const all = proposeFeatures({ team: "small", talk: "flowplan", video: "often", guests: "yes" });
  wellFormed(all);
  for (const m of ["chat", "calls", "scheduling", "guestlinks"] as const) assert.ok(isOn(all, m), m);
  assert.deepEqual(reasons(all, "chat"), ["Because you chose “In K-Note's chat”: Chat on"]);
  // Sometimes: calls, but scheduling only from "Mit wenigen Leuten".
  const sometimes = proposeFeatures({ purpose: "personal", video: "sometimes" });
  assert.ok(isOn(sometimes, "calls") && !isOn(sometimes, "scheduling") && !isOn(sometimes, "guestlinks"));
  // A team that uses Slack, never calls and invites nobody: forced off,
  // whatever "Mit einem Team" turns on – and guest links go with calls.
  const slack = proposeFeatures({ team: "team", talk: "other", video: "never" });
  wellFormed(slack);
  assert.ok(!isOn(slack, "chat") && !isOn(slack, "calls") && !isOn(slack, "guestlinks"));
  assert.ok(isOn(slack, "scheduling") && isOn(slack, "comments"));
  assert.deepEqual(reasons(slack, "chat"), ["Because you chose “As a team”: Chat on", "Because you chose “With another tool such as Slack or Teams”: Chat off"]);
  const noGuests = proposeFeatures({ team: "team", guests: "no" });
  assert.ok(!isOn(noGuests, "guestlinks") && isOn(noGuests, "calls") && isOn(noGuests, "scheduling"));
  assert.ok(!isOn(proposeFeatures({ team: "team", talk: "none" }), "chat"));
  // Guests bring calls and scheduling along.
  const guests = proposeFeatures({ purpose: "personal", guests: "yes" });
  assert.ok(isOn(guests, "calls") && isOn(guests, "scheduling"));
  // Alone: the three don't count – the same proposal as without them.
  assert.deepEqual(proposeFeatures({ team: "alone", talk: "flowplan", video: "often", guests: "yes" }), proposeFeatures({ team: "alone" }));
});

test("no answer: everything stays on", () => {
  const p = proposeFeatures({});
  wellFormed(p);
  assert.deepEqual(p.off, []);
  assert.deepEqual(reasons(p, "ai"), ["No answer about it – AI stays on"]);
  // Only admin answers: the same for the blocks, with the settings.
  const admin = proposeFeatures({ signup: "open" });
  assert.deepEqual(admin.off, []);
  assert.ok(admin.settings.some((s) => s.key === "publicMinAgeDays" && s.value === 7));
});

test("per answer: learning, team, writing, planning, automation, AI", () => {
  // Learning: flashcards, notebooks and PDF annotation, the rest off for now.
  const study = proposeFeatures({ purpose: "study" });
  wellFormed(study);
  for (const m of ["flashcards", "notebooks", "pdf"] as const) assert.ok(isOn(study, m), m);
  assert.ok(!isOn(study, "workflows") && !isOn(study, "comments"));
  assert.deepEqual(reasons(study, "flashcards"), ["Because you chose “Learning”: Flashcards on"]);
  assert.match(reasons(study, "workflows")[0], /off for now/);
  // Alone: comments and meetings suggested off – a team turns them on.
  const alone = proposeFeatures({ team: "alone" });
  assert.ok(!isOn(alone, "comments"));
  assert.match(reasons(alone, "comments")[0], /Because you chose “On my own”: .* off/);
  const team = proposeFeatures({ team: "team" });
  for (const m of ["comments", "meetings", "views", "calendar"] as const) assert.ok(isOn(team, m), m);
  // "On" wins over a soft "off": work turns meetings on even when alone.
  const workAlone = proposeFeatures({ purpose: "work", team: "alone" });
  assert.ok(isOn(workAlone, "meetings"));
  assert.ok(!isOn(workAlone, "comments"));
  // Writing with a pen, diagrams.
  const pen = proposeFeatures({ writing: ["pen", "diagrams"] });
  for (const m of ["notebooks", "pdf", "whiteboards", "drawio"] as const) assert.ok(isOn(pen, m), m);
  // Planning hours: time tracking; dates: calendar sync – with the views it needs.
  const dates = proposeFeatures({ planning: ["dates", "hours"] });
  wellFormed(dates);
  assert.ok(isOn(dates, "calendar") && isOn(dates, "timetracking") && isOn(dates, "views"));
  assert.deepEqual(reasons(dates, "views"), ["More views on, because Calendar sync needs it"]);
  // Automation.
  assert.ok(isOn(proposeFeatures({ automation: "lots" }), "marketplace"));
  assert.ok(!isOn(proposeFeatures({ automation: "none", purpose: "work" }), "workflows"));
  // AI: yes turns it on; a plain no is off whatever else was chosen.
  assert.ok(isOn(proposeFeatures({ ai: "yes" }), "ai"));
  const noAi = proposeFeatures({ ai: "no", purpose: ["work", "study", "personal", "club"] });
  wellFormed(noAi);
  assert.ok(!isOn(noAi, "ai"));
  assert.deepEqual(reasons(noAi, "ai"), ["Because you chose “No”: AI off"]);
});

test("everything chosen: every block on but the ones nobody asked for", () => {
  const p = proposeFeatures({
    purpose: ["personal", "work", "study", "club"],
    team: "team",
    talk: "flowplan",
    video: "often",
    guests: "yes",
    writing: ["typing", "pen", "diagrams", "pdfs"],
    planning: ["tasks", "projects", "dates", "hours"],
    mail: "yes",
    automation: "lots",
    ai: "yes",
  });
  wellFormed(p);
  // Booking pages (#1655) are never proposed: owners switch them on.
  assert.deepEqual(p.off, ["appointments"]);
});

test("mail: yes turns the mail client's block on, no keeps it off", () => {
  assert.ok(isOn(proposeFeatures({ purpose: "work", mail: "yes" }), "mail"));
  const no = proposeFeatures({ purpose: "work", mail: "no" });
  assert.ok(!isOn(no, "mail"));
  assert.deepEqual(reasons(no, "mail"), ["Because you chose “No”: Email off"]);
});

test("admin answers: instance settings with the stricter limit last", () => {
  const p = proposeFeatures({ purpose: "work", signup: "open", users: "many" });
  const settings = Object.fromEntries(p.settings.map((s) => [s.key, s.value]));
  assert.deepEqual(settings, { allowSignup: true, publicMinAgeDays: 7, publicDailyLimit: 10 });
  assert.deepEqual(proposeFeatures({ signup: "invited" }).settings.map((s) => [s.key, s.value]), [["allowSignup", false]]);
});

test("reasons in German as well", () => {
  const p = proposeFeatures({ purpose: "study", planning: "dates" });
  assert.deepEqual(
    p.reasons.flashcards.map((r) => reasonText(de, "flashcards", r)),
    ["Weil du „Lernen“ gewählt hast: Lernkarten an"],
  );
  assert.deepEqual(p.reasons.tasks.map((r) => reasonText(de, "tasks", r)), ["Aufgaben & Erinnerungen: immer an"]);
  assert.ok(p.reasons.views.map((r) => reasonText(de, "views", r)).includes("Weitere Ansichten an, weil Kalender-Abgleich es braucht"));
});

test("feature-catalog.json is current (run `pnpm run feature-catalog` after a change)", () => {
  const stored = readFileSync("feature-catalog.json", "utf8");
  assert.equal(stored, featureCatalogJson(), "feature-catalog.json is out of date – run `pnpm run feature-catalog` and commit the result.");
  const catalog = featureCatalog();
  assert.equal(catalog.format, "flowplan-feature-catalog");
  assert.equal(catalog.version, 1);
  assert.deepEqual(catalog.blocks.map((b) => b.id), FEATURE_BLOCKS.map((b) => b.id));
  assert.equal(catalog.questions.length, QUESTIONS.length);
  // Every text in every language, translated (not the English fallback) where
  // the app has a translation.
  const texts = [
    ...catalog.groups.flatMap((g) => [g.title, g.description]),
    ...catalog.blocks.flatMap((b) => [b.label, b.description]),
    ...catalog.questions.flatMap((q) => [q.label, ...q.answers.map((a) => a.label)]),
    ...Object.values(catalog.reasons),
  ];
  for (const text of texts)
    for (const code of CATALOG_LOCALES) {
      assert.ok(text[code], `${text.en} in ${code}`);
      // (Chinese and Russian never share a sentence with English.)
      if ((code === "zh" || code === "zh-Hant" || code === "ru") && /\s/.test(text.en)) assert.notEqual(text[code], text.en, `${text.en} translated to ${code}`);
    }
  for (const b of catalog.blocks) {
    assert.ok(isBlockId(b.id));
    // #837: the English light pictures, and per picture language all four.
    assert.equal(b.media.still, `/features/en/${b.id}.webp`);
    assert.equal(b.media.video, `/features/en/${b.id}.webm`);
    assert.equal(b.media.fallback, "en");
    assert.deepEqual(Object.keys(b.media.files), ["de", "en"]);
    assert.equal(b.media.files.de.videoDark, `/features/de/${b.id}-dark.webm`);
  }
});
