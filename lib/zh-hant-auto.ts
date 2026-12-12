// Whether browsers in Taiwan, Hong Kong and Macau get Traditional Chinese
// on their own (#1057). Until its catalogue is translated they stay on
// Simplified Chinese ("zh") – a mostly English interface would be worse –
// and zh-Hant is used only when someone picks it in the language menu.
// Once the catalogue is complete the detection switches itself on.
//
// Decided once per build: next.config.ts reads locales/zh-Hant.json with
// zhHantCatalogComplete and bakes the answer into FLOWPLAN_ZH_HANT_AUTO
// ("1" or ""), which Next.js replaces with a literal in the server's and
// the browser's code – no catalogue is read per request. Outside a Next.js
// build (unit tests, scripts) the variable is unset: detection stays on
// Simplified Chinese. No imports: next.config.ts loads this file.

// "Complete" leaves room for the texts of the newest changes, which reach
// translate.flowplan.org only after the next `npm run i18n` – so the
// detection does not flip back and forth with every new text.
export const ZH_HANT_AUTO_SHARE = 0.95;

export function zhHantCatalogComplete(catalog: Record<string, unknown>): boolean {
  const values = Object.values(catalog);
  if (!values.length) return false;
  const done = values.filter((value) => typeof value === "string" && value.trim() !== "").length;
  return done / values.length >= ZH_HANT_AUTO_SHARE;
}

// The build's answer (see above).
export const zhHantAutoDetect = () => process.env.FLOWPLAN_ZH_HANT_AUTO === "1";
