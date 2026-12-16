import { test } from "node:test";
import assert from "node:assert/strict";
import { plainText } from "../modules/import-export/export-typst";

const ZWJ = "‍";
const VS16 = "️";

test("plainText drops emoji with their joiners, flags, skin tones and the emoji variation selector", () => {
  assert.equal(plainText(`a\u{1F468}${ZWJ}\u{1F469}${ZWJ}\u{1F467}b`), "ab");
  assert.equal(plainText("a\u{1F1E9}\u{1F1EA}\u{1F1EF}\u{1F1F5}b"), "ab");
  assert.equal(plainText("a\u{1F44D}\u{1F3FD}b"), "ab");
  assert.equal(plainText(`a❤${VS16}b`), "a❤b");
  assert.equal(plainText(`a${ZWJ}b${VS16}c`), "abc");
  assert.equal(plainText("a\u{1F000}\u{1FAFF}b"), "ab");
});

test("plainText keeps older symbols and the code points next to the emoji planes", () => {
  assert.equal(plainText("© ™ ★ ☑ ↩"), "© ™ ★ ☑ ↩");
  assert.equal(plainText("a\u{1EFFF}\u{1FB00}‌︎b"), "a\u{1EFFF}\u{1FB00}‌︎b");
});

test("plainText drops exactly U+1F000 to U+1FAFF, U+200D and U+FE0F", () => {
  const dropped = (code: number) => (code >= 0x1f000 && code <= 0x1faff) || code === 0x200d || code === 0xfe0f;
  for (let code = 0; code <= 0x10ffff; code += 1) {
    if (code >= 0xd800 && code <= 0xdfff) continue;
    const point = String.fromCodePoint(code);
    assert.equal(plainText(`a${point}b`), dropped(code) ? "ab" : `a${point}b`, `U+${code.toString(16)}`);
  }
});
