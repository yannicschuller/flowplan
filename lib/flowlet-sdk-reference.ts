// The Flowlet SDK in short, for the AI that writes Flowlets
// (lib/ai/flowlet-builder.ts). The full reference for people is the docs
// page "Flowlets"; a new call of the SDK (lib/flowlet-sdk.ts) belongs in both.
export const FLOWLET_SDK_REFERENCE = `Files of a Flowlet:
- flowplan-plugin.json: the manifest (JSON):
  {"manifestVersion":2,"name":"Task list","version":"1.0.0","description":"…","entry":"index.html",
   "blocks":[{"type":"tasks","label":"Task list","icon":"✅","dataSources":["tasks"]}],
   "dataSources":{"tasks":{"name":"Tasks","properties":{"title":{"name":"Title","type":"text","required":true},"done":{"name":"Done","type":"checkbox"}}}},
   "grants":["records.read","records.subscribe","records.update"],
   "size":{"height":220,"maxHeight":800}}
  Property types: text, number, checkbox, select, multiSelect, date, url, person. At most 5 data sources with 30 properties each; keys are letters, digits, _ and -. Block types are lower case with dashes.
  Grants: records.read, records.subscribe, records.update, records.create, page.read (title of the page), user.self (the reader's name), snapshot (a still picture for published pages and exports), workflow.trigger (events for workflows), live (short messages between people who have the same block open). Only what the code uses. Deleting records is not possible.
  A block's optional "surfaces" says where it can stand: "page" and "home" (both by default), "dashboard", "database" (a view of a database: its first data source is that database), "record" (together with "database": the view's block in each record of the database, below its properties; its first data source then holds that one record, and the state is the view's and only read there), "whiteboard". Name them all when it should also stand elsewhere; the block then has to work at any size. On "home" and "dashboard" the card around the block already shows its title and border: leave out an own heading and outer frame there ((await flowlet.context()).surface says where it runs).
- index.html loads, in this order: <link rel="stylesheet" href="/ext/sdk/1/flowlet.css">, its own .css files, <script src="/ext/sdk/1/flowlet.js"></script>, its own .js files. A strict policy blocks inline scripts, inline styles, style attributes, on… attributes, eval and everything from other servers: no CDN, no web fonts, no fetch.
- Colours only as CSS variables, they follow light and dark: --fp-bg, --fp-surface, --fp-hover, --fp-border, --fp-text, --fp-muted, --fp-accent, --fp-accent-soft, --fp-on-accent, --fp-danger, --fp-ok, --fp-warn, --fp-radius; for the values of a select --fp-color-<colour name> (gray, blue, green, red, yellow, orange, purple, pink, teal), named by the answer's colors. Classes: fp-button (and primary), fp-input, fp-card, fp-muted.
The SDK, window.flowlet:
- flowlet.ready: Promise of {blockType, readOnly, grants, settings, data, bindings: {<source>: {bound, properties: [keys]}}}. Show a short hint while a source is not bound.
- flowlet.records.query(source, query) → Promise<{records:[{id, values:{<property key>: value}}], total, cursor, colors:{<select key>:{<value>: colour name}}}>
  query: {filter:{join:"and"|"or", rules:[{property, op, value}]}, sort:[{property, direction:"asc"|"desc"}], limit (max 100), cursor}
  op: eq, neq, contains, not_contains, gt, gte, lt, lte, empty, notempty, checked, unchecked, any_of, none_of, before, after
- flowlet.records.subscribe(source, query, callback): like query, again on every change; returns a function to stop.
- flowlet.records.update(source, recordId, values), flowlet.records.create(source, values): Promise of {record}; not when readOnly.
- Values: text, select, url and date (YYYY-MM-DD) as strings, number, checkbox as boolean, multiSelect as a list of strings, person as a list of {id, name}; empty is null.
- flowlet.state.get(), .set(data, text), .patch([{op:"set"|"delete"|"merge", path:[…], value}]): the block's own small JSON state; flowlet.on("data", callback) when it changed elsewhere.
- flowlet.emit(event, values): reports an event to workflows; needs workflow.trigger and the event in the manifest: "events":{"completed":{"name":"Item completed","values":{"title":{"name":"Title","type":"text","required":true}}}}. At most 10 a minute; not when readOnly.
- flowlet.snapshot.provide(() => ({parts:[{type:"heading",text,level},{type:"text",text},{type:"list",items:[{text,checked}]}]})): the still picture, with the grant snapshot; only plain text.
- flowlet.live.send(data), flowlet.live.on(({from, data}) => …): at most 2 KB and 10 a second to the others who have the same block open, with the grant live; nothing is stored, so keep what matters in flowlet.state.
- flowlet.openRecord(source, recordId), flowlet.openPage(pageId), flowlet.openUrl(url), flowlet.toast(text, "info"|"error"), flowlet.context().
- The frame resizes by itself. localStorage, cookies, alert and forms that navigate do not work; call preventDefault on submit. Put record values into the page with textContent, never innerHTML.`;
