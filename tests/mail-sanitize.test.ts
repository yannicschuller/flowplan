// The mail client's HTML sanitizer (modules/mail/sanitize.ts, DOMPurify) in a
// happy-dom window: scripts, handlers, forms, frames and javascript: links
// go; remote images and CSS are blocked unless allowed (tracking pixels);
// links open outside without a referrer; cid: images map to blob URLs.
// jsdom, not happy-dom: DOMPurify reads node names and attributes through
// the prototype getters, which happy-dom does not fill in for elements, so
// under happy-dom DOMPurify silently keeps everything.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { z } from "zod";
import { BLOCKED_IMAGE, sanitizeMailHtml } from "../modules/mail/sanitize";

type DomWindow = Window & typeof globalThis & { close(): void };
const jsdomModule: unknown = createRequire(import.meta.url)("jsdom");
const { JSDOM } = z.object({ JSDOM: z.custom<new (html: string, options?: { url?: string }) => { window: DomWindow }>((value) => value instanceof Function) }).parse(jsdomModule);
const win = new JSDOM("", { url: "https://flowplan.test/" }).window;
after(() => win.close());

const clean = (html: string, options: Parameters<typeof sanitizeMailHtml>[1] = {}) => sanitizeMailHtml(html, { window: win, ...options });

test("scripts, event handlers, forms, frames and javascript: URLs are removed", () => {
  const { html } = clean(
    '<p onclick="alert(1)">Hi<script>alert(2)</script></p><a href="javascript:alert(3)">x</a>' +
      '<form action="https://evil.example/"><input name="pw"><button>Go</button></form>' +
      '<iframe src="https://evil.example"></iframe><object data="x.swf"></object><embed src="x">' +
      '<base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=https://evil.example">' +
      '<svg><script>alert(4)</script></svg><img src=x onerror="alert(5)">',
  );
  assert.ok(!/script|onclick|onerror|javascript:|<form|<input|<button|<iframe|<object|<embed|<base|<meta|<svg/i.test(html), html);
  assert.match(html, /<p>Hi<\/p>/);
});

test("remote images are blocked and counted; allowed on request", () => {
  const source = '<img src="https://tracker.example/p.gif" width="1"><img src="//cdn.example/a.png"><img srcset="https://a.example/1x.png 1x, https://a.example/2x.png 2x">';
  const blocked = clean(source);
  assert.equal(blocked.blockedRemote, 3);
  assert.ok(!/tracker\.example|cdn\.example|a\.example/.test(blocked.html), blocked.html);
  assert.ok(blocked.html.includes(BLOCKED_IMAGE));
  assert.match(blocked.html, /data-remote-blocked/);

  const allowed = clean(source, { allowRemote: true });
  assert.equal(allowed.blockedRemote, 0);
  assert.match(allowed.html, /src="https:\/\/tracker\.example\/p\.gif"/);
  assert.match(allowed.html, /srcset=/);
  assert.match(allowed.html, /src="https:\/\/cdn\.example\/a\.png"/, "protocol-relative becomes https");
});

test("CSS: remote url() and @import blocked, javascript in CSS gone, data images kept", () => {
  const { html, blockedRemote } = clean(
    '<style>@import url("https://evil.example/x.css"); body { background: url(https://tracker.example/bg.png) } .a { background-image: url("data:image/png;base64,iVBORw0KGgo=") }</style>' +
      '<div style="background:url(\'https://tracker.example/d.png\'); color: red">x</div>' +
      '<div style="width: expression(alert(1)); background: url(javascript:alert(1))">y</div>' +
      '<table background="https://tracker.example/t.png"><tr><td>z</td></tr></table>' +
      '<p style="background: u\\72l(https://tracker.example/e.png)">escaped</p><style>\\40import "https://evil.example/y.css";</style>',
  );
  assert.ok(!/tracker\.example|evil\.example|@import|expression|javascript/i.test(html), html);
  assert.match(html, /color: red/);
  assert.match(html, /data:image\/png;base64,iVBORw0KGgo=/);
  assert.equal(blockedRemote, 6);
});

test("links open outside with no referrer; odd schemes lose their href", () => {
  const { html } = clean('<a href="https://example.org/a">a</a><a href="mailto:x@y.z">m</a><a href="#top">t</a><a href="file:///etc/passwd">f</a><a href="/relative">r</a><a href="data:text/html,hi">d</a>');
  const doc = new win.DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const links = [...doc.querySelectorAll("a")];
  assert.equal(links[0].getAttribute("target"), "_blank");
  assert.equal(links[0].getAttribute("rel"), "noopener noreferrer");
  assert.equal(links[1].getAttribute("href"), "mailto:x@y.z");
  assert.equal(links[2].getAttribute("target"), null);
  assert.equal(links[3].getAttribute("href"), null);
  assert.equal(links[4].getAttribute("href"), null);
  assert.equal(links[5].getAttribute("href"), null);
});

test("cid: images become the blob URLs given; unknown cids and non-blob targets are dropped", () => {
  const { html } = clean('<img src="cid:logo@fp"><img src="cid:missing@fp"><div style="background:url(cid:bg@fp)">x</div><img src="cid:evil@fp">', {
    cidMap: { "logo@fp": "blob:https://flowplan.test/123", "bg@fp": "blob:https://flowplan.test/456", "evil@fp": "https://evil.example/x.png" },
  });
  assert.match(html, /<img src="blob:https:\/\/flowplan\.test\/123">/);
  assert.match(html, /url\('blob:https:\/\/flowplan\.test\/456'\)/);
  assert.ok(!/cid:|evil\.example/.test(html), html);
});

test("a whole HTML document becomes a body fragment", () => {
  const { html } = clean("<!doctype html><html><head><title>T</title><link rel=stylesheet href=https://x.example/a.css></head><body><p>Body</p></body></html>");
  assert.ok(!/<html|<head|<link|x\.example/i.test(html), html);
  assert.match(html, /<p>Body<\/p>/);
});
