// The catalogues are keyed by the English text, so an English text that stands
// for two German ones has a single translation per language (#1804: "Time" for
// "Uhrzeit" and "Zeiten"). That is fine for synonyms and wrong for two
// meanings. Every pair the code has today was looked at by hand
// (tests/fixtures/i18n-synonyms.json); a new one needs a decision.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

type Texts = Record<string, string[]>;
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as Texts;
// Written by `npm run i18n` ("Generated files" in CI keeps it current).
const code = read("../locales/generated/german-texts.json");
const accepted = read("./fixtures/i18n-synonyms.json");

// The English texts with a German text nobody has decided on.
function undecided(found: Texts, known: Texts) {
  return Object.entries(found).flatMap(([en, germans]) => {
    const added = germans.filter((de) => !known[en]?.includes(de));
    return added.length ? [{ en, added, germans }] : [];
  });
}

test("an English text with a second German text is a synonym or gets a context", () => {
  const open = undecided(code, accepted);
  const lines = open.map(({ en, added, germans }) => {
    const others = germans.filter((de) => !added.includes(de));
    return `  ${JSON.stringify(en)}: new ${added.map((de) => `„${de}“`).join(", ")}${others.length ? `, so far ${others.map((de) => `„${de}“`).join(", ")}` : ""}`;
  });
  assert.equal(
    open.length,
    0,
    `${open.length} English text(s) now stand for another German text, but every language has only one translation for them:\n${lines.join("\n")}\n\n` +
      `Two meanings (verb and noun, a person's and a thing's name, …)? Give the odd one a context, t("Ansehen", "View||action"), run "npm run i18n" and translate the new key in every locales/*.json.\n` +
      `Only another German wording, and the translation fits both places in every language? Add it to tests/fixtures/i18n-synonyms.json:\n` +
      open.map(({ en, germans }) => `  ${JSON.stringify(en)}: ${JSON.stringify(germans)}`).join("\n"),
  );
});

test("the accepted synonyms hold nothing the code no longer has", () => {
  const gone = Object.entries(accepted).flatMap(([en, germans]) => {
    const left = germans.filter((de) => !code[en]?.includes(de));
    return left.length ? [`${JSON.stringify(en)}: ${left.map((de) => `„${de}“`).join(", ")}`] : [];
  });
  assert.deepEqual(gone, [], "Remove these from tests/fixtures/i18n-synonyms.json (run \"npm run i18n\" first).");
});

test("a new meaning is found, a known synonym is not", () => {
  const known = { Done: ["Erledigt", "Fertig"] };
  assert.deepEqual(undecided({ Done: ["Erledigt", "Fertig"] }, known), []);
  assert.deepEqual(undecided({ Done: ["Erledigt", "Fertig", "Gar"], View: ["Ansehen", "Ansicht"] }, known).map((o) => [o.en, o.added]), [
    ["Done", ["Gar"]],
    ["View", ["Ansehen", "Ansicht"]],
  ]);
});
