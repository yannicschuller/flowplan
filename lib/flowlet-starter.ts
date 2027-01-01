// What a new Flowlet starts with in the editor (#1318, lib/flowlet-drafts.ts):
// a small list bound to one database, on the SDK. Also the ground the AI
// builds on (lib/ai/flowlet-builder.ts).
export function starterFiles(name: string): Map<string, Buffer> {
  const manifest = {
    manifestVersion: 2,
    name,
    version: "1.0.0",
    entry: "index.html",
    blocks: [{ type: "main", label: name, icon: "🧩", dataSources: ["items"] }],
    dataSources: { items: { name: "Items", properties: { title: { name: "Title", type: "text", required: true } } } },
    grants: ["records.read", "records.subscribe"],
    size: { height: 220, maxHeight: 800 },
  };
  const files: Record<string, string> = {
    "flowplan-plugin.json": JSON.stringify(manifest, null, 2) + "\n",
    "index.html": `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="stylesheet" href="/ext/sdk/1/flowlet.css" />
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <main id="app"></main>
    <script src="/ext/sdk/1/flowlet.js"></script>
    <script src="app.js"></script>
  </body>
</html>
`,
    "app.js": `// The SDK (window.flowlet) talks to Flowplan; see the docs page "Flowlets".
const app = document.getElementById("app");

function render(records) {
  const list = document.createElement("ul");
  for (const record of records) {
    const item = document.createElement("li");
    item.textContent = record.values.title;
    list.append(item);
  }
  app.replaceChildren(list);
}

flowlet.ready.then((info) => {
  document.body.classList.toggle("in-card", ["home", "dashboard"].includes(info.context.surface));
  if (!info.bindings.items.bound) {
    app.textContent = "–";
    return;
  }
  flowlet.records.subscribe("items", { limit: 50 }, (result) => render(result.records));
});
`,
    "style.css": `/* The frame has no padding, a card of the home page or a dashboard does. */
body { padding: 12px; }
body.in-card { padding: 2px; }
ul { margin: 0; padding: 0; list-style: none; }
li { padding: 6px 8px; border-bottom: 1px solid var(--fp-border); }
`,
  };
  return new Map(Object.entries(files).map(([path, text]) => [path, Buffer.from(text, "utf8")]));
}
