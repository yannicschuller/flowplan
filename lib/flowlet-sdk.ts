// The Flowlet SDK (#1318): a small script and stylesheet Flowplan serves at
// /ext/sdk/1/flowlet.js and /ext/sdk/1/flowlet.css (lib/flowlets.ts), which
// a bundle includes with <script src="/ext/sdk/1/flowlet.js"> and
// <link rel="stylesheet" href="/ext/sdk/1/flowlet.css">. It speaks protocol
// "flowplan-plugin/2" with the page around the frame
// (components/flowlet-block.ts): the handshake with the nonce, resizing,
// theme, contrast, locale and design tokens, the block's state, records of
// the bound data sources, events for workflows, opening pages and
// addresses, and toasts.
// Reference: docs/content/docs/en/flowlets.md. Plain ES5-style script, no
// build step; changes stay backwards compatible within /sdk/1/.

// The design tokens the page hands over (CSS variables of the app's :root,
// read where the frame sits, so dark mode, contrast and a workspace's own
// accent arrive too), as --fp-<name> inside the frame.
export const FLOWLET_TOKENS: Record<string, string> = {
  bg: "--bg",
  surface: "--surface",
  hover: "--hover",
  border: "--border",
  text: "--text",
  muted: "--muted",
  accent: "--blue",
  "accent-soft": "--blue-light",
  "accent-strong": "--accent-strong",
  "on-accent": "--on-accent",
  "focus-ring": "--focus-ring",
  danger: "--danger",
  ok: "--ok",
  warn: "--warn",
};

export const FLOWLET_SDK_CSS = `/* Flowplan Flowlet SDK 1 – base styles on the app's design tokens. */
:root {
  color-scheme: light;
  --fp-bg: #fcfbf8;
  --fp-surface: #f6f4ef;
  --fp-hover: #ebe8e0;
  --fp-border: #e4e0d6;
  --fp-text: #1d1c22;
  --fp-muted: #696572;
  --fp-accent: #3b3fd8;
  --fp-accent-soft: #ecebfc;
  --fp-accent-strong: #2c2fb5;
  --fp-on-accent: #ffffff;
  --fp-focus-ring: #3b3fd81a;
  --fp-danger: #b42318;
  --fp-ok: #3f6d52;
  --fp-warn: #bf6a17;
  --fp-radius: 6px;
  --fp-font: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  /* The colours of a select's options (the answer's "colors"). */
  --fp-color-gray: #7c8291;
  --fp-color-blue: #3f78d6;
  --fp-color-green: #37935f;
  --fp-color-red: #d4484a;
  --fp-color-yellow: #c79a14;
  --fp-color-orange: #dc7422;
  --fp-color-purple: #8558d6;
  --fp-color-pink: #cf4f8c;
  --fp-color-teal: #22968a;
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --fp-color-gray: #aaafbe;
  --fp-color-blue: #7aabff;
  --fp-color-green: #6fd09a;
  --fp-color-red: #f5837d;
  --fp-color-yellow: #e5bd4a;
  --fp-color-orange: #f5a066;
  --fp-color-purple: #bd98fb;
  --fp-color-pink: #f08fbe;
  --fp-color-teal: #5ccabd;
}
html, body { margin: 0; padding: 0; background: transparent; color: var(--fp-text); font: 14px/1.5 var(--fp-font); }
body { padding: 2px; }
*, *::before, *::after { box-sizing: border-box; }
button, input, select, textarea { font: inherit; color: inherit; }
.fp-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 32px; padding: 4px 12px; border: 1px solid var(--fp-border); border-radius: var(--fp-radius); background: var(--fp-surface); cursor: pointer; }
@media (hover: hover) { .fp-button:hover { background: var(--fp-hover); } }
.fp-button.primary { background: var(--fp-accent); border-color: var(--fp-accent); color: var(--fp-on-accent); }
@media (hover: hover) { .fp-button.primary:hover { background: var(--fp-accent-strong); } }
.fp-button:disabled { opacity: .5; cursor: default; }
.fp-input { min-height: 32px; padding: 4px 8px; border: 1px solid var(--fp-border); border-radius: var(--fp-radius); background: var(--fp-bg); }
.fp-input:focus, .fp-button:focus-visible { outline: 2px solid var(--fp-accent); outline-offset: 1px; }
.fp-muted { color: var(--fp-muted); }
.fp-card { border: 1px solid var(--fp-border); border-radius: var(--fp-radius); background: var(--fp-bg); padding: 12px; }
input[type="checkbox"] { accent-color: var(--fp-accent); width: 16px; height: 16px; }
:root[data-contrast="more"] .fp-button, :root[data-contrast="more"] .fp-input, :root[data-contrast="more"] .fp-card { border-color: var(--fp-text); }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
`;

