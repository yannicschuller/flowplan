// The sign-in pages' look of a branding (#1127, modules/publishing/branding.ts): its accent
// for the pages before signing in (buttons, links, focus and the panel on
// wide screens, derived for light and dark like a workspace's accent, so
// contrast stays at WCAG AA) and its background picture in the panel. Only
// on those pages (.auth-split): inside the app the workspace's look
// applies. Pure: no React, no database.
import { logoColors, themeVariables } from "@/modules/appearance/workspace-theme";

const ASSET = /^\/api\/branding\/[\w-]{1,64}\/background\?v=[0-9a-f]{1,64}$/;
const HEX = /^#[0-9a-f]{6}$/i;
const css = (vars: Record<string, string | undefined>) =>
  Object.entries(vars)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}:${String(v).replace(/[^\w\s#(),.%/-]/g, "")}`)
    .join(";");

export function signInCss(brand: { accent: string | null; background: string | null }) {
  const parts: string[] = [];
  if (brand.accent && HEX.test(brand.accent)) {
    const accent = brand.accent.toLowerCase();
    const logo = logoColors(accent);
    for (const mode of ["light", "dark"] as const) {
      const vars = themeVariables({ accent }, mode);
      // The panel in the accent's colours (the mark's gradient).
      vars["--auth-panel"] = mode === "light" ? `linear-gradient(160deg, ${logo.from}, ${logo.to})` : `linear-gradient(160deg, ${vars["--accent-strong"] ?? logo.from}, ${logo.to})`;
      parts.push(`${mode === "light" ? "" : 'html[data-theme="dark"] '}.auth-split{${css(vars)}}`);
    }
  }
  if (brand.background && ASSET.test(brand.background))
    parts.push(`.auth-split .auth-panel{background-image:linear-gradient(#0000004d,#00000080),url("${brand.background}");background-size:cover;background-position:center}`);
  return parts.join("\n");
}
