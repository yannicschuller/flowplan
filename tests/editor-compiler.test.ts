import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "@babel/parser";
import { transformSync } from "oxc-transform-react";

function compiledFunctions(file: string) {
  const result = transformSync(file, readFileSync(file, "utf8"), {
    jsx: { runtime: "automatic" },
    reactCompiler: { reportDiagnostics: true },
  });
  assert.deepEqual(result.errors.map((error) => error.message), []);
  const { body } = parse(result.code, { sourceType: "module" }).program;
  const runtime = body.find((node) => node.type === "ImportDeclaration" && node.source.value === "react/compiler-runtime");
  if (runtime?.type !== "ImportDeclaration") return new Set<string>();
  const cache = runtime.specifiers.find((spec) =>
    spec.type === "ImportSpecifier" && spec.imported.type === "Identifier" && spec.imported.name === "c",
  );
  assert.ok(cache);
  const compiled = new Set<string>();
  for (const statement of body) {
    const fn = statement.type === "ExportDefaultDeclaration" || statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (!fn) continue;
    if (fn.type !== "FunctionDeclaration" || !fn.id) continue;
    for (const node of fn.body.body) {
      if (node.type !== "VariableDeclaration") continue;
      if (node.declarations.some(({ init }) =>
        init?.type === "CallExpression" && init.callee.type === "Identifier" && init.callee.name === cache.local.name,
      )) compiled.add(fn.id.name);
    }
  }
  return compiled;
}

test("React Compiler optimizes the Tiptap session itself, its document index and the editor shell", () => {
  const compiled = compiledFunctions("modules/screens/ui/editor.tsx");
  for (const name of ["TiptapSession", "useDocumentIndex", "DocumentEditor"]) assert.ok(compiled.has(name), name);
});

test("React Compiler optimizes the encrypted editor", () => {
  assert.ok(compiledFunctions("modules/screens/ui/encrypted-editor.tsx").has("EncryptedEditor"));
});

test("components that read the live editor or the screen during render are not cached by the React Compiler", () => {
  for (const [file, name] of [
    ["modules/documents/ui/text-menu.tsx", "TextMenu"],
    ["modules/documents/ui/image-tools.tsx", "ImageTools"],
    ["modules/editor-kit/ui/task-status-menu.tsx", "TaskStatusMenu"],
  ] as const) assert.ok(!compiledFunctions(file).has(name), name);
});

test("React Compiler still optimizes the comment threads, which key their passage cache on the editor's revision", () => {
  assert.ok(compiledFunctions("modules/comments/ui/inline-comments.tsx").has("DocumentComments"));
  const source = readFileSync("modules/comments/ui/inline-comments.tsx", "utf8");
  assert.match(source, /passageRange\(editor, t\.anchor, generation, revision\)/);
});
