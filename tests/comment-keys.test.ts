// When a key sends a comment (modules/editor-kit/comment-keys.ts): Ctrl/⌘ + Enter
// everywhere, Enter alone in the compact composer above the text (#1332),
// Shift+Enter a new line there, nothing while an input method composes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { commentKeySends, type CommentKey } from "../modules/editor-kit/comment-keys";

const key = (more: Partial<CommentKey> = {}): CommentKey => ({
  key: "Enter",
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  isComposing: false,
  ...more,
});

test("the compact composer sends on Enter, Shift+Enter makes a new line", () => {
  assert.equal(commentKeySends(key(), true), true);
  assert.equal(commentKeySends(key({ shiftKey: true }), true), false);
  assert.equal(commentKeySends(key({ altKey: true }), true), false);
  assert.equal(commentKeySends(key({ ctrlKey: true }), true), true);
  assert.equal(commentKeySends(key({ metaKey: true }), true), true);
  assert.equal(commentKeySends(key({ key: "a" }), true), false);
});

test("elsewhere only Ctrl/⌘ + Enter sends", () => {
  assert.equal(commentKeySends(key(), false), false);
  assert.equal(commentKeySends(key({ shiftKey: true }), false), false);
  assert.equal(commentKeySends(key({ ctrlKey: true }), false), true);
  assert.equal(commentKeySends(key({ metaKey: true }), false), true);
});

test("never while an input method composes (IME)", () => {
  assert.equal(commentKeySends(key({ isComposing: true }), true), false);
  assert.equal(commentKeySends(key({ isComposing: true, ctrlKey: true }), false), false);
  // Safari and older Chrome report the composing Enter as keyCode 229.
  assert.equal(commentKeySends(key({ keyCode: 229 }), true), false);
  assert.equal(commentKeySends(key({ keyCode: 13 }), true), true);
});
