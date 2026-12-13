// The name of a tag or option colour (Settings → Tags, database options).
// Its own module, so a database does not load the tags settings for it.
import type { PageTagColor } from "@/modules/document-model/page-properties";

export function colorLabel(color: PageTagColor, t: (de: string, en: string) => string) {
  const labels = {
    gray: t("Grau", "Gray"),
    blue: t("Blau", "Blue"),
    green: t("Grün", "Green"),
    red: t("Rot", "Red"),
    yellow: t("Gelb", "Yellow"),
    orange: t("Orange", "Orange"),
    purple: t("Lila", "Purple"),
    pink: t("Rosa", "Pink"),
    teal: t("Türkis", "Teal"),
  } satisfies Record<PageTagColor, string>;
  return labels[color];
}
