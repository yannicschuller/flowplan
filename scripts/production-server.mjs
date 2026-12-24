// Starts the production build (the standalone server, laid out like the
// Docker image) with an empty data directory, and creates an account with
// example content through the API. Used by the quality budgets
// (scripts/quality-check.mjs) and the visual regression tests
// (tests/visual). Needs `npm run build` first.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.cwd();

export const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

// `distDir`: the build's folder – ".next" (`npm run build`) or ".next-e2e"
// (`npm run build:e2e`; scripts/feature-media takes either).
export function hasBuild(distDir = ".next") {
  return existsSync(join(root, distDir, "standalone/server.js"));
}

// The server with its own temporary data directory; stop() ends it and
// removes both the copy of the server and the data.
export async function startProductionServer({ env = {}, distDir = ".next" } = {}) {
  if (!hasBuild(distDir)) throw new Error("No standalone build – run `npm run build` first.");
  const work = mkdtempSync(join(tmpdir(), "flowplan-prod-"));
  const app = join(work, "app");
  const data = join(work, "data");
  mkdirSync(data);
  // server.js serves .next/static and public next to itself (the Docker
  // image copies them there); links are enough here.
  // The traced node_modules (most of the 300 MB) are only read: linked.
  const standalone = join(root, distDir, "standalone");
  mkdirSync(app);
  for (const entry of readdirSync(standalone))
    if (entry === "node_modules") symlinkSync(join(standalone, entry), join(app, entry), "dir");
    else cpSync(join(standalone, entry), join(app, entry), { recursive: true });
  for (const dir of [`${distDir}/static`, "public"]) {
    rmSync(join(app, dir), { recursive: true, force: true });
    symlinkSync(join(root, dir), join(app, dir), "dir");
  }
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  // FLOWPLAN_PROCESSES > 1 (in `env` or the environment): several
  // processes behind the port, as the image starts them (scripts/processes.mjs).
  const processes = String(env.FLOWPLAN_PROCESSES ?? process.env.FLOWPLAN_PROCESSES ?? "").trim();
  const several = processes !== "" && processes !== "1";
  const child = spawn(process.execPath, several ? [join(root, "scripts/processes.mjs"), "server.js"] : ["server.js"], {
    cwd: app,
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      FLOWPLAN_DATA_DIR: data,
      APP_URL: origin,
      NEXT_TELEMETRY_DISABLED: "1",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const stop = async () => {
    if (child.exitCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGTERM");
      await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    rmSync(work, { recursive: true, force: true });
  };
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      if ((await fetch(`${origin}/api/health`)).ok) return { origin, data, stop, log: () => log };
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  await stop();
  throw new Error(`The server did not start:\n${log}`);
}

// A fixed account and example content, so screens look the same on every
// run: a document, a project database (table and board) with fixed dates.
export const ACCOUNT = { name: "Mara Lindqvist", email: "mara@example.test", password: "ein-langes-passwort" };

// The example content in German (the visual tests and quality budgets) and
// in English (the UI gallery, #438): the same structure, so the screens show
// as much in either language.
const CONTENT = {
  de: {
    document: {
      title: "Projektbriefing",
      markdown: `## Ziele für das Quartal

Wir bringen die neue Version im Herbst heraus und halten die Ladezeit unter einer Sekunde.

- Onboarding in drei Schritten
- Offline-Modus für Tabellen
- Neue Vorlagen für Teams

> Entscheidungen halten wir schriftlich fest – kurz, mit Datum und Begründung.

### Nächste Schritte

1. Entwürfe bis Freitag abstimmen
2. Testplan schreiben
3. Release vorbereiten
`,
    },
    database: {
      title: "Projekte",
      fields: { title: "Name", status: "Status", priority: "Priorität", date: "Fällig", tags: "Tags" },
      status: ["Offen", "In Arbeit", "Erledigt"],
      priority: ["Hoch", "Mittel", "Niedrig"],
      tags: ["Design", "Produkt"],
      views: { table: "Tabelle", board: "Board" },
      rows: [
        ["Onboarding vereinfachen", "In Arbeit", "Hoch", "2026-10-12", ["Design"]],
        ["Designsystem dokumentieren", "Offen", "Mittel", "2026-10-14", ["Design"]],
        ["Mobile Navigation", "In Arbeit", "Mittel", "2026-10-16", ["Produkt"]],
        ["Feedback aus Nutzertests", "Erledigt", "Niedrig", "2026-10-09", ["Produkt"]],
        ["Release vorbereiten", "Offen", "Hoch", "2026-10-20", ["Produkt", "Design"]],
      ],
    },
    workflow: { title: "Projektseiten verlinken", trigger: "Neue Projektseite", action: "Auf Briefing eintragen" },
  },
  en: {
    document: {
      title: "Project brief",
      markdown: `## Goals for the quarter

We ship the new version in the autumn and keep the load time under one second.

- Onboarding in three steps
- Offline mode for tables
- New templates for teams

> We write our decisions down – briefly, with the date and the reason.

### Next steps

1. Agree on the drafts by Friday
2. Write the test plan
3. Prepare the release
`,
    },
    database: {
      title: "Projects",
      fields: { title: "Name", status: "Status", priority: "Priority", date: "Due", tags: "Tags" },
      status: ["Open", "In progress", "Done"],
      priority: ["High", "Medium", "Low"],
      tags: ["Design", "Product"],
      views: { table: "Table", board: "Board" },
      rows: [
        ["Simplify onboarding", "In progress", "High", "2026-10-12", ["Design"]],
        ["Document the design system", "Open", "Medium", "2026-10-14", ["Design"]],
        ["Mobile navigation", "In progress", "Medium", "2026-10-16", ["Product"]],
        ["Feedback from user tests", "Done", "Low", "2026-10-09", ["Product"]],
        ["Prepare the release", "Open", "High", "2026-10-20", ["Product", "Design"]],
      ],
    },
    workflow: { title: "Link project pages", trigger: "New project page", action: "Add to the brief" },
  },
};

// A Yjs update that replaces the content of a document by the given HTML,
// base64 (lib/document-server.ts). It builds on the stored state and removes
// what is there first – merged next to it, the new content would land before
// or after the empty first paragraph by chance (Yjs orders concurrent
// inserts by random client ids). The module is TypeScript, so it runs in a
// child process under tsx.
function documentUpdate(html, state) {
  const code = `import * as Y from "yjs";
import { htmlState } from ${JSON.stringify(join(root, "lib/document-server.ts"))};
let input = "";
process.stdin.on("data", (d) => (input += d)).on("end", () => {
  const { html, state } = JSON.parse(input);
  const doc = new Y.Doc();
  if (state) Y.applyUpdate(doc, Buffer.from(state, "base64"));
  const before = Y.encodeStateVector(doc);
  const fragment = doc.getXmlFragment("default");
  if (fragment.length) fragment.delete(0, fragment.length);
  Y.applyUpdate(doc, htmlState(html));
  process.stdout.write(Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64"));
});`;
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], {
    cwd: root,
    input: JSON.stringify({ html, state }),
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(`Document update: ${result.stderr}`);
  return result.stdout;
}

// The example workflow's draft (#168): a new direct sub-page of the brief
// is linked on the brief. It appends to the brief itself, not to
// "{{…page.parent}}" (the same page, as the trigger only fires for direct
// sub-pages): a dry run with the trigger's example data, which names no
// real page, then works as well (#849, tests/workflow-run-messages.test.ts).
export function exampleWorkflowGraph(language, briefId) {
  const content = CONTENT[language].workflow;
  const node = (id, type, label, x, config) => ({ id, type, typeVersion: 1, label, note: "", position: { x, y: 0 }, disabled: false, config });
  return {
    nodes: [
      node("n_quality1", "trigger.page.created", content.trigger, 0, { scope: { kind: "below", pageId: briefId, depth: "children" } }),
      node("n_quality2", "action.page.append", content.action, 300, { page: briefId, blocks: [{ type: "bullet", text: "{{n_quality1.page.link}}" }], noDuplicate: true }),
    ],
    edges: [{ id: "e_1", from: { node: "n_quality1", port: "out" }, to: { node: "n_quality2", port: "in" } }],
  };
}

// Signs up the first account of the instance (it becomes the admin) through
// a Playwright APIRequestContext, which keeps the session cookie, and seeds
// the content. Returns the ids of the pages. Another account than ACCOUNT
// signs up on a server that has accounts already (the UI gallery's --url).
// `language` picks the example content (CONTENT); the request context's
// Accept-Language should match it, since the server creates the first
// workspace and its built-in pages in the language of the request.
export async function seedAccount(request, origin, account = ACCOUNT, { language = "de" } = {}) {
  const content = CONTENT[language];
  if (!content) throw new Error(`No example content in ${language}`);
  const post = async (path, data) => {
    const response = await request.post(path, { headers: { origin }, data });
    if (!response.ok()) throw new Error(`${path} ${data?.action ?? ""}: ${response.status()} ${await response.text()}`);
    return response.json();
  };
  await post("/api/auth/register", account);
  const boot = await (await request.get("/api/bootstrap")).json();
  const command = (data) => post("/api/command", data);
  await command({ action: "profile.onboarded" }).catch(() => {});
  // Every feature on screen, for this account and those made later: new
  // accounts start calm otherwise (CALM_START_HIDDEN, lib/feature-modules.ts).
  // An account that does not administer the instance shows them for itself.
  await command({ action: "admin.settings", settings: { modulesDefault: [] } }).catch(() => command({ action: "profile.modules", hidden: [] }).catch(() => {}));
  // The example pages carry dates relative to today; they go.
  for (const page of boot.pages ?? [])
    if (page.kind === "database" || page.parent_id) await command({ action: "page.delete", pageId: page.id }).catch(() => {});
  const workspaceId = boot.workspace.id;
  const spaceId = boot.spaces[0].id;
  const doc = await command({ action: "page.create", workspaceId, spaceId, title: content.document.title, kind: "document" });
  // The server turns the Markdown into HTML (as "Edit as Markdown" does);
  // the document's collaborative state is built from it like the editor's.
  const { html } = await command({ action: "document.markdown.apply", pageId: doc.id, markdown: content.document.markdown, check: true });
  const { generation, state } = await (await request.get(`/api/pages/${doc.id}`)).json();
  await command({ action: "document.sync", pageId: doc.id, generation, update: documentUpdate(html, state) });
  const db = await command({ action: "page.create", workspaceId, spaceId, title: content.database.title, kind: "database" });
  const read = async () => (await request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: content.database.fields.title, type: "text" },
      { id: "status", name: content.database.fields.status, type: "select", options: content.database.status },
      { id: "priority", name: content.database.fields.priority, type: "select", options: content.database.priority },
      { id: "date", name: content.database.fields.date, type: "date" },
      { id: "tags", name: content.database.fields.tags, type: "multiselect", options: content.database.tags },
    ],
    views: [
      { id: "table", name: content.database.views.table, type: "table", filters: [], sorts: [] },
      { id: "board", name: content.database.views.board, type: "board", filters: [], sorts: [], groupBy: "status" },
    ],
  });
  for (const [title, status, priority, date, tags] of content.database.rows)
    await command({ action: "row.create", pageId: db.id, cells: { title, status, priority, date, tags } });
  // A workflow page (#168): the issue's example as its draft.
  const workflow = await command({ action: "page.create", workspaceId, spaceId, title: content.workflow.title, kind: "workflow" });
  await command({ action: "workflow.draft", pageId: workflow.id, graph: exampleWorkflowGraph(language, doc.id) });
  return { workspaceId, spaceId, documentId: doc.id, databaseId: db.id, workflowId: workflow.id };
}
