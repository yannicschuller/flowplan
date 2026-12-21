// The AI switched off in Funktionen ("KI" under "Teilen & Erweitern", by the
// person, the workspace's owners or the administration; modules/instance/feature-modules.ts)
// hides everything AI (#1374) – in the settings too: the section "KI", the
// AI parts of "Speicher & KI" and "API & KI-Assistenten" (whose names lose
// the AI) and the feature assistant of "Funktionen". The panels leave the
// same parts out (useModuleShown("ai")); the list and the search use this.
// Administration sections stay: the instance's AI is set up there.
import type { SectionMeta, Text } from "./settings-sections";

// Sections that are AI only.
export const AI_ONLY_SECTIONS = ["ai"];
// AI entries (by anchor) of the other personal sections.
export const AI_ENTRIES = {
  usage: ["ai", "models"],
  api: ["mcp"],
  features: ["feature-assistant"],
} satisfies Record<string, string[]>;
// The names without the AI.
export const NO_AI_TITLES = {
  usage: { de: "Speicher", en: "Storage" },
  api: { de: "API", en: "API" },
} satisfies Record<string, Text>;
const NO_AI_DESCRIPTIONS = {
  usage: { de: "Wie viel Speicher du hast, was davon belegt ist und woher es kommt.", en: "How much storage you have, how much is used and where it comes from." },
  api: { de: "Persönliche API-Tokens.", en: "Personal API tokens." },
} satisfies Record<string, Text>;
const ownEntry = <Value>(table: Readonly<Record<string, Value>>, key: string): Value | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);

// The personal sections as they show with the AI off.
export function settingsWithoutAi<S extends SectionMeta>(sections: S[]): S[] {
  return sections
    .filter((s) => s.area !== "settings" || !AI_ONLY_SECTIONS.includes(s.id))
    .map((s) => {
      if (s.area !== "settings") return s;
      const drop = ownEntry<string[]>(AI_ENTRIES, s.id);
      const title = ownEntry<Text>(NO_AI_TITLES, s.id);
      if (!drop && !title) return s;
      const shown = { ...s };
      if (title) {
        shown.title = title;
        shown.description = ownEntry<Text>(NO_AI_DESCRIPTIONS, s.id) ?? s.description;
      }
      if (drop && s.entries) shown.entries = s.entries.filter((e) => !e.anchor || !drop.includes(e.anchor));
      return shown;
    });
}
