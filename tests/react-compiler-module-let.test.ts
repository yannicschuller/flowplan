// The React Compiler (oxc-transform-react 0.156) drops a copy of a
// module-level `let` that is reassigned right after, inside a component or
// hook: `const open = openNext; openNext = false; return open;` comes out as
// `openNext = false; return openNext;`. The query block and the page embed
// then never opened their settings after "/", and the confirm dialog never
// gave the focus back. Every such copy in client code must survive the
// compiler; read and clear the variable in a module-level function instead.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "@babel/parser";
import { transformSync } from "oxc-transform-react";

interface SyntaxNode {
  type: string;
  name?: string;
  id?: SyntaxNode;
  init?: SyntaxNode | null;
}
const program = (file: string, code: string) =>
  parse(code, { sourceType: "module", plugins: file.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"] }).program;

// Every `const x = name` / `let x = name` whose value is one of `names`, as "x = name".
function copies(root: SyntaxNode, names: Set<string>) {
  const found: string[] = [];
  const visit = (node: SyntaxNode | SyntaxNode[] | null): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!(node instanceof Object) || !("type" in node)) return;
    const { id, init } = node;
    if (node.type === "VariableDeclarator" && id?.type === "Identifier" && init?.type === "Identifier" && init.name && names.has(init.name))
      found.push(`${id.name} = ${init.name}`);
    for (const [key, child] of Object.entries(node)) if (key !== "loc" && key !== "extra") visit(child);
  };
  visit(root);
  return found.sort();
}

function moduleLets(body: ReturnType<typeof program>["body"]) {
  const names = new Set<string>();
  for (const statement of body) {
    if (statement.type !== "VariableDeclaration" || statement.kind !== "let") continue;
    for (const { id } of statement.declarations) if (id.type === "Identifier") names.add(id.name);
  }
  return names;
}

const files = execFileSync("git", ["ls-files", "modules", "src", "app"], { encoding: "utf8" })
  .split("\n")
  .filter((file) => /\.tsx?$/.test(file) && !file.endsWith(".d.ts"));

test("the React Compiler keeps every copy of a module-level let in client code", () => {
  const lost: string[] = [];
  let checked = 0;
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    // The compiler's own file filter (@vitejs/plugin-react), and a cheap
    // first look for a module-level let.
    if (!/forwardRef|memo|\b(?:[A-Z]|use[A-Z0-9])/.test(source) || !/^let\s/m.test(source)) continue;
    const tree = program(file, source);
    const names = moduleLets(tree.body);
    const before = copies(tree, names);
    if (!before.length) continue;
    const result = transformSync(file, source, { jsx: { runtime: "automatic" }, reactCompiler: {} });
    if (!/react\/compiler-runtime/.test(result.code)) continue;
    checked++;
    const after = copies(program("compiled.js", result.code), names);
    for (const copy of before) {
      const at = after.indexOf(copy);
      if (at === -1) lost.push(`${file}: ${copy}`);
      else after.splice(at, 1);
    }
  }
  assert.ok(checked > 0, "no compiled file with such a copy was found: the check looks at nothing");
  assert.deepEqual(lost, []);
});
