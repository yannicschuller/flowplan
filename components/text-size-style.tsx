// "Textgröße" (#857, lib/text-size-pref.ts) as a style element: the factor
// of this person's text size on the root. Rendered on the server with the
// page (no jump after loading) and again when the choice changes; nothing
// for the default. Works in server and client components.
import { textSizeCss, type TextSize } from "@/lib/text-size-pref";

export function TextSizeStyle({ size }: { size: TextSize | undefined }) {
  const css = textSizeCss(size);
  if (!css) return null;
  return <style data-text-size="" dangerouslySetInnerHTML={{ __html: css }} />;
}
