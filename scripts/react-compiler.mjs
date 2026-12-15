// The React Compiler transform of the client build (vite.config.ts,
// react({ compiler: true })) for code that runs outside Vite: the tests. The
// compiler caches values a component reads during render, so a test of
// uncompiled code misses bugs only the build has (a read of module state that
// is cached and never read again). The file filter is @vitejs/plugin-react's.
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { transformSync } = createRequire(join(root, "package.json"))("oxc-transform-react");
const codeFilter = /forwardRef|memo|\b(?:[A-Z]|use[A-Z0-9])/;
const sourceFile = /\.(?:c|m)?(?:j|t)sx?$/;
// The app's own modules; the build compiles them for the browser.
const compiledRoots = ["modules", "src", "app"].map((dir) => join(root, dir) + "/");

// JavaScript with an inline source map, or undefined when the build would not
// compile this file.
export function reactCompiled(file, code) {
  if (!sourceFile.test(file) || !compiledRoots.some((dir) => file.startsWith(dir)) || !codeFilter.test(code)) return undefined;
  const result = transformSync(file, code, {
    jsx: { runtime: "automatic", development: false, refresh: false },
    reactCompiler: {},
    sourcemap: true,
  });
  if (result.fatal) throw new Error(`React Compiler failed on ${relative(root, file)}:\n${result.errors.map((e) => e.message).join("\n")}`);
  const map = Buffer.from(JSON.stringify(result.map)).toString("base64");
  return `${result.code}\n//# sourceMappingURL=data:application/json;base64,${map}\n`;
}
