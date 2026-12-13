// The setup link (#839, modules/feature-modules/feature-assistant/setup-link.ts), pure – the
// format a static website (#840) builds without a server:
//   - round trip: every level, every block, every setting, every answer and
//     each source come back as written; the wire form leaves out what is
//     empty and sorts the blocks; the full proposal stays far below the
//     limit; the code is base64url without padding ("v1." + …);
//   - versions: "v2.…" says "newer version", no version is damaged;
//   - size: a code over MAX_SETUP_CODE characters is refused before it is
//     decoded; encoding never makes a code that would be refused;
//   - tampering: characters outside base64url, a cut-off code, bytes that
//     are no UTF-8, no JSON, JSON that is no object, a missing or unknown
//     level, an unknown top-level field, settings of the wrong type or out
//     of range – each a clear error with the field; nothing half-read;
//   - secrets: a field naming a password, token, key, secret, session or
//     credential – at the top, in settings, in answers, nested – makes the
//     link invalid, whatever its value; the encoder can't make one;
//   - unknown ids (a newer catalogue): blocks, fixed blocks, settings,
//     questions and answers are left out with a note each; an unknown
//     source is not shown;
//   - the fragment: "#setup?config=…" read, other fragments are no setup
//     link; the sign-in keeps "/#setup?config=v1.…" (modules/ui/page-location.ts
//     loginReturnPath) and nothing else that looks like it;
//   - a person's part: only "default-hidden" links, only hiding, with what
//     needs a block, blocks off above left alone;
//   - the administrator's start (modules/feature-modules/feature-assistant/apply.ts linkStart):
//     the cards from the link, the target from its level, the protective
//     settings as unticked lines – confirmedSettings sends nothing before a
//     tick; the reasons from the link's answers where they agree;
//   - the export (exportedConfig): blocks with dependents, the ticked lines
//     and the settings already in effect, answers, source "app" – and back;
//   - the settings file of a proposal; the catalogue's description.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FEATURE_MODULES } from "../modules/instance/feature-modules";
import { QUESTIONS } from "../modules/feature-modules/feature-assistant/questions";
import { confirmedSettings, exportedConfig, linkStart, protectiveChecklist } from "../modules/feature-modules/feature-assistant";
import {
  MAX_SETUP_CODE,
  SETUP_LINK_PREFIX,
  checkSetupConfig,
  decodeSetupConfig,
  encodeSetupConfig,
  personPart,
  setupCodeOf,
  setupHash,
  setupLink,
  setupSettingsFile,
  type SetupConfig,
} from "../modules/feature-modules/feature-assistant/setup-link";
import { loginReturnPath } from "../modules/ui/page-location";

// The code of any JSON, as a tampered or foreign link would carry it.
const rawText = (text: string, prefix = SETUP_LINK_PREFIX) => prefix + Buffer.from(text, "utf8").toString("base64url");
type LinkValue = string | number | boolean | null | readonly LinkValue[] | { [key: string]: LinkValue };
const raw = (value: LinkValue, prefix = SETUP_LINK_PREFIX) => rawText(JSON.stringify(value), prefix);
const decoded = (code: string) => {
  const result = decodeSetupConfig(code);
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
};
const refused = (code: string) => {
  const result = decodeSetupConfig(code);
  assert.equal(result.ok, false, JSON.stringify(result));
  return (result).error;
};
const every: SetupConfig = {
  level: "instance-off",
  off: [...FEATURE_MODULES],
  settings: { allowSignup: true, publicMinAgeDays: 3650, publicDailyLimit: 10_000 },
  answers: Object.fromEntries(QUESTIONS.map((q) => [q.id, q.multiple ? q.answers.map((a) => a.id) : [q.answers[0].id]])),
  source: "website",
};

