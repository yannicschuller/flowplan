// The look of a metric tile on a dashboard (#1809): an icon, a colour of
// the palette of tags and select options, no line with the source, and up
// to three rules that give the value another colour ("below 0 → red").
// All optional: a tile without `look` is drawn as before. Client-safe.
import { z } from "zod";
import { PAGE_TAG_COLORS, type PageTagColor } from "@/modules/shared/page-properties";
import { cleanTagIcon, MAX_TAG_ICON } from "./tag-look";

export const MAX_TILE_RULES = 3;
export const tileRuleOps = ["below", "from"] as const;

export const tileLookSchema = z.object({
  // An emoji or "icon:<Name>" of the icon library, as a tag's icon.
  icon: z.string().max(MAX_TAG_ICON).refine((icon) => cleanTagIcon(icon) !== null, "Als Symbol geht ein Emoji oder ein Symbol aus der Auswahl.").optional(),
  color: z.enum(PAGE_TAG_COLORS).optional(),
  hideSource: z.boolean().optional(),
  // "below": smaller than the value; "from": the value or more.
  rules: z.array(z.object({ op: z.enum(tileRuleOps), value: z.number().finite(), color: z.enum(PAGE_TAG_COLORS) })).max(MAX_TILE_RULES).optional(),
});
export type TileLook = z.infer<typeof tileLookSchema>;
export type TileRule = NonNullable<TileLook["rules"]>[number];

// Only what differs from the plain tile; undefined when nothing does.
export function compactLook(look: TileLook | undefined): TileLook | undefined {
  if (!look) return undefined;
  const icon = cleanTagIcon(look.icon ?? "");
  const clean: TileLook = {
    ...(icon && { icon }),
    ...(look.color && { color: look.color }),
    ...(look.hideSource && { hideSource: true }),
    ...(!!look.rules?.length && { rules: look.rules }),
  };
  return Object.keys(clean).length ? clean : undefined;
}

// The colour a value is shown in: the first rule that applies, else the
// tile's own. Without a value ("–") no rule applies.
export function tileColor(look: TileLook | undefined, value: number | null | undefined): PageTagColor | undefined {
  if (!look) return undefined;
  if (value !== null && value !== undefined)
    for (const rule of look.rules ?? []) if (rule.op === "below" ? value < rule.value : value >= rule.value) return rule.color;
  return look.color;
}
