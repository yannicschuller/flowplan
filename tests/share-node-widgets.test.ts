// The published page's server tree is projected through shareNode
// (src/server/share.ts): every component in it must be a registered share
// widget, or the page answers with "Unregistered public widget". Google
// embeds' policy (#1095) shows on every published page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createElement } from "react";

const hooks = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { shareNode } = await import("../src/server/share");
const { EmbedPolicy } = await import("../modules/editor-kit/ui/consent-embed");
hooks.deregister();

test("the embed policy of a published page passes the share projection", () => {
  assert.deepEqual(shareNode(createElement(EmbedPolicy, { google: true })), { element: "@EmbedPolicy", props: { google: true } });
});