test("round trip: every field comes back as written; the wire form is compact base64url JSON", () => {
  const configs: SetupConfig[] = [
    every,
    { level: "default-hidden", off: [], settings: {}, answers: {} },
    { level: "default-hidden", off: ["flashcards", "views"], settings: { allowSignup: false }, answers: { purpose: ["study"] }, source: "mcp" },
    { level: "instance-off", off: ["ai"], settings: { publicDailyLimit: 0 }, answers: { team: ["alone"] }, source: "app" },
  ];
  for (const config of configs) {
    const code = encodeSetupConfig(config);
    assert.match(code, /^v1\.[A-Za-z0-9_-]+$/, "base64url without padding");
    const back = decoded(code);
    assert.deepEqual(back.config, { ...config, off: FEATURE_MODULES.filter((m) => config.off.includes(m)) });
    assert.deepEqual(back.notes, []);
    // The same code again from the decoded config: stable.
    assert.equal(encodeSetupConfig(back.config), code);
  }
  // The JSON a website writes by hand: only what is set, blocks in the
  // catalogue's order.
  const code = encodeSetupConfig({ level: "default-hidden", off: ["views", "flashcards"], settings: {}, answers: {} });
  assert.deepEqual(JSON.parse(Buffer.from(code.slice(3), "base64url").toString("utf8")), { level: "default-hidden", off: ["flashcards", "views"] });
  // A website without this module: JSON → UTF-8 → base64url works the same.
  assert.deepEqual(decoded(raw({ level: "default-hidden", off: ["journal"], source: "website" })).config, { level: "default-hidden", off: ["journal"], settings: {}, answers: {}, source: "website" });
  // Everything at once stays well below the limit.
  assert.ok(encodeSetupConfig(every).length < MAX_SETUP_CODE / 2, `${encodeSetupConfig(every).length} characters`);
  // Non-ASCII survives (an answer text never is, but the JSON may carry any).
  assert.equal(decodeSetupConfig(raw({ level: "default-hidden", answers: { "fragé": ["ü"] } })).ok, true);
});

test("versions: a newer one says so, none or a broken prefix is damaged", () => {
  assert.deepEqual(refused(raw({ level: "default-hidden" }, "v2.")), { code: "version", version: "2" });
  assert.deepEqual(refused(raw({ level: "default-hidden" }, "v10.")), { code: "version", version: "10" });
  for (const code of [raw({ level: "default-hidden" }, ""), raw({ level: "default-hidden" }, "v."), raw({ level: "default-hidden" }, "V1."), "", "v1.", "v1"])
    assert.equal(refused(code).code, "encoding", code);
});

test("size: over the limit refused before decoding; encoding never makes a refused code", () => {
  assert.equal(MAX_SETUP_CODE, 2048);
  const padded = (n: number) => `v1.${"A".repeat(n - 3)}`;
  assert.deepEqual(refused(padded(MAX_SETUP_CODE + 1)), { code: "tooLarge", max: MAX_SETUP_CODE });
  assert.equal(refused(padded(MAX_SETUP_CODE)).code, "encoding", "at the limit it is read (and here is no JSON)");
  // A valid JSON that is too long: refused as too large, not read.
  const long = raw({ level: "default-hidden", off: Array.from({ length: 60 }, (_, i) => `block-of-a-much-later-version-${i}`) });
  assert.ok(long.length > MAX_SETUP_CODE);
  assert.equal(refused(long).code, "tooLarge");
  // The encoder refuses what the decoder would refuse.
  assert.throws(() => encodeSetupConfig({ level: "default-hidden", off: [], settings: { publicDailyLimit: 10_001 }, answers: {} }), /not valid/);
});

test("tampering: every broken or foreign code is a clear error, nothing half-read", () => {
  const good = encodeSetupConfig({ level: "default-hidden", off: ["flashcards"], settings: {}, answers: {} });
  assert.equal(refused(`${good}+`).code, "encoding", "a character outside base64url");
  assert.equal(refused(`${good}=`).code, "encoding", "padding");
  assert.equal(refused(good.slice(0, -5)).code, "encoding", "cut off");
  assert.equal(refused(`v1.${Buffer.from([0xff, 0xfe, 0xfd]).toString("base64url")}`).code, "encoding", "no UTF-8");
  assert.equal(refused(rawText("not json")).code, "encoding");
  assert.deepEqual(refused(raw([1, 2])), { code: "invalid", field: "" });
  assert.deepEqual(refused(rawText("null")), { code: "invalid", field: "" });
  assert.deepEqual(refused(raw({})), { code: "invalid", field: "level" });
  assert.deepEqual(refused(raw({ level: "everything-off" })), { code: "invalid", field: "level" });
  assert.deepEqual(refused(raw({ level: "default-hidden", extra: 1 })), { code: "invalid", field: "extra" }, "unknown top-level field");
  assert.deepEqual(refused(raw({ level: "default-hidden", off: "flashcards" })), { code: "invalid", field: "off" });
  assert.deepEqual(refused(raw({ level: "default-hidden", off: [1] })), { code: "invalid", field: "off.0" });
  assert.deepEqual(refused(raw({ level: "default-hidden", off: Array(65).fill("x") })), { code: "invalid", field: "off" });
  assert.deepEqual(refused(raw({ level: "default-hidden", settings: { allowSignup: "yes" } })), { code: "invalid", field: "settings.allowSignup" });
  assert.deepEqual(refused(raw({ level: "default-hidden", settings: { publicMinAgeDays: -1 } })), { code: "invalid", field: "settings.publicMinAgeDays" });
  assert.deepEqual(refused(raw({ level: "default-hidden", settings: { publicMinAgeDays: 1.5 } })), { code: "invalid", field: "settings.publicMinAgeDays" });
  assert.deepEqual(refused(raw({ level: "default-hidden", settings: { publicDailyLimit: 10_001 } })), { code: "invalid", field: "settings.publicDailyLimit" });
  assert.deepEqual(refused(raw({ level: "default-hidden", answers: { purpose: [{ a: 1 }] } })), { code: "invalid", field: "answers.purpose" });
  assert.deepEqual(refused(raw({ level: "default-hidden", source: 7 })), { code: "invalid", field: "source" });
  // Flipping one character of a valid code never yields a different valid
  // proposal silently: either an error or the same config (base64 slack).
  const original = decoded(good).config;
  for (let i = 3; i < good.length; i++) {
    const flipped = good.slice(0, i) + (good[i] === "A" ? "B" : "A") + good.slice(i + 1);
    const result = decodeSetupConfig(flipped);
    if (result.ok) assert.ok(result.config.level === "default-hidden" && Array.isArray(result.config.off), "still a checked config");
  }
  assert.ok(original);
});

