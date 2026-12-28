// One option colour to choose, as a radio of a row of colours (a vocabulary's
// marks, a dashboard tile's look). Without a colour: the page with a line around.
import type { OptionColor } from "@/modules/shared/option-colors";

export function ColorSwatch({ color, name, checked, onChoose }: { color: OptionColor | undefined; name: string; checked: boolean; onChoose: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={name}
      title={name}
      className={`option-swatch size-6 cursor-pointer rounded-(--radius-sm) border-0 p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-checked:outline-2 aria-checked:outline-offset-2 aria-checked:outline-primary ${color ? `opt-${color}` : "bg-background shadow-inset-border"}`}
      onClick={onChoose}
    />
  );
}
