import { blockCore, type BlockId, type Text } from "./feature-block-graph";
import { FEATURE_MODULES, type FeatureModule } from "./feature-modules";

// The names of the building blocks (#836, lib/feature-block-graph.ts) in the
// interface's language, without the cards: the hint on every page
// (components/hidden-feature-hint.tsx), the settings start page and a
// person's line in Administration → Benutzer read them, and they must not
// pull components/feature-cards.tsx (media, motion, dialogs) or the
// cards' sentences (lib/feature-blocks.ts) along.
type T = (de: string, en: string) => string;
export const blockText = (t: T, text: Text) => t(text.de, text.en);
export const blockLabel = (t: T, id: BlockId) => blockText(t, blockCore(id).label);

// The name of every switchable block (lists elsewhere: the start page of
// the instance, a person's line in Administration → Benutzer).
export function moduleLabels(t: T): Record<FeatureModule, string> {
  return Object.fromEntries(FEATURE_MODULES.map((m) => [m, blockLabel(t, m)])) as Record<FeatureModule, string>;
}
