import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";
import postcss from "postcss";
import { compile } from "tailwindcss";
import { ENTRY, loadStylesheet } from "./helpers/tailwind";

// With the settings sidebar open, the KPI row can be much narrower than main.
// On the same row the last two tiles can be wider than the first three.
test("monitoring sizes the grid by its row, the trend by its tile and health by main", async () => {
  const kpis = readFileSync("modules/settings/ui/admin/monitoring-kpis.tsx", "utf8");
  const health = readFileSync("modules/settings/ui/admin/monitoring-health.tsx", "utf8");
  assert.match(kpis, /<div className="[^"]*@container\/mon-kpis\b[^"]*">\s*<div[^"]*"[^"]*"\s+id="kpis"/);
  assert.match(kpis, /"mon-kpi [^"]*@container\/mon-kpi\b/);

  const compiler = await compile(readFileSync(ENTRY, "utf8"), { base: dirname(ENTRY), loadStylesheet });
  const classes = [...(kpis + health).matchAll(/"([^"\n]+)"/g)].flatMap((match) => match[1].split(/\s+/));
  const sheet = postcss.parse(compiler.build(classes));
  const rules = new Set<string>();
  sheet.walkAtRules("container", (query) => {
    query.walkDecls((decl) => {
      rules.add([query.params, decl.prop, decl.value].join(" ").replace(/\s/g, ""));
    });
  });
  const check = (rule: string) => assert.ok(rules.has(rule.replace(/\s/g, "")), rule);
  check("mon-kpis (38.75rem < width <= 65rem) grid-template-columns repeat(6, minmax(0, 1fr))");
  check("mon-kpis (38.75rem < width <= 65rem) grid-column span 2");
  check("mon-kpis (38.75rem < width <= 65rem) grid-column span 3");
  check("mon-kpis (21.25rem < width <= 38.75rem) grid-template-columns repeat(2, minmax(0, 1fr))");
  check("mon-kpis (width <= 38.75rem) grid-column 1 / -1");
  check("mon-kpis (width <= 21.25rem) grid-template-columns repeat(1, minmax(0, 1fr))");
  check("mon-kpi (width <= 15.625rem) flex-direction column");
  check("mon-kpi (width <= 15.625rem) align-items stretch");
  check("mon-kpi (width <= 15.625rem) width auto");
  check("main (21.25rem < width <= 40rem) grid-template-columns repeat(2, minmax(0, 1fr))");
  check("main (width <= 21.25rem) grid-template-columns repeat(1, minmax(0, 1fr))");
});
