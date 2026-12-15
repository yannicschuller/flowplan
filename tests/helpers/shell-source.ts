import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = "modules/app-shell/ui";

/** The workspace shell as one text: `workspace-app.tsx` and the hooks and
 * sections it is made of (its folders under `modules/app-shell/ui/`, the
 * `use-*` files beside it), for tests that check how the shell wires things. */
export function shellSource(): string {
  const files = [join(ROOT, "workspace-app.tsx")];
  for (const entry of readdirSync(ROOT, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory())
      for (const name of readdirSync(join(ROOT, entry.name)).sort())
        if (/\.tsx?$/.test(name)) files.push(join(ROOT, entry.name, name));
    if (entry.isFile() && /^(use-.*|workspace-app-props)\.tsx?$/.test(entry.name)) files.push(join(ROOT, entry.name));
  }
  return files.map((file) => readFileSync(file, "utf8")).join("\n");
}
