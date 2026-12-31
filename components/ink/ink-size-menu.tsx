"use client";
// "Mehr" in the bars over what is selected among the ink (the lasso's
// selection, a picture, a shape), before delete: "Größe …" with width, height
// and rotation as numbers (#2026), what the handles change by dragging. What
// is stored is in lib/ink/size.ts.
import { useCallback, useRef, useState } from "react";
import { DotsThree } from "@phosphor-icons/react";
import type { InkItem } from "@/lib/ink/model";
import { inkSize, type InkSize } from "@/lib/ink/size";
import { useT } from "../i18n";
import { useMenuKeys } from "../menu-keys";
import { SizeDialog } from "../size-dialog";
import { useMenuPlacement } from "./menu-placement";

export function InkSizeMenu({ items, onSave, onOpen }: { items: InkItem[]; onSave: (to: InkSize) => void; onOpen?: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [sizing, setSizing] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { ref: menu, onKeyDown } = useMenuKeys<HTMLDivElement>({ open, close: () => setOpen(false), trigger: button });
  const place = useMenuPlacement();
  const menuRef = useCallback(
    (node: HTMLDivElement | null) => {
      menu.current = node;
      return place(node);
    },
    [menu, place],
  );
  // Where the keys act on the selection again: the sheet or the PDF's pages.
  // Not in a drawing block: there they are the text's while it has the focus.
  const back = () => {
    const at = button.current;
    if (!at || at.closest("[contenteditable=true]")) return;
    (at.closest<HTMLElement>(".notebook-sheet, .pdf-viewer-pages-area") ?? at).focus({ preventScroll: true });
  };
  return (
    <div className="ink-menu-anchor">
      <button
        ref={button}
        type="button"
        aria-label={t("Mehr", "More")}
        title={t("Mehr", "More")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          onOpen?.();
          setOpen(!open);
        }}
      >
        <DotsThree size={17} weight="bold" />
      </button>
      {open && (
        <div ref={menuRef} className="ink-menu notebook-menu" role="menu" aria-label={t("Mehr", "More")} onKeyDown={onKeyDown}>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setSizing(true);
            }}
          >
            {t("Größe …", "Size …")}
          </button>
        </div>
      )}
      {sizing && <SizeDialog {...inkSize(items)} unit="pt" onSave={onSave} onClose={() => setSizing(false)} returnFocus={back} />}
    </div>
  );
}
