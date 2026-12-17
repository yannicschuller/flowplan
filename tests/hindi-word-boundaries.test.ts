// Hindi words carry combining marks (vowel signs, virama, anusvara: \p{M}),
// which a [\p{L}\p{N}] word class splits at (#1251): word diffs, inline
// Markdown, hashtags, mentions and auto links take them as part of the word.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-hindi-words-"));
const { diffHunks } = await import("../modules/ai/page-edits");
const { escapeInline, parseInline, serializeInline } = await import("../modules/shared/inline-markdown");
const { toTokens } = await import("../modules/chat/chat-client");
const { tokens } = await import("../modules/database-model/capture-parse");
const { noteTags } = await import("../modules/import-export/importers/obsidian");
const { hasTag } = await import("../modules/capture/clipper");

test("the AI's word diff keeps a Hindi word whole", () => {
  // "काम" → "कमाई": one changed word, not pieces cut at the vowel signs.
  const before = "आज का काम पूरा",
    after = "आज की कमाई पूरा";
  const hunks = diffHunks(before, after);
  const changed = hunks.map((h) => [before.slice(h.oldFrom, h.oldTo), after.slice(h.newFrom, h.newTo)]);
  assert.deepEqual(changed, [["का काम", "की कमाई"]]);
  // A changed vowel sign alone changes the whole word.
  const [only] = diffHunks("बहुत काम है", "बहुत कम है");
  assert.equal("बहुत कम है".slice(only.newFrom, only.newTo), "कम");
});

test("inline Markdown: a vowel sign is inside a word", () => {
  // An underscore between a vowel sign and a letter stays as typed.
  assert.equal(escapeInline("की_सूची"), "की_सूची");
  assert.deepEqual(parseInline("की_सूची_"), [{ text: "की_सूची_" }]);
  // Italic right after a vowel sign is written *…*, which other Markdown
  // readers take inside a word too.
  assert.equal(serializeInline([{ text: "का" }, { text: "बहुत", italic: true }]), "का*बहुत*");
  assert.deepEqual(parseInline("का*बहुत*"), [{ text: "का" }, { text: "बहुत", italic: true }]);
});

test("chat references stand as words of their own after a vowel sign too", () => {
  const refs = [{ label: "@राम", token: "<@u1>" }];
  assert.equal(toTokens("नमस्ते @राम, देखो", refs), "नमस्ते <@u1>, देखो");
  assert.equal(toTokens("@रामू आए", refs), "@रामू आए", "another name that starts the same");
});

test("hashtags and people in quick capture keep their vowel signs", () => {
  const found = tokens("बैठक #काम @सीता", { today: "2026-12-13" });
  const of = (kind: string) => found.find((t) => t.kind === kind)?.value;
  assert.equal(of("tag"), "काम");
  assert.equal(of("person"), "सीता");
});

test("Obsidian tags and the clipper's tag check take the whole Hindi word", () => {
  assert.deepEqual(noteTags({}, "नोट #परियोजना और #काम"), ["परियोजना", "काम"]);
  assert.equal(hasTag("<p>सूची #काम</p>", "काम"), true);
  // "#कामकाज" (and "#कामा") is another tag, not "#काम".
  assert.equal(hasTag("<p>सूची #कामकाज</p>", "काम"), false);
  assert.equal(hasTag("<p>सूची #कमा</p>", "कम"), false);
});
