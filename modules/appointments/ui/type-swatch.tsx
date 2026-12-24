// An appointment type's colour (modules/ui/ui/option-colors.css) beside its name.
import { isOptionColor, type OptionColor } from "@/modules/shared/option-colors";
import "@/modules/ui/ui/option-colors.css";

const SWATCHES = {
  gray: "option-swatch opt-gray",
  blue: "option-swatch opt-blue",
  green: "option-swatch opt-green",
  red: "option-swatch opt-red",
  yellow: "option-swatch opt-yellow",
  orange: "option-swatch opt-orange",
  purple: "option-swatch opt-purple",
  pink: "option-swatch opt-pink",
  teal: "option-swatch opt-teal",
} satisfies { [color in OptionColor]: string };

export function TypeSwatch({ color }: { color: string }) {
  return <span className={isOptionColor(color) ? SWATCHES[color] : SWATCHES.gray} aria-hidden />;
}
