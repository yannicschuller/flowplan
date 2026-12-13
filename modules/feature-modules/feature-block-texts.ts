import { blockCore, type BlockId, type Text } from "./feature-block-graph";
import { FEATURE_MODULES, type FeatureModule } from "@/modules/instance/feature-modules";

// The names of the building blocks (#836, modules/feature-modules/feature-block-graph.ts) in the
// interface's language, without the cards: the hint on every page
// (modules/feature-modules/ui/hidden-feature-hint.tsx), the settings start page and a
// person's line in Administration → Benutzer read them, and they must not
// pull modules/feature-modules/ui/feature-cards.tsx (media, motion, dialogs) or the
// cards' sentences (modules/feature-modules/feature-blocks.ts) along.
export function catalogValues<Key extends string, Value>(keys: readonly Key[], value: (key: Key) => Value) {
  const entries = Object.fromEntries<Value>(keys.map((key) => [key, value(key)]));
  const complete = (values: Record<string, Value>): values is Record<Key, Value> => keys.every((key) => Object.hasOwn(values, key));
  if (!complete(entries)) throw new Error("Incomplete feature catalogue");
  return entries;
}

type T = (de: string, en: string) => string;
export const blockText = (t: T, text: Text) => t(text.de, text.en);
export const blockLabel = (t: T, id: BlockId) => blockText(t, blockCore(id).label);

// The name of every switchable block (lists elsewhere: the start page of
// the instance, a person's line in Administration → Benutzer).
export function moduleLabels(t: T): Record<FeatureModule, string> {
  return catalogValues(FEATURE_MODULES, (m) => blockLabel(t, m));
}
