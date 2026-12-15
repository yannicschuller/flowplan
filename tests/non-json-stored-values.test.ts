// A value that JSON.parse reads but that is not JSON (1e400 reads as Infinity)
// spoils only its own field: one link rule in a backup or archive is dropped
// and counted (modules/editor-kit/auto-link-rules.ts, linkRulesImport), and
// one field of a stored public appearance falls back while the others stay
// (modules/publishing/public-appearance.ts, publicAppearanceOf).
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkRulesImport } from "../modules/editor-kit/auto-link-rules";
import { publicAppearanceOf } from "../modules/publishing/public-appearance";

const rules = JSON.parse('[{"pattern":1e400},{"pattern":"ABC-(\\\\d+)","url":"https://x.test/$1"}]');

test("one link rule that is not JSON leaves the others for the import", () => {
  assert.deepEqual(linkRulesImport.parse(rules), [null, { pattern: "ABC-(\\d+)", url: "https://x.test/$1" }]);
  assert.equal(linkRulesImport.parse(undefined), undefined);
  assert.equal(linkRulesImport.parse(JSON.parse('{"a":1e400}')), false);
});

test("one appearance field that is not JSON keeps the other stored fields", () => {
  const a = publicAppearanceOf('{"pageIcon":"inline","font":1e400}');
  assert.equal(a.pageIcon, "inline");
  assert.equal(a.font, null);
});
