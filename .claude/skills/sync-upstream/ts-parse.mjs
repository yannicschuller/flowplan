// The TypeScript parser for the sync tools (move.mjs, redirect-imports.mjs):
// typescript 7, the native compiler behind typescript/unstable/sync, fed
// from memory. Loaded from the first of `dirs` whose node_modules has it –
// the tools run copied into a scratch folder on upstream trees without
// node_modules (sync-upstream.mjs), so they name the fork with --ts-from.
import { createRequire } from "node:module";
import path from "node:path";

let ts = null;

// { api, files, K (SyntaxKind), scanner }; throws with every folder tried.
export function loadTypeScript(dirs) {
  if (ts) return ts;
  const tried = [];
  for (const from of dirs.filter(Boolean)) {
    try {
      const req = createRequire(path.join(from, "noop.js"));
      const { API } = req("typescript/unstable/sync");
      const { SyntaxKind, createScanner } = req("typescript/unstable/ast");
      const files = new Map();
      const api = new API({ cwd: "/", fs: { readFile: (f) => files.get(f), fileExists: (f) => files.has(f) } });
      process.on("exit", () => api.close());
      return (ts = { api, files, K: SyntaxKind, scanner: createScanner(false), parses: 0, open: null });
    } catch (e) {
      tried.push(`${from}: ${e.message.split("\n")[0]}`);
    }
  }
  throw new Error(`cannot load the TypeScript parser (typescript 7, typescript/unstable/sync); pass --ts-from <folder with node_modules/typescript>\n  ${tried.join("\n  ")}`);
}

// fn(sourceFile, ts) on the parse of `text` as `file` (its extension picks
// TS, TSX, JS); its result is returned. Nodes are valid inside fn only.
export function withSourceFile(dirs, file, text, fn) {
  const t = loadTypeScript(dirs);
  const dir = `/parse/${t.parses++}`;
  const name = `${dir}/f${path.extname(file)}`;
  const config = `${dir}/tsconfig.json`;
  t.files.set(config, JSON.stringify({ compilerOptions: { allowJs: true, noLib: true, noResolve: true, jsx: "preserve", types: [] }, files: [name] }));
  t.files.set(name, text);
  // The previous parse's project is closed here; otherwise every project stays open until exit.
  const snapshot = t.api.updateSnapshot({ openProject: config, ...(!!t.open && { closeProjects: [t.open] }) });
  t.open = config;
  try {
    const source = snapshot.getProject(config)?.program.getSourceFile(name);
    if (!source) throw new Error(`the TypeScript parser returned nothing for ${file}`);
    return fn(source, t);
  } finally {
    snapshot.dispose();
    t.files.delete(config);
    t.files.delete(name);
  }
}

// Every node below `node`, depth first, parents before children.
export function walk(node, visit) {
  visit(node);
  node.forEachChild(
    (c) => {
      walk(c, visit);
    },
    (cs) => {
      cs.forEach((c) => walk(c, visit));
    },
  );
}
