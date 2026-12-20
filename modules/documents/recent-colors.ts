import { z } from "zod";
// The colours last applied from the text menu ("Recently used" over its
// colour panel), kept in this browser, newest first.
export type RecentColor = { kind: "text" | "background"; color: string };
export const MAX_RECENT_COLORS = 5;
const KEY = "flowplan.recent-text-colors";
const HEX = /^#[0-9a-f]{6}$/i;

const stored = z.array(z.object({ kind: z.enum(["text", "background"]), color: z.string().regex(HEX) }));

export function readRecentColors(): RecentColor[] {
  try {
    const parsed = stored.safeParse(JSON.parse(localStorage.getItem(KEY) || "[]"));
    return parsed.success ? parsed.data.slice(0, MAX_RECENT_COLORS) : [];
  } catch (error) {
    console.warn("Text menu: recently used colours unreadable.", error instanceof Error ? error.name : "unknown");
    return [];
  }
}

export function rememberColor(entry: RecentColor, current = readRecentColors()): RecentColor[] {
  const next = [entry, ...current.filter((other) => other.kind !== entry.kind || other.color.toLowerCase() !== entry.color.toLowerCase())].slice(0, MAX_RECENT_COLORS);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch (error) {
    console.warn("Text menu: recently used colours not stored.", error instanceof Error ? error.name : "unknown");
  }
  return next;
}

// The block colour last applied from the block menu ("Last used" over its
// colour list): a colour name ("red", "red-background") or null for
// Default; undefined while none was applied in this browser.
const BLOCK_KEY = "flowplan.last-block-color";
const BLOCK_COLOR = /^(?:gray|brown|orange|yellow|green|blue|purple|pink|red)(?:-background)?$/;

export function lastBlockColor(): string | null | undefined {
  try {
    const value = localStorage.getItem(BLOCK_KEY);
    if (value === null) return undefined;
    if (value === "default") return null;
    return BLOCK_COLOR.test(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function rememberBlockColor(value: string | null) {
  if (value !== null && !BLOCK_COLOR.test(value)) return;
  try {
    localStorage.setItem(BLOCK_KEY, value ?? "default");
  } catch (error) {
    console.warn("Block menu: last colour not stored.", error instanceof Error ? error.name : "unknown");
  }
}
