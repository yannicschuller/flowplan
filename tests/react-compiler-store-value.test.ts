// The React Compiler keeps what a component read from an object for as long
// as the object is the same one. A component that calls useSyncExternalStore
// only to be drawn again, and then reads the store itself, therefore shows
// its first values for good: the sheet editor's name box said "A1" whatever
// cell was chosen. Such a component says "use no memo", or uses the value.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "@babel/parser";
import { transformSync } from "oxc-transform-react";

interface SyntaxNode {
  type: string;
  name?: string;
  expression?: SyntaxNode;
  callee?: SyntaxNode;
  id?: SyntaxNode | null;
  directives?: { value: { value: string } }[];
  loc?: { start: { line: number } } | null;
}

// The lines where a store's value is not used in a function the compiler takes.
function unusedStoreValues(file: string, code: string) {
  const root: SyntaxNode = parse(code, { sourceType: "module", plugins: file.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"] }).program;
  const found: number[] = [];
  const visit = (node: SyntaxNode | SyntaxNode[] | null, optedOut: boolean): void => {
    if (Array.isArray(node)) return node.forEach((one) => visit(one, optedOut));
    if (!(node instanceof Object) || !("type" in node)) return;
    const out = optedOut || !!node.directives?.some((one) => one.value.value === "use no memo");
    const call = node.type === "ExpressionStatement" && node.expression?.type === "CallExpression" ? node.expression : null;
    if (call?.callee?.name === "useSyncExternalStore" && !out) found.push(node.loc?.start.line ?? 0);
    for (const [key, child] of Object.entries(node)) if (key !== "loc" && key !== "extra") visit(child, out);
  };
  visit(root, false);
  return found;
}

const component = (directive: string) => `import { useSyncExternalStore } from "react";
export function NameBox({ view }) {
  ${directive}
  useSyncExternalStore(view.subscribe, view.snapshot);
  const { a } = view.selection();
  return <input value={a.join(":")} />;
}`;

test("a store's value nobody uses is found, and the directive keeps the compiler away", () => {
  assert.deepEqual(unusedStoreValues("a.tsx", component("")), [4]);
  assert.deepEqual(unusedStoreValues("a.tsx", component('"use no memo";')), []);
  const compiled = (directive: string) => transformSync("a.tsx", component(directive), { jsx: { runtime: "automatic" }, reactCompiler: {} }).code;
  assert.match(compiled(""), /react\/compiler-runtime/);
  assert.doesNotMatch(compiled('"use no memo";'), /react\/compiler-runtime/);
});

test("no compiled component calls useSyncExternalStore without using its value", () => {
  const files = execFileSync("git", ["ls-files", "modules", "src", "app"], { encoding: "utf8" })
    .split("\n")
    .filter((file) => /\.tsx?$/.test(file) && !file.endsWith(".d.ts"));
  const found = files.flatMap((file) => {
    const code = readFileSync(file, "utf8");
    return code.includes("useSyncExternalStore(") ? unusedStoreValues(file, code).map((line) => `${file}:${line}`) : [];
  });
  assert.deepEqual(found, []);
});
