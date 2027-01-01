"use client";
// The bar at the bottom of the message list while mails are selected on a
// phone (#1902): a long press on a row started it (components/mail/mail-
// view.tsx), like the cards of a database (components/database-phone.tsx).
// Move opens the folders as a sheet; More is the row's whole menu, for
// several what applies to all of them (components/mail/mail-row-menu.tsx).
import { useLayoutEffect, useState } from "react";
import { ArrowRight, DotsThree, Trash, X } from "@phosphor-icons/react";
import type { ThreadRow } from "@/lib/mail-app/inbox";
import { moveChoice } from "@/lib/mail-app/selection";
import { useT } from "../i18n";
import { ContextMenu } from "../context-menu";
import { showToast } from "../toast";
import { useToolbarKeys } from "../toolbar-keys";
import { FolderIcon, folderName } from "./folder-icon";
import { removeText } from "./mail-menu";
import { useMail } from "./use-mail";

type At = { x: number; y: number; from: HTMLElement };

export function MailSelectBar({
  rows,
  final,
  onClear,
  onRemove,
  onMove,
  onRowMenu,
}: {
  rows: ThreadRow[];
  // Deleting them is for good (the trash is open, or there is none).
  final: boolean;
  onClear: () => void;
  onRemove: () => void;
  onMove: (folder: string) => void;
  onRowMenu: (row: ThreadRow, at: At) => void;
}) {
  const t = useT();
  const { snapshot } = useMail();
  const bar = useToolbarKeys<HTMLDivElement>();
  const [menu, setMenu] = useState<At | null>(null);
  // A toast that is already there measures again and moves above the bar.
  useLayoutEffect(() => void window.dispatchEvent(new Event("resize")), []);
  const messages = rows.flatMap((r) => r.messages);
  const target = moveChoice(messages, snapshot.folders);
  const at = (from: HTMLElement): At => {
    const box = from.getBoundingClientRect();
    return { x: box.left, y: box.top, from };
  };
  return (
    <>
      <div ref={bar} className="mail-select-bar" data-toast-above role="toolbar" aria-label={t("Ausgewählte Mails", "Selected mail")}>
        <div className="mail-select-head">
          <button type="button" className="icon-button" aria-label={t("Auswahl aufheben", "Clear selection")} onClick={onClear}>
            <X size={18} />
          </button>
          <span className="mail-chosen-count">{t(`${rows.length} ausgewählt`, `${rows.length} selected`)}</span>
        </div>
        <div className="mail-select-actions">
          <button
            type="button"
            aria-haspopup="menu"
            disabled={target?.folders.length === 0}
            onClick={(event) => {
              if (target) setMenu(at(event.currentTarget));
              else showToast({ text: t("Die Auswahl enthält Mails aus mehreren Konten. Verschieben geht nur innerhalb eines Kontos.", "The selection has mail from several accounts. Moving works only within one account.") });
            }}
          >
            <ArrowRight size={18} />
            <span>{t("Verschieben", "Move")}</span>
          </button>
          <button type="button" aria-haspopup="menu" onClick={(event) => onRowMenu(rows[0], at(event.currentTarget))}>
            <DotsThree size={18} weight="bold" />
            <span>{t("Mehr", "More")}</span>
          </button>
          <button type="button" className="danger" onClick={onRemove}>
            <Trash size={18} />
            <span>{removeText(t, final)}</span>
          </button>
        </div>
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={t("Verschieben nach …", "Move to …")}
          onlyOpener
          onClose={() => {
            setMenu(null);
            if (menu.from.isConnected) menu.from.focus({ preventScroll: true });
          }}
          items={(target?.folders ?? []).map((f) => ({ icon: <FolderIcon use={f.use} />, label: folderName(f, t), run: () => onMove(f.path) }))}
        />
      )}
    </>
  );
}