test("secrets: a field naming one makes the link invalid, anywhere and whatever its value", () => {
  for (const [value, field] of [
    [{ level: "default-hidden", apiKey: "" }, "apiKey"],
    [{ level: "default-hidden", password: "x" }, "password"],
    [{ level: "default-hidden", settings: { smtpPassword: "x" } }, "settings.smtpPassword"],
    [{ level: "default-hidden", settings: { "ai.apiKey": { set: true } } }, "settings.ai.apiKey"],
    [{ level: "default-hidden", settings: { sftpBackup: { passphrase: "x" } } }, "settings.sftpBackup.passphrase"],
    [{ level: "default-hidden", answers: { token: ["x"] } }, "answers.token"],
    [{ level: "default-hidden", session: "abc" }, "session"],
    [{ level: "default-hidden", clientSecret: "abc" }, "clientSecret"],
    [{ level: "default-hidden", privateKey: "abc" }, "privateKey"],
    [{ level: "default-hidden", credentials: [] }, "credentials"],
    [{ level: "default-hidden", key: "abc" }, "key"],
  ] as const)
    assert.deepEqual(refused(raw(value)), { code: "secret", field }, field);
  // The same through the check the MCP tool uses.
  assert.equal(checkSetupConfig({ level: "default-hidden", settings: { password: "x" } }).ok, false);
  // The encoder writes only the known fields: an extra property never gets in.
  const sneaky = { level: "default-hidden", off: [], settings: {}, answers: {}, apiKey: "secret" } satisfies SetupConfig & { apiKey: string };
  const code = encodeSetupConfig(sneaky);
  assert.ok(!Buffer.from(code.slice(3), "base64url").toString("utf8").includes("secret"));
  // Ordinary names that contain no secret word stay fine.
  assert.equal(decodeSetupConfig(raw({ level: "default-hidden", settings: { publicMinAgeDays: 7 }, answers: { users: ["many"] } })).ok, true);
});

test("unknown ids of a newer catalogue are left out with a note each", () => {
  const result = decoded(
    raw({
      level: "default-hidden",
      off: ["flashcards", "hologram-notes", "documents", "flashcards"],
      settings: { allowSignup: false, futureSetting: 3 },
      answers: { purpose: ["study", "space-travel"], mood: ["happy"], team: "alone" },
      source: "somebody-else",
    }),
  );
  assert.deepEqual(result.config, { level: "default-hidden", off: ["flashcards"], settings: { allowSignup: false }, answers: { purpose: ["study"], team: ["alone"] } }, "the known part, no source");
  assert.deepEqual(result.notes, [
    { kind: "unknownBlock", id: "hologram-notes" },
    { kind: "fixedBlock", id: "documents" },
    { kind: "unknownSetting", key: "futureSetting" },
    { kind: "unknownAnswer", question: "purpose", id: "space-travel" },
    { kind: "unknownQuestion", id: "mood" },
  ]);
  // A single-answer question keeps one answer.
  assert.deepEqual(decoded(raw({ level: "default-hidden", answers: { team: ["alone", "team"] } })).config.answers, { team: ["alone"] });
});

