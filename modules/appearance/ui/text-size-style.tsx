// "Textgröße" (#857, modules/shared/text-size-pref.ts) as a style element: the factor
// of this person's text size on the root. Rendered on the server with the
// page (no jump after loading) and again when the choice changes; nothing
// for the default. Works in server and client components.
import { textSizeCss, type InterfaceType } from "@/modules/appearance/text-size-css";
import type { TextSize } from "@/modules/shared/text-size-pref";

export function TextSizeStyle({ size, type }: { size: TextSize | undefined; /** The sizes of the theme in use. */ type?: InterfaceType }) {
  const css = textSizeCss(size, type);
  if (!css) return null;
  return <style data-text-size="" dangerouslySetInnerHTML={{ __html: css }} />;
}
