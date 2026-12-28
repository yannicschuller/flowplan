"use client";
// Right click in the pages: the browser's own menu does not know the text
// there (the library paints it), so cut, copy, paste, comment, link and what
// belongs to a tracked change are Flowplan's. Shift + right click keeps the
// browser's.
import { useEffect, useRef, useState, type RefObject } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { ChatCircle, Check, ClipboardText, Copy, LinkSimple, Scissors, Trash, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { showNotice } from "@/modules/ui/ui/ui";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import type { Commands } from "./shell";
import { noteAt, removeNote } from "./notes";
import { inText, type DocView } from "./view";

export function PointerMenu({ view, stage, commands, run, comment, link }: { view: DocView; stage: RefObject<HTMLDivElement | null>; commands: Commands; run: (act: (view: DocView) => unknown, focus?: boolean) => void; comment: () => void; link: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [empty, setEmpty] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const show = (event: MouseEvent) => {
      if (event.shiftKey || !(event.target as Element).closest(".office-doc-view") || window.matchMedia("(pointer: coarse)").matches) return;
      event.preventDefault();
      anchor.current?.style.setProperty("left", `${event.clientX}px`);
      anchor.current?.style.setProperty("top", `${event.clientY}px`);
      setEmpty(view.core().state.selection.empty);
      setNote(noteAt(view.core()));
      setOpen(true);
    };
    el.addEventListener("contextmenu", show);
    return () => el.removeEventListener("contextmenu", show);
  }, [stage, view]);
  // The editor's own clipboard handling, as with the keys.
  const clipboard = (what: "cut" | "copy") =>
    run((v) => {
      v.core().view.focus();
      document.execCommand(what);
    });
  const paste = async () => {
    try {
      const data = new DataTransfer();
      const items = await navigator.clipboard.read();
      for (const item of items)
        for (const type of item.types) {
          const blob = await item.getType(type);
          if (type.startsWith("text/")) data.setData(type, await blob.text());
          else if (type.startsWith("image/")) data.items.add(new File([blob], "image.png", { type }));
        }
      run((v) => {
        v.core().view.focus();
        v.core().view.dom.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      });
    } catch {
      showNotice(t("Der Browser erlaubt das Einfügen hier nicht. Nimm die Tastenkombination.", "The browser does not allow pasting here. Use the keyboard shortcut."));
    }
  };
  const changed = !commands["track-changes-accept-selection"]?.disabled;
  return (
    <Dropdown.Root modal={false} open={open} onOpenChange={setOpen}>
      <Dropdown.Trigger asChild>
        <span ref={anchor} className="office-doc-pointer" aria-hidden />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent className="dropdown office-doc-dropdown" aria-label={t("Text", "Text")} align="start" sideOffset={2} collisionPadding={safeCollisionPadding()} onCloseAutoFocus={(event) => event.preventDefault()} onFocusOutside={(event) => inText(event.target) && event.preventDefault()}>
          <Dropdown.Item className="dropdown-item" disabled={empty} onSelect={() => clipboard("cut")}>
            <Scissors /> {t("Ausschneiden", "Cut")}
          </Dropdown.Item>
          <Dropdown.Item className="dropdown-item" disabled={empty} onSelect={() => clipboard("copy")}>
            <Copy /> {t("Kopieren", "Copy")}
          </Dropdown.Item>
          <Dropdown.Item className="dropdown-item" onSelect={() => void paste()}>
            <ClipboardText /> {t("Einfügen", "Paste")}
          </Dropdown.Item>
          <Dropdown.Separator className="office-doc-line" />
          <Dropdown.Item className="dropdown-item" disabled={empty} onSelect={comment}>
            <ChatCircle /> {t("Kommentieren", "Comment")}
          </Dropdown.Item>
          <Dropdown.Item className="dropdown-item" onSelect={() => setTimeout(link)}>
            <LinkSimple /> {t("Link", "Link")}
          </Dropdown.Item>
          {note && (
            <Dropdown.Item className="dropdown-item danger" onSelect={() => run((v) => removeNote(v, note))}>
              <Trash /> {t("Fußnote löschen", "Delete footnote")}
            </Dropdown.Item>
          )}
          {changed && (
            <>
              <Dropdown.Separator className="office-doc-line" />
              <Dropdown.Item className="dropdown-item" onSelect={() => run((v) => v.ui.toolbar.execute("track-changes-accept-selection"))}>
                <Check /> {t("Änderung annehmen", "Accept change")}
              </Dropdown.Item>
              <Dropdown.Item className="dropdown-item" onSelect={() => run((v) => v.ui.toolbar.execute("track-changes-reject-selection"))}>
                <X /> {t("Änderung ablehnen", "Reject change")}
              </Dropdown.Item>
            </>
          )}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