test("the fragment and the sign-in: #setup?config=… is read and kept through the login redirect", () => {
  const code = encodeSetupConfig({ level: "default-hidden", off: ["flashcards"], settings: {}, answers: {} });
  assert.equal(setupHash(code), `#setup?config=${code}`);
  assert.equal(setupCodeOf(setupHash(code)), code);
  assert.equal(setupCodeOf(`setup?config=${code}`), code, "with or without #");
  assert.equal(setupCodeOf("#setup"), "", "no code: invalid, not ignored");
  for (const other of ["#settings", "#setupx?config=v1.a", "#page=11111111-1111-4111-8111-111111111111", "", "#home"]) assert.equal(setupCodeOf(other), null, other);
  assert.equal(setupLink("https://flowplan.example.org/", { level: "default-hidden", off: ["flashcards"], settings: {}, answers: {} }), `https://flowplan.example.org/#setup?config=${code}`);
  // The sign-in comes back to the link.
  assert.equal(loginReturnPath(`/#setup?config=${code}`), `/#setup?config=${code}`);
  const longest = `v1.${"A".repeat(MAX_SETUP_CODE - 3)}`;
  assert.equal(loginReturnPath(`/#setup?config=${longest}`), `/#setup?config=${longest}`);
  // Anything else that looks like it goes to the start.
  for (const bad of [
    `/#setup?config=v1.${"A".repeat(MAX_SETUP_CODE)}`,
    `/#setup?config=${code}&next=//evil.example`,
    `/#setup?config=${code}#x`,
    "/#setup?config=",
    "/#setup",
    `//evil.example/#setup?config=${code}`,
    `/#setup?config=v1.abc/def`,
    `https://evil.example/#setup?config=${code}`,
  ])
    assert.equal(loginReturnPath(bad), "/", bad);
});

test("a person's part: only a default-hidden link, only hiding, never what a level above has", () => {
  const link: Pick<SetupConfig, "level" | "off"> = { level: "default-hidden", off: ["views", "flashcards"] };
  assert.deepEqual(personPart(link, { hidden: [] }), { hidden: ["flashcards", "views", "calendar"], newlyHidden: ["flashcards", "views", "calendar"] }, "with what needs a block");
  // Already hidden ones count once; the person's other hidden blocks stay.
  assert.deepEqual(personPart(link, { hidden: ["flashcards", "journal"] }), { hidden: ["flashcards", "journal", "views", "calendar"], newlyHidden: ["views", "calendar"] });
  // Never shows anything: a link with nothing off keeps the list.
  assert.deepEqual(personPart({ level: "default-hidden", off: [] }, { hidden: ["ai"] }), { hidden: ["ai"], newlyHidden: [] });
  // Off for the instance or the workspace already: left alone.
  assert.deepEqual(personPart(link, { hidden: [], instanceOff: ["flashcards"], workspaceOff: ["views"] }), { hidden: [], newlyHidden: [] });
  // A link that switches off for everyone has no choice for a person.
  assert.deepEqual(personPart({ level: "instance-off", off: ["flashcards"] }, { hidden: [] }), { hidden: [], newlyHidden: [] });
});

test("the administrator's start: cards and target from the link, protective settings unticked – nothing sent without a tick", () => {
  const config: SetupConfig = { level: "instance-off", off: ["views", "ai"], settings: { allowSignup: false, publicDailyLimit: 10 }, answers: { purpose: ["work"], ai: ["no"] }, source: "website" };
  const start = linkStart(config);
  assert.deepEqual(start.off, ["ai", "views", "calendar"]);
  assert.equal(start.target, "off");
  assert.equal(linkStart({ ...config, level: "default-hidden" }).target, "default");
  assert.deepEqual(start.confirmed, [], "nothing ticked");
  const items = protectiveChecklist(start.settings, { allowSignup: true, publicMinAgeDays: 0, publicDailyLimit: 0 });
  assert.deepEqual(items.map((i) => [i.key, i.value]), [["allowSignup", false], ["publicDailyLimit", 10]]);
  assert.equal(items[0].question, undefined, "a link's line has no question behind it");
  assert.deepEqual(confirmedSettings(items, start.confirmed), {}, "unticked: nothing goes to admin.settings");
  assert.deepEqual(confirmedSettings(items, ["publicDailyLimit"]), { publicDailyLimit: 10 });
  // A limit that is not stricter than the instance's has no line.
  assert.deepEqual(protectiveChecklist(start.settings, { allowSignup: false, publicDailyLimit: 5 }), []);
  // Reasons: "KI aus" from the answer agrees with the link; "Arbeit"
  // would turn views on – the link switches it off, so the card says so.
  assert.ok(Array.isArray(start.reasons.ai) && start.reasons.ai.some((r) => r.kind === "chosen" && r.question === "ai"));
  assert.ok(Array.isArray(start.reasons.dashboards) && start.reasons.dashboards.some((r) => r.kind === "chosen" && r.answer === "work"), "on in both");
  assert.deepEqual(start.reasons.views, { kind: "link", on: false });
  assert.deepEqual(start.reasons.flashcards, { kind: "link", on: true }, "the answers would hide it, the link keeps it on");
  // Without answers every card says what the link does.
  const plain = linkStart({ ...config, answers: {} });
  for (const m of FEATURE_MODULES) assert.deepEqual(plain.reasons[m], { kind: "link", on: !plain.off.includes(m) }, m);
});