export const FLOWLET_SDK_JS = `/* Flowplan Flowlet SDK 1 (protocol flowplan-plugin/2). */
(function () {
  "use strict";
  var PROTOCOL = "flowplan-plugin/2";
  var parentWindow = window.parent;
  var nonce = null, seq = 0, info = null;
  var pending = {}, listeners = { data: [], context: [], live: [] }, subscriptions = {};
  var snapshotOf = null;
  var resolveReady;
  var ready = new Promise(function (resolve) { resolveReady = resolve; });
  function send(message) {
    message.protocol = PROTOCOL;
    message.nonce = nonce;
    parentWindow.postMessage(message, "*");
  }
  function request(type, extra) {
    return ready.then(function () {
      return new Promise(function (resolve, reject) {
        var id = "r" + ++seq;
        pending[id] = { resolve: resolve, reject: reject };
        var message = extra || {};
        message.type = type;
        message.id = id;
        send(message);
      });
    });
  }
  function emit(name, value) {
    (listeners[name] || []).slice().forEach(function (fn) { try { fn(value); } catch (e) { setTimeout(function () { throw e; }); } });
  }
  function applyContext(context) {
    if (!context) return;
    var root = document.documentElement;
    root.setAttribute("data-theme", context.theme === "dark" ? "dark" : "light");
    root.setAttribute("data-contrast", context.contrast === "more" ? "more" : "normal");
    if (context.locale) root.setAttribute("lang", context.locale);
    var tokens = context.tokens || {};
    Object.keys(tokens).forEach(function (name) {
      if (/^[a-z-]{1,30}$/.test(name) && typeof tokens[name] === "string") root.style.setProperty("--fp-" + name, tokens[name]);
    });
  }
  var lastHeight = 0, scheduled = false;
  function measure() {
    scheduled = false;
    var height = Math.ceil(Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0));
    if (height !== lastHeight) {
      lastHeight = height;
      send({ type: "resize", height: height });
    }
  }
  function scheduleMeasure() {
    if (scheduled || !nonce) return;
    scheduled = true;
    requestAnimationFrame(measure);
  }
  window.addEventListener("message", function (event) {
    if (event.source !== parentWindow) return;
    var message = event.data;
    if (!message || message.protocol !== PROTOCOL) return;
    if (message.type === "init") {
      if (nonce) return;
      nonce = message.nonce;
      info = message;
      applyContext(message.context);
      send({ type: "ready" });
      if (typeof ResizeObserver === "function") new ResizeObserver(scheduleMeasure).observe(document.documentElement);
      scheduleMeasure();
      resolveReady(message);
      return;
    }
    if (message.nonce !== nonce) return;
    if (message.type === "response") {
      var waiting = pending[message.id];
      if (!waiting) return;
      delete pending[message.id];
      if (message.ok) waiting.resolve(message.result);
      else waiting.reject(new Error(message.error || "error"));
    } else if (message.type === "data") {
      if (info) info.data = message.data;
      emit("data", message.data);
    } else if (message.type === "context") {
      applyContext(message.context);
      if (info) info.context = message.context;
      emit("context", message.context);
    } else if (message.type === "live.message") {
      emit("live", { from: message.from, data: message.data });
    } else if (message.type === "snapshot.request") {
      // The page asks for a still picture: what the Flowlet's function returns, else none.
      Promise.resolve()
        .then(function () { return snapshotOf ? snapshotOf() : null; })
        .catch(function () { return null; })
        .then(function (snapshot) { return request("snapshot.set", { snapshot: snapshot === undefined ? null : snapshot }); })
        .catch(function (e) { setTimeout(function () { throw e; }); });
    } else if (message.type === "records") {
      var subscription = subscriptions[message.subscription];
      if (subscription) subscription(message.result);
    }
  });
  window.flowlet = {
    ready: ready,
    get info() { return info; },
    on: function (name, fn) {
      if (!listeners[name]) throw new Error("Unknown event: " + name);
      listeners[name].push(fn);
      return function () { listeners[name] = listeners[name].filter(function (f) { return f !== fn; }); };
    },
    resize: function (height) { send({ type: "resize", height: height }); },
    state: {
      get: function () { return request("state.get"); },
      set: function (data, text) { return request("state.set", { data: data, text: text }); },
      patch: function (ops, text) { return request("state.patch", { ops: ops, text: text }); }
    },
    context: function () { return request("context.get"); },
    records: {
      query: function (source, query) { return request("records.query", { source: source, query: query || {} }); },
      subscribe: function (source, query, callback) {
        var key;
        var started = request("records.subscribe", { source: source, query: query || {} }).then(function (result) {
          key = result.subscription;
          subscriptions[key] = callback;
          callback(result.result);
          return key;
        });
        return function () {
          started.then(function (k) { delete subscriptions[k]; request("records.unsubscribe", { subscription: k }).catch(function () {}); });
        };
      },
      update: function (source, recordId, values) { return request("records.update", { source: source, recordId: recordId, values: values }); },
      create: function (source, values) { return request("records.create", { source: source, values: values }); }
    },
    live: {
      send: function (data) { return request("live.send", { data: data === undefined ? null : data }); },
      on: function (fn) { return window.flowlet.on("live", fn); }
    },
    snapshot: {
      provide: function (fn) { snapshotOf = typeof fn === "function" ? fn : null; },
      set: function (snapshot) { return request("snapshot.set", { snapshot: snapshot }); }
    },
    emit: function (event, values) { return request("event.emit", { event: String(event), values: values || {} }); },
    openPage: function (pageId) { return request("page.open", { pageId: pageId }); },
    openRecord: function (source, recordId) { return request("page.open", { source: source, recordId: recordId }); },
    openUrl: function (url) { return request("url.open", { url: String(url) }); },
    toast: function (text, tone) { return request("toast", { text: String(text), tone: tone === "error" ? "error" : "info" }); }
  };
})();
`;
