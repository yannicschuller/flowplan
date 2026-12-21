// The published page's server tree is projected through shareNode
// (src/server/share.ts): every component in it must be a registered share
// widget, or the page answers with "Unregistered public widget". Google
// embeds' policy (#1095) shows on every published page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const hooks = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { shareNode } = await import("../src/server/share");
const { EmbedPolicy } = await import("../modules/editor-kit/ui/consent-embed");
const { shareWidgets } = await import("../src/server/share-view");
hooks.deregister();

test("the embed policy of a published page passes the share projection", () => {
  assert.deepEqual(shareNode(createElement(EmbedPolicy, { google: true })), { element: "@EmbedPolicy", props: { google: true } });
});

test("the published whiteboard passes the remaining items to its renderer", () => {
  const box = { id: "note", x: 0, y: 0, w: 100, h: 100 };
  const item = { ...box, type: "sticky", text: "Visible" };
  const view = shareWidgets.WhiteboardStatic.render({ items: [null, item, { ...box, type: "invalid" }], pages: [] }, 0, null);
  assert.match(renderToStaticMarkup(view), /Visible/);
});

test("the side bar of a publication passes the share projection (public-site, upstream's sidebar)", async () => {
  const { PublicSiteNav } = await import("../modules/publishing/ui/public-site-nav");
  const props = {
    title: "Handbuch",
    homeHref: "/share/t",
    nodes: [{ id: "a", title: "Kapitel A", icon: "file", href: "/share/t/a", parentId: null }],
    currentId: "a",
    open: ["a"],
    searchUrl: "/api/share/t/search",
  };
  const node = shareNode(createElement(PublicSiteNav, props));
  assert.deepEqual(node, { element: "@PublicSiteNav", props });
  assert.match(renderToStaticMarkup(shareWidgets.PublicSiteNav.render(props, 0, null)), /Kapitel A/);
});
