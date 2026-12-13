import { readFileSync } from "node:fs";

// The hook alone no longer styles these samples. Use the component's static
// Tailwind classes as input, so losing a utility also breaks the browser test.
export function sampleClasses(component: string, hook: string) {
  const source = readFileSync(`modules/${component}.tsx`, "utf8");
  for (const [, classes] of source.matchAll(/className\s*=\s*"([^"]+)"/g)) {
    if (classes.split(/\s+/).includes(hook)) return classes;
  }
  throw new Error(`No static className with .${hook} in ${component}`);
}