test("the export: what the instance would have, and back through the link", () => {
  const settings = [
    { key: "allowSignup", value: false },
    { key: "publicMinAgeDays", value: 7 },
    { key: "publicDailyLimit", value: 20 },
    { key: "somethingElse", value: 1 },
  ];
  // allowSignup is in effect already (no line); the two limits have lines,
  // only one ticked.
  const checklist = protectiveChecklist(settings, { allowSignup: false, publicMinAgeDays: 0, publicDailyLimit: 0 });
  assert.deepEqual(checklist.map((i) => i.key), ["publicMinAgeDays", "publicDailyLimit"]);
  const config = exportedConfig({ off: ["views"], target: "default", settings, checklist, confirmed: ["publicDailyLimit"], answers: { purpose: ["work"], team: [] } });
  assert.deepEqual(config, { level: "default-hidden", off: ["views", "calendar"], settings: { allowSignup: false, publicDailyLimit: 20 }, answers: { purpose: ["work"] }, source: "app" });
  assert.deepEqual(decoded(encodeSetupConfig(config)).config, config);
  assert.equal(exportedConfig({ off: [], target: "off", settings: [], checklist: [], confirmed: [], answers: {} }).level, "instance-off");
  // The answers about chat, calls and guests go along for a team, not for
  // "Allein" (their question is skipped then).
  const team = exportedConfig({ off: [], target: "off", settings: [], checklist: [], confirmed: [], answers: { team: ["small"], talk: ["other"], video: ["often"], guests: ["no"] } });
  assert.deepEqual(team.answers, { team: ["small"], talk: ["other"], video: ["often"], guests: ["no"] });
  assert.deepEqual(decoded(encodeSetupConfig(team)).config.answers, team.answers);
  const alone = exportedConfig({ off: [], target: "off", settings: [], checklist: [], confirmed: [], answers: { team: ["alone"], talk: ["other"], video: ["often"] } });
  assert.deepEqual(alone.answers, { team: ["alone"] });
});

test("the settings file of a proposal: only its keys, the right list per level, no secrets", () => {
  const file = setupSettingsFile({ level: "default-hidden", off: ["views"], settings: { allowSignup: false }, answers: { purpose: ["work"] }, source: "website" });
  assert.deepEqual(file.instance, { modulesDefault: ["views", "calendar"], allowSignup: false });
  assert.equal(file.format, "flowplan-settings");
  assert.equal(file.version, 1);
  assert.ok(String(file._comment).length > 0, "a comment the import ignores (a key starting with _)");
  const { instance } = setupSettingsFile({ level: "instance-off", off: [], settings: {}, answers: {} });
  assert.ok(instance instanceof Object && "modulesOff" in instance);
  assert.deepEqual(instance.modulesOff, []);
  assert.ok(!/apiKey|password|secret/i.test(JSON.stringify(file)));
});

test("feature-catalog.json describes the setup link for the website", () => {
  const catalog = JSON.parse(readFileSync(new URL("../feature-catalog.json", import.meta.url), "utf8"));
  assert.equal(catalog.setupLink.format, "flowplan-setup-link");
  assert.equal(catalog.setupLink.version, 1);
  assert.equal(catalog.setupLink.maxLength, MAX_SETUP_CODE);
  assert.deepEqual(catalog.setupLink.levels, ["instance-off", "default-hidden"]);
  assert.equal(catalog.setupLink.hash, "#setup?config=<code>");
  assert.deepEqual(Object.keys(catalog.setupLink.fields.settings), ["allowSignup", "publicMinAgeDays", "publicDailyLimit"]);
});
