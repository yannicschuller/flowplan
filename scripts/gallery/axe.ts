// axe-core over a scene of the UI gallery (npm run gallery -- --axe <file>):
// what it finds, each with the place in the interface it comes from – the
// element's own classes, or its nearest ancestor's – so the same button on
// a hundred scenes is one cause. scripts/gallery/axe-check.ts sums them up
// and compares them with the known ones (axe-known.json).
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

export type AxeNode = {
  rule: string;
  impact: string;
  help: string;
  // The cause: "button.icon-button", ".toolbar > button".
  where: string;
  html: string;
  // colour contrast: "#777 on #fff, 3.9:1 (4.5:1)"
  detail: string;
};
export type AxeFinding = AxeNode & { scene: string; variant: string };

// As the quality check (scripts/quality-check.mjs): WCAG 2.x A/AA and axe's
// best practices.
export const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

let source: string | undefined;

export async function runAxe(page: Page): Promise<AxeNode[]> {
  source ??= readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
  // Through the debugger, not a script element: the page's CSP stays as it is.
  await page.evaluate(source);
  // As text: tsx wraps named functions in a helper the page does not have.
  return (await page.evaluate(`(${COLLECT})(${JSON.stringify(AXE_TAGS)})`)) as AxeNode[];
}

const COLLECT = `async (tags) => {
  // Classes that say what state an element is in, not what it is.
  const state = /^(active|open|on|off|selected|current|checked|disabled|loading|visible|hidden|show|shown|collapsed|expanded|focus|first|last|empty|today|done|primary|ghost|small|fixed|library-nav|wb-dark-canvas|wb-layout-.*|ic-.*--hidden|is-.*|has-.*|no-.*|ProseMirror-.*|css-.*|level-\\d+)$/;
  const classes = (el) => [...el.classList].filter((c) => !state.test(c) && !/\\d{3,}/.test(c)).slice(0, 2);
  const tag = (el) => el.tagName.toLowerCase() + (el.getAttribute("role") ? "[role=" + el.getAttribute("role") + "]" : "");
  const place = (el) => {
    const path = [];
    for (let at = el; at && at !== document.documentElement; at = at.parentElement) {
      const own = classes(at);
      if (own.length) return [tag(at) + own.map((c) => "." + c).join(""), ...path].join(" > ");
      if (at === document.body) break;
      path.unshift(tag(at));
      if (path.length > 3) path.splice(1, 1);
    }
    return path.join(" > ") || tag(el);
  };
  // Outside every landmark: one cause per part of the page (a toast, a menu,
  // a display's screen), not one per element in it.
  const part = (el) => {
    let at = el;
    while (at.parentElement && at.parentElement !== document.body) at = at.parentElement;
    return "body > " + tag(at) + (at.id && !/\\d|:|radix/.test(at.id) ? "#" + at.id : "") + classes(at).map((c) => "." + c).join("");
  };
  // While a menu is open its library hides everything else from screen
  // readers and keeps the focus in the menu: Tab never gets to what axe then
  // calls hidden but focusable (tests/browser/menu-focus.spec.ts), and the
  // page's own landmarks are gone for as long. Looked at as it is without
  // the menu's marks, so what the page itself hides still counts.
  const hidden = [...document.querySelectorAll('[data-aria-hidden="true"][aria-hidden="true"]')];
  for (const el of hidden) el.removeAttribute("aria-hidden");
  const result = await window.axe.run(document, { runOnly: { type: "tag", values: tags }, resultTypes: ["violations"], iframes: false });
  for (const el of hidden) el.setAttribute("aria-hidden", "true");
  return result.violations.flatMap((v) =>
    v.nodes.map((n) => {
      const target = n.target[n.target.length - 1];
      let el = null;
      try { el = document.querySelector(Array.isArray(target) ? target[target.length - 1] : target); } catch {}
      const data = [...n.any, ...n.all, ...n.none].map((c) => c.data).find((d) => d && d.contrastRatio);
      return {
        rule: v.id,
        impact: v.impact || "minor",
        help: v.help,
        where: el ? (v.id === "region" ? part(el) : place(el)) : String(target),
        html: n.html.slice(0, 220),
        detail: data ? data.fgColor + " on " + data.bgColor + ", " + data.contrastRatio + ":1 (" + data.expectedContrastRatio + ")" : (n.failureSummary || "").split("\\n").slice(1, 3).join(" ").trim().slice(0, 200),
      };
    }),
  );
}`;
