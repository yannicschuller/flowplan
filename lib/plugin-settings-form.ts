// The settings form of a block extension (components/plugin-settings.tsx):
// an emptied number field (null, or text as it was typed) is not set, so the
// extension's own default counts (lib/plugin-protocol.ts).
type Schema = Record<string, { type: "string" | "number" | "boolean" }>;
export function settingsToSave(schema: Schema, draft: Record<string, unknown>) {
  const out: Record<string, unknown> = { ...draft };
  for (const [key, { type }] of Object.entries(schema)) {
    if (type !== "number" || (out[key] !== null && typeof out[key] !== "string")) continue;
    const text = String(out[key] ?? "").trim();
    if (text) out[key] = Number(text);
    else delete out[key];
  }
  return out;
}
