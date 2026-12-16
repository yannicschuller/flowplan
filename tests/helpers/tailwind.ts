import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import postcss from "postcss";
import { compile } from "tailwindcss";

export const ENTRY = join("modules", "ui", "ui", "tailwind.css");

export const loadStylesheet = async (id: string, base: string) => {
  const path = id.startsWith("tailwindcss/") ? join("node_modules", id) : join(base, id);
  return { path, base: dirname(path), content: readFileSync(path, "utf8") };
};

// Read declarations from the actual utilities on each element. Ignore variant
// rules (e.g. hover) and legacy selectors, which cannot supply a base utility.
export async function utilityStyles(classes: string[]) {
  const compiler = await compile(readFileSync(ENTRY, "utf8"), { base: dirname(ENTRY), loadStylesheet });
  const lists = classes.map((value) => new Set(value.split(/\s+/)));
  const styles = lists.map((): Record<string, string> => ({}));
  const sheet = postcss.parse(compiler.build(lists.flatMap((list) => [...list])));
  sheet.walkAtRules("layer", (layer) => {
    if (layer.params !== "utilities") return;
    layer.each((rule) => {
      if (rule.type !== "rule" || !rule.selector.startsWith(".")) return;
      const name = rule.selector.slice(1).replace(/\\(.)/g, "$1");
      lists.forEach((list, index) => {
        if (!list.has(name)) return;
        rule.each((node) => {
          if (node.type === "decl") styles[index][node.prop] = node.value;
        });
      });
    });
  });
  return styles;
}
