"use client";
// A page in the middle (#859): a large window over the page one is on, to
// read or change something quickly and go back to where one was – opened by
// "In der Mitte öffnen" (right-click on a page in an overview, a record, a
// search result) or, with the person's "Seiten öffnen: In der Mitte"
// (modules/database-model/page-open-pref.ts), by a click in overviews and the search. It shows
// the page as the split view's frame does (modules/app-shell/ui/split-pane.tsx: the
// editor, databases, boards, the page's head) – no renderer of its own, so
// changes save as there. The head has "Ganz öffnen" (the page itself, the
// window closes), "Daneben öffnen" (the split view, where there is room)
// and ×; Escape and a click beside the window close it, the focus goes
// back to where it was (modules/ui/ui/ui.tsx Modal). On phones it fills the
// screen. modules/app-shell/ui/use-center-page.ts keeps it in the address
// (?center=<id>) and closes it when the page underneath changes.
import type { ComponentProps } from "react";
import { ArrowsOut, SquareSplitHorizontal } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { SplitPane } from "./split-pane";

type PaneProps = Omit<ComponentProps<typeof SplitPane>, "variant" | "tabBar" | "onOpenMain">;

export function CenterPage({
  title,
  onClose,
  onOpenFull,
  onOpenBeside,
  onCloseAutoFocus,
  ...pane
}: PaneProps & {
  title: string;
  onClose: () => void;
  // The page itself in the main view; the window closes.
  onOpenFull: () => void;
  // The page in the split view's other frame (absent where there is no room).
  onOpenBeside?: () => void;
  // Where the focus goes after closing (default: where it was before).
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const t = useT();
  const name = title || t("Ohne Titel", "Untitled");
  return (
    <Modal sheet={false}
      open
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      title={name}
      wide
      className="center-page"
      actions={
        <>
          {onOpenBeside && (
            <button
              type="button"
              className="icon-button center-page-beside"
              aria-label={t("Daneben öffnen", "Open beside")}
              title={t("Daneben öffnen", "Open beside")}
              onClick={onOpenBeside}
            >
              <SquareSplitHorizontal size={17} />
            </button>
          )}
          <button
            type="button"
            className="icon-button center-page-full"
            aria-label={t("Ganz öffnen", "Open full")}
            title={t("Ganz öffnen", "Open full")}
            onClick={onOpenFull}
          >
            <ArrowsOut size={17} />
          </button>
        </>
      }
    >
      <SplitPane {...pane} variant="center" onOpenMain={onOpenFull} />
    </Modal>
  );
}
export default CenterPage;
