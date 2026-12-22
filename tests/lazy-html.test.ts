import test from "node:test";
import assert from "node:assert/strict";
import { lazyImages } from "../modules/documents/lazy-html";

test("pictures of stored HTML load lazily", () => {
  assert.equal(lazyImages('<p>a</p><img src="/x" width="320"><p>b</p>'), '<p>a</p><img loading="lazy" decoding="async" src="/x" width="320"><p>b</p>');
  assert.equal(lazyImages("<p>a < b</p>"), "<p>a < b</p>");
});
test("an <img inside an attribute's text stays text", () => {
  const inside = '<a title="<img onerror=alert(1) src=x>" href="/y">z</a>';
  assert.equal(lazyImages(inside), inside);
  assert.equal(lazyImages(`<img alt="<img onerror=alert(1) src=x" src="/x">`), `<img loading="lazy" decoding="async" alt="<img onerror=alert(1) src=x" src="/x">`);
});
