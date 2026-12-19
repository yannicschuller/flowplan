// The text menu's "Turn into" and "…" open the block menu of the block the
// selection is in (Notion's: the same menu as the block handle). The block
// controls (modules/documents/ui/document-block-controls.tsx) register an
// opener for their editor; the text menu (modules/documents/ui/text-menu.tsx)
// asks it. `format`: the text menu's rarer formatting, as a "Format" level.
import type { BlockMenuItem } from "@/modules/ui/ui/block-menu";

export type BlockMenuRequest = { view: "main" | "turn"; anchor: DOMRect; format?: BlockMenuItem[] };
type Opener = (request: BlockMenuRequest) => boolean;
const openers = new WeakMap<Element, Opener>();

export function registerBlockMenuOpener(dom: Element, opener: Opener) {
  openers.set(dom, opener);
  return () => {
    if (openers.get(dom) === opener) openers.delete(dom);
  };
}
// Whether a block menu opened.
export function requestBlockMenu(dom: Element, request: BlockMenuRequest) {
  return openers.get(dom)?.(request) ?? false;
}
