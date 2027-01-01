"use client";
// "Mehr" in the bars over what is selected among the ink (the lasso's
// selection, a picture, a shape), before delete: "Größe …" with width, height
// and rotation as numbers (#2026), what the handles change by dragging. What
// is stored is in lib/ink/size.ts.
import { useRef, useState } from "react";
import { DotsThree } from "@phosphor-icons/react";
import type { InkItem } from "@/lib/ink/model";
import { inkSize, type InkSize } from "@/lib/ink/size";
import { useT } from "../i18n";
import { SizeDialog } from "../size-dialog";
import { InkMenu } from "./ink-menu";

export function InkSizeMenu({ items, onSave }: { items: InkItem[]; onSave: (to: InkSize) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [sizing, setSizing] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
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
        onClick={() => setOpen(!open)}
      >
        <DotsThree size={17} weight="bold" />
      </button>
      {open && (
        <InkMenu label={t("Mehr", "More")} className="notebook-menu" opener={button} close={() => setOpen(false)}>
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
        </InkMenu>
      )}
      {sizing && <SizeDialog {...inkSize(items)} unit="pt" onSave={onSave} onClose={() => setSizing(false)} returnFocus={back} />}
    </div>
  );
}
