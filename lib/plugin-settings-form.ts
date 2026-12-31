// The settings form of a block extension (components/plugin-settings.tsx):
// a number stays the text that was typed until it is saved – "1." and an
// emptied field are steps of typing, not numbers. Empty: not set, so the
// extension's own default counts (lib/plugin-protocol.ts).
type Schema = Record<string, { type: "string" | "number" | "boolean" }>;
export function settingsToSave(schema: Schema, draft: Record<string, unknown>) {
  const out: Record<string, unknown> = { ...draft };
  for (const [key, { type }] of Object.entries(schema)) {
    if (type !== "number" || typeof out[key] !== "string") continue;
    const text = out[key].trim();
    if (text) out[key] = Number(text);
    else delete out[key];
  }
  return out;
}
