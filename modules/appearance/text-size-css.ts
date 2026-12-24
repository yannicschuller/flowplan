// The style sheet of a person's text size (modules/shared/text-size-pref.ts,
// rendered by ui/text-size-style.tsx).
import type { z } from "zod";
import { APP_TEXT_SCALE_MAX } from "@/modules/shared/app-text-scale";
import { TOUCH_PHONE_MEDIA } from "@/modules/ui/phone-media";
import { DEFAULT_TEXT_SIZE, INTERFACE_SCALES, TEXT_SCALES, textSizeOf } from "@/modules/shared/text-size-pref";
import { DEFAULT_TYPE_BASE, phoneTypeSteps, typeSteps } from "@/modules/shared/type-scale";

const PHONE_INTERFACE_MAX = 1.125;

// The sizes of the theme in use that differ from K-Note's own
// (modules/appearance/ui-theme.ts, tokens.type).
export type InterfaceType = { base?: number; sidebar?: number; section?: number };

function interfaceCss(factor: number, type: InterfaceType): string {
  if (factor === 1) return "";
  const base = type.base ?? DEFAULT_TYPE_BASE;
  const px = (n: number, by: number) => `${Math.round(n * by * 10) / 10}px`;
  const vars = (sizes: ReturnType<typeof typeSteps>, by: number) =>
    Object.entries(sizes)
      .map(([name, n]) => `--text-${name}:${px(n, by)}`)
      .join(";");
  // K-Note sets the titles of settings groups one step below its other
  // section titles.
  const section = type.section ?? 18;
  const beside = (by: number) =>
    `--text-menu-row:${px(base, by)};--body-text-size:${px(base, by)};--text-section-title:${px(section, by)};--section-title-size:${px(section - 2, by)};--sidebar-text-size:${px(type.sidebar ?? 14, by)}`;
  const phone = Math.min(factor, PHONE_INTERFACE_MAX);
  // Room for the larger names in the sidebar, as long as nobody dragged it to
  // a width of their own (modules/ui/ui/sidebar-resize.tsx, on the app itself).
  const sidebar = `--sidebar-width:clamp(225px,22vw,${Math.round(270 + (factor - 1) * 200)}px)`;
  const root = "html:root:root:root";
  // What lies on a whiteboard or in a notebook is part of the page and
  // looks the same to everybody (SVG, its texts in foreignObject).
  const content = `${root} foreignObject`;
  return (
    `@media screen{${root}{--ui-text-scale:${factor};${vars(typeSteps(base), factor)};${beside(factor)};${sidebar}}${content}{${vars(typeSteps(base), 1)}}}` +
    `@media screen and ${TOUCH_PHONE_MEDIA}{${root}{--ui-text-scale:${phone};${vars(phoneTypeSteps(base), phone)};${beside(phone)}}${content}{${vars(phoneTypeSteps(base), 1)}}}`
  );
}

// In the iPhone, iPad and Android app the system's text size multiplies the
// choice (--app-text-scale, modules/shared/app-text-scale.ts, #1570); both together stay
// within its 150 %, the largest the layout is made for.
// The style sheet of a choice: the factor on the root, more specific than
// app/globals.css (whose rules fall back to 1), and back to 1 for print.
// Empty for the default, so nothing at all changes. The value comes from
// the fixed table of modules/shared/text-size-pref.ts, never from input.
export function textSizeCss(value: z.JSONType | undefined, type: InterfaceType = {}): string {
  const size = textSizeOf(value);
  if (size === DEFAULT_TEXT_SIZE) return "";
  return `html:root:root:root{--text-scale:min(${APP_TEXT_SCALE_MAX},${TEXT_SCALES[size]} * var(--app-text-scale,1))}@media print{html:root:root:root{--text-scale:1}}${interfaceCss(INTERFACE_SCALES[size], type)}`;
}
