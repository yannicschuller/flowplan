import { test } from "node:test";
import assert from "node:assert/strict";
import { documentBlocks, notionColor, notionLanguage, type BlockContext } from "../modules/import-export/exporters/notion-blocks";

const notes: string[] = [];
const ctx: BlockContext = { file: () => null, page: () => null, note: (kind, detail) => notes.push(`${kind}: ${detail}`) };

test("colours named like Object.prototype members are not Notion colours", () => {
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    assert.equal(notionColor(name), undefined);
    assert.equal(notionColor(name, true), undefined);
  }
  assert.equal(notionColor("#2f9e44"), "green");
  assert.equal(notionColor("#ffec99", true), "yellow_background");
});

test("a callout kind named like an Object.prototype member gets the note emoji", () => {
  const [callout] = documentBlocks({ type: "doc", content: [{ type: "callout", attrs: { type: "constructor", color: "constructor" }, content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }] }] }, ctx);
  assert.deepEqual(callout.callout, { rich_text: [{ type: "text", text: { content: "Hi", link: null } }], icon: { type: "emoji", emoji: "ℹ️" }, color: "gray_background" });
});

test("code languages named like Object.prototype members are plain text", () => {
  assert.equal(notionLanguage("constructor"), "plain text");
  assert.equal(notionLanguage("ts"), "typescript");
});
