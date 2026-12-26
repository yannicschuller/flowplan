import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import tailwind from "oxlint-tailwindcss";
import postcss from "postcss";
import { classesOf } from "../../.claude/skills/sync-upstream/css-rules.mjs";
import { ROOT, resolveSpec, scanImports } from "./boundaries.mjs";

function stylesheetClasses(root) {
  const files = new Set(globSync("{app,modules}/**/*.{ts,tsx,css}", { cwd: root }));
  const imported = new Set(globSync(["src/routes/**/*.{ts,tsx}", "src/router.tsx"], { cwd: root }));
  const names = new Set();
  const collisions = new Set();

  function include(from, spec) {
    if (!spec || /[?#]/.test(spec) || spec.endsWith(".module.css")) return;
    const file = resolveSpec(files, from, spec);
    if (files.has(file)) imported.add(file);
  }

  for (const file of imported) {
    const source = readFileSync(join(root, file), "utf8");
    if (!file.endsWith(".css")) {
      for (const { kind, spec } of scanImports(source)) if (kind === "runtime") include(file, spec);
      continue;
    }
    const css = postcss.parse(source, { from: file });
    css.walkAtRules("import", (rule) => {
      const spec = rule.params.match(/^(?:url\(\s*)?["']?([^"')\s]+\.css)(?=["')\s]|$)/)?.[1];
      include(file, spec);
    });
    css.walkAtRules("source", (rule) => {
      const excluded = rule.params.match(/^not\s+inline\(["']([^"']+)["']\)$/);
      if (excluded) for (const name of excluded[1].split(/\s+/)) collisions.add(name);
    });
    css.walkRules((rule) => {
      const selector = rule.selector.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\[\s*class\s*[*^$|]=/g, "[data-partial=");
      for (const name of classesOf(selector)) if (/^[a-zA-Z_][\w-]*$/.test(name)) names.add(name);
    });
  }
  return [...names.difference(collisions)];
}

const unknown = tailwind.rules["no-unknown-classes"];
const defaults = { ...unknown.meta.defaultOptions[0] };
delete defaults.allowlist;
let classes;

// Oxlint reads rule metadata at startup. Defer the import graph and CSS
// scan until the rule encounters a class, keeping per-file overrides.
function createOnce(context) {
  const options = new WeakMap();
  const scoped = Object.create(context, {
    options: {
      get() {
        const configured = context.options;
        if (!options.has(configured)) {
          options.set(configured, [{
            get allowlist() {
              return classes ??= stylesheetClasses(ROOT);
            },
            ...configured[0],
          }]);
        }
        return options.get(configured);
      },
    },
  });
  return unknown.createOnce(scoped);
}

export default {
  ...tailwind,
  rules: {
    ...tailwind.rules,
    "no-unknown-classes": { ...unknown, createOnce, meta: { ...unknown.meta, defaultOptions: [defaults] } },
  },
};
