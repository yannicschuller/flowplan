// `node --import tsx --import ./scripts/react-compiler-hooks.mjs`: the app's
// modules load through the React Compiler, as in the client build and the
// test bundle (scripts/test-bundle.mjs). For the tests that run through tsx.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { reactCompiled } from "./react-compiler.mjs";

registerHooks({
  load(url, context, nextLoad) {
    if (!url.startsWith("file:")) return nextLoad(url, context);
    const file = fileURLToPath(url.replace(/[?#].*$/, ""));
    let code;
    try {
      code = readFileSync(file, "utf8");
    } catch {
      return nextLoad(url, context);
    }
    const compiled = reactCompiled(file, code);
    if (compiled === undefined) return nextLoad(url, context);
    return { format: "module", source: compiled, shortCircuit: true };
  },
});
