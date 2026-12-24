// Pictures of a theme for the marketplace (docs/specs/themes.md, "Preview
// pictures"): four scenes – the components (buttons, fields, chips, a menu,
// a dialog, a table, a card), the home page, a document and a database –
// each as one SVG of 1600 × 1000 with the light mode on the left and the
// dark mode on the right, drawn from the theme's tokens alone. Plain
// shapes and text: no scripts, no links, no foreignObject, no external
// references, so the browser can paint it onto a canvas and send PNGs with
// the publish hand-over (theme-preview-images.ts), and
// the marketplace can draw the same from payload/theme.json itself.
// Pure: no DOM.
import { typeScale } from "@/modules/shared/type-scale";
import { colorVariables } from "./ui-theme-css";
import type { ThemeFile } from "./ui-theme";
import { bundledFont } from "./theme-fonts";

export const PREVIEW_SCENES = ["components", "home", "document", "database"] as const;
export type PreviewScene = (typeof PREVIEW_SCENES)[number];
export const PREVIEW_SIZE = { width: 1600, height: 1000 } as const;

export type PreviewLabels = {
  light: string;
  dark: string;
  primary: string;
  secondary: string;
  field: string;
  chips: [string, string, string];
  menu: [string, string, string];
  dialogTitle: string;
  dialogText: string;
  cancel: string;
  confirm: string;
  table: [string, string, string];
  rows: [string, string, string][];
  card: string;
  home: string;
  greeting: string;
  recent: string;
  tasks: string;
  pages: string[];
  docTitle: string;
  heading: string;
  paragraph: string;
  callout: string;
  quote: string;
  code: string;
  dbTitle: string;
  views: [string, string, string];
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").slice(0, 120);
type Ctx = { v: Record<string, string>; font: string; mono: string; base: number; title: number; titleWeight: number; doc: number; sidebar: number; r: number; rc: number };

function context(theme: ThemeFile, mode: "light" | "dark"): Ctx {
  const t = theme.tokens;
  const v = colorVariables(t.colors[mode], mode).vars;
  const family = (id: string | undefined, fallback: string) => {
    const f = id ? bundledFont(id) : undefined;
    return f && f.id !== "system" ? `'${f.name}', ${fallback}` : fallback;
  };
  return {
    v,
    font: family(t.fonts?.ui, "system-ui, -apple-system, 'Segoe UI', sans-serif"),
    mono: family(t.fonts?.mono, "ui-monospace, Menlo, monospace"),
    base: typeScale(t.type?.base ?? 16).base,
    title: t.type?.title ?? 40,
    titleWeight: t.type?.titleWeight ?? 700,
    doc: t.type?.doc ?? 16,
    sidebar: t.type?.sidebar ?? 14,
    r: t.radius?.panel ?? 10,
    rc: t.radius?.control ?? 7,
  };
}

const rect = (x: number, y: number, w: number, h: number, fill: string, r = 0, stroke?: string) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"${stroke ? ` stroke="${stroke}"` : ""}/>`;
const text = (c: Ctx, x: number, y: number, s: string, size: number, fill: string, weight = 400, family = c.font) =>
  `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${fill}">${esc(s)}</text>`;

function sidebar(c: Ctx, L: PreviewLabels, h: number, active = 1) {
  const v = c.v;
  const rows = [L.home, ...L.pages.slice(0, 6)];
  let out = rect(0, 0, 220, h, v["--sidebar"]) + rect(219, 0, 1, h, v["--border"]);
  out += rect(14, 20, 192, 30, v["--bg"], c.rc, v["--border"]);
  rows.forEach((row, i) => {
    const y = 70 + i * 32;
    if (i === active) out += rect(8, y, 204, 30, v["--hover"], c.rc);
    out += text(c, 24, y + 20, row, c.sidebar, i === active ? v["--text"] : v["--secondary"], i === active ? 600 : 400);
  });
  return out;
}

function components(c: Ctx, L: PreviewLabels) {
  const v = c.v;
  let out = rect(0, 0, 800, 1000, v["--bg"]);
  // Buttons and a field.
  out += rect(40, 40, 150, 40, v["--blue"], c.rc) + text(c, 58, 66, L.primary, c.base, v["--on-accent"], 600);
  out += rect(205, 40, 150, 40, v["--surface"], c.rc, v["--border"]) + text(c, 223, 66, L.secondary, c.base, v["--text"], 500);
  out += rect(40, 100, 315, 40, v["--bg"], c.rc, v["--border"]) + text(c, 54, 126, L.field, c.base, v["--muted"]);
  // Chips.
  L.chips.forEach((chip, i) => {
    out += rect(40 + i * 110, 160, 100, 28, i ? v["--surface"] : v["--blue-light"], 14) + text(c, 54 + i * 110, 179, chip, c.base - 2, i ? v["--secondary"] : v["--blue"], 500);
  });
  // A menu.
  out += rect(400, 40, 200, 148, v["--bg"], c.r, v["--border"]);
  L.menu.forEach((item, i) => {
    if (i === 1) out += rect(406, 46 + i * 44, 188, 40, v["--hover"], c.rc);
    out += text(c, 420, 72 + i * 44, item, c.base, v["--text"]);
  });
  // A dialog.
  out += rect(40, 220, 560, 200, v["--surface"], c.r, v["--border"]);
  out += text(c, 64, 262, L.dialogTitle, c.base + 4, v["--text"], 650) + text(c, 64, 296, L.dialogText, c.base, v["--secondary"]);
  out += rect(380, 360, 100, 38, v["--bg"], c.rc, v["--border"]) + text(c, 396, 384, L.cancel, c.base, v["--text"]);
  out += rect(490, 360, 90, 38, v["--blue"], c.rc) + text(c, 506, 384, L.confirm, c.base, v["--on-accent"], 600);
  // A table.
  out += rect(40, 450, 560, 200, v["--bg"], c.rc, v["--border"]) + rect(41, 451, 558, 40, v["--surface"]);
  L.table.forEach((h, i) => (out += text(c, 56 + i * 186, 477, h, c.base - 1, v["--secondary"], 600)));
  L.rows.slice(0, 3).forEach((row, r) => {
    out += rect(41, 491 + r * 52, 558, 1, v["--border"]);
    row.forEach((cell, i) => (out += text(c, 56 + i * 186, 523 + r * 52, cell, c.base, v["--text"])));
  });
  // A board card and a calendar cell.
  out += rect(40, 680, 270, 120, v["--bg"], c.r, v["--border"]) + text(c, 60, 718, L.card, c.base, v["--text"], 600);
  out += rect(60, 740, 70, 24, v["--blue-light"], 12) + text(c, 70, 757, L.chips[0], c.base - 3, v["--blue"], 500);
  out += rect(330, 680, 270, 120, v["--bg"], c.rc, v["--border"]) + text(c, 346, 708, "14", c.base, v["--text"], 600);
  out += rect(346, 724, 238, 26, v["--blue"], c.rc) + text(c, 356, 742, L.rows[0]?.[0] ?? "", c.base - 2, v["--on-accent"], 500);
  return out;
}

function home(c: Ctx, L: PreviewLabels) {
  const v = c.v;
  let out = rect(0, 0, 800, 1000, v["--bg"]) + sidebar(c, L, 1000, 0);
  out += text(c, 260, 110, L.greeting, c.title * 0.8, v["--text"], c.titleWeight);
  out += text(c, 260, 170, L.recent, c.base, v["--secondary"], 600);
  L.pages.slice(0, 3).forEach((page, i) => {
    out += rect(260 + i * 175, 190, 160, 120, v["--surface"], c.r, v["--border"]) + text(c, 276 + i * 175, 290, page, c.base - 1, v["--text"], 500);
  });
  out += text(c, 260, 360, L.tasks, c.base, v["--secondary"], 600);
  L.rows.slice(0, 3).forEach((row, i) => {
    out += rect(260, 380 + i * 44, 16, 16, v["--bg"], 4, v["--border"]) + text(c, 288, 394 + i * 44, row[0], c.base, v["--text"]);
  });
  return out;
}

function documentScene(c: Ctx, L: PreviewLabels) {
  const v = c.v;
  let out = rect(0, 0, 800, 1000, v["--bg"]) + sidebar(c, L, 1000, 2);
  out += text(c, 270, 140, L.docTitle, c.title, v["--text"], c.titleWeight);
  out += text(c, 270, 200, L.paragraph, c.doc, v["--text"]);
  out += text(c, 270, 250, L.heading, c.doc + 6, v["--text"], 650);
  out += rect(270, 280, 480, 70, v["--blue-light"], c.rc) + rect(270, 280, 4, 70, v["--blue"]) + text(c, 290, 321, L.callout, c.doc - 1, v["--text"]);
  out += rect(270, 380, 3, 40, v["--border"]) + text(c, 286, 406, L.quote, c.doc, v["--secondary"]);
  out += rect(270, 450, 480, 90, v["--surface"], c.rc, v["--border"]) + text(c, 290, 485, L.code, c.doc - 2, v["--text"], 400, c.mono) + text(c, 290, 515, "return theme;", c.doc - 2, v["--secondary"], 400, c.mono);
  return out;
}

function database(c: Ctx, L: PreviewLabels) {
  const v = c.v;
  let out = rect(0, 0, 800, 1000, v["--bg"]) + sidebar(c, L, 1000, 3);
  out += text(c, 270, 120, L.dbTitle, c.title * 0.85, v["--text"], c.titleWeight);
  L.views.forEach((view, i) => {
    if (!i) out += rect(266 + i * 110, 150, 100, 30, v["--hover"], c.rc);
    out += text(c, 280 + i * 110, 171, view, c.base, i ? v["--secondary"] : v["--text"], i ? 400 : 600);
  });
  out += rect(270, 200, 490, 1, v["--border"]);
  L.table.forEach((h, i) => (out += text(c, 280 + i * 165, 232, h, c.base - 1, v["--secondary"], 600)));
  [...L.rows, ...L.rows].slice(0, 6).forEach((row, r) => {
    out += rect(270, 248 + r * 44, 490, 1, v["--border"]);
    row.forEach((cell, i) => {
      out += i === 2 ? rect(280 + i * 165, 258 + r * 44, 90, 24, v["--blue-light"], 12) + text(c, 290 + i * 165, 275 + r * 44, cell, c.base - 2, v["--blue"], 500) : text(c, 280 + i * 165, 276 + r * 44, cell, c.base, v["--text"]);
    });
  });
  return out;
}

const SCENES = { components, home, document: documentScene, database } satisfies Record<PreviewScene, (c: Ctx, L: PreviewLabels) => string>;

// One scene, light left and dark right, with a small caption on each half.
export function themePreviewSvg(theme: ThemeFile, scene: PreviewScene, labels: PreviewLabels) {
  const halves = (["light", "dark"] as const).map((mode, i) => {
    const c = context(theme, mode);
    const caption = rect(640, 950, 140, 32, c.v["--surface"], 16, c.v["--border"]) + text(c, 660, 971, mode === "light" ? labels.light : labels.dark, 14, c.v["--secondary"], 600);
    return `<g transform="translate(${i * 800} 0)"><svg x="0" y="0" width="800" height="1000" viewBox="0 0 800 1000" overflow="hidden">${SCENES[scene](c, labels)}${caption}</svg></g>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${PREVIEW_SIZE.width}" height="${PREVIEW_SIZE.height}" viewBox="0 0 ${PREVIEW_SIZE.width} ${PREVIEW_SIZE.height}">${halves.join("")}</svg>`;
}
