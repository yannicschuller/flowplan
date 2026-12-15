import type { JsonValue } from "@/modules/shared/json-value";
// In builds that enable Chinese, browsers in Taiwan, Hong Kong and Macau
// stay on Simplified Chinese until the Traditional catalogue is ready
// (#1057). An explicit choice of zh-Hant still takes precedence.
//
// vite.config.ts checks locales/zh-Hant.json once and defines the flag
// for both client and server. Outside Vite (tests and scripts) it is unset.

// "Complete" leaves room for the texts of the newest changes, which reach
// translate.flowplan.org only after the next `pnpm run i18n` – so the
// detection does not flip back and forth with every new text.
export const ZH_HANT_AUTO_SHARE = 0.95;

export function zhHantCatalogComplete(catalog: Record<string, JsonValue | undefined>): boolean {
  const values = Object.values(catalog);
  if (!values.length) return false;
  const done = values.filter((value) => typeof value === "string" && value.trim() !== "").length;
  return done / values.length >= ZH_HANT_AUTO_SHARE;
}

// The build's answer (see above).
export const zhHantAutoDetect = () => process.env.FLOWPLAN_ZH_HANT_AUTO === "1";
