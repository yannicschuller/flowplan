"use client";
// The bar at the bottom of the message list while mails are selected on a
// phone (#1902): a long press on a row started it (components/mail/mail-
// view.tsx), like the cards of a database (components/database-phone.tsx).
// Move opens the folders as a sheet; More is the row's whole menu while one
// row is selected, for several what applies to all of them.
import { useLayoutEffect, useState } from "react";
import { ArrowRight, DotsThree, EnvelopeOpen, EnvelopeSimple, Trash, X } from "@phosphor-icons/react";
import { isUnread, type ThreadRow } from "@/lib/mail-app/inbox";
import { mailGroups, moveChoice } from "@/lib/mail-app/selection";
import { useT } from "../i18n";
import { ContextMenu, type ContextMenuItem } from "../context-menu";
import { showToast } from "../toast";
import { FolderIcon, folderName } from "./folder-icon";
import { mailErrorText, useMail, useMailContext } from "./use-mail";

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
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const [menu, setMenu] = useState<(At & { kind: "move" | "more" }) | null>(null);
  // A toast that is already there measures again and moves above the bar.
  useLayoutEffect(() => void window.dispatchEvent(new Event("resize")), []);
  const messages = rows.flatMap((r) => r.messages);
  const target = moveChoice(messages, snapshot.folders);
  const at = (from: HTMLElement): At => {
    const box = from.getBoundingClientRect();
    return { x: box.left, y: box.top, from };
  };
  const flag = (of: typeof messages, seen: boolean) => {
    onClear();
    void Promise.all(mailGroups(of).map((g) => runtime.setFlag(g.account, g.folder, g.uids, "\\Seen", seen))).catch((err) => ctx.notifyError(mailErrorText(err, t, ctx.boot)));
  };
  // As in a row's menu: read applies to every mail, unread to the newest one.
  const more: ContextMenuItem[] = [
    { icon: <EnvelopeOpen />, label: t("Als gelesen markieren", "Mark as read"), disabled: !messages.some(isUnread), run: () => flag(messages, true) },
    { icon: <EnvelopeSimple />, label: t("Als ungelesen markieren", "Mark as unread"), disabled: rows.every((r) => isUnread(r.latest)), run: () => flag(rows.map((r) => r.latest), false) },
  ];
  return (
    <>
      <div className="mail-select-bar" data-toast-above role="toolbar" aria-label={t("Ausgewählte Mails", "Selected mail")}>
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
              if (target) setMenu({ kind: "move", ...at(event.currentTarget) });
              else showToast({ text: t("Die Auswahl enthält Mails aus mehreren Konten. Verschieben geht nur innerhalb eines Kontos.", "The selection has mail from several accounts. Moving works only within one account.") });
            }}
          >
            <ArrowRight size={18} />
            <span>{t("Verschieben", "Move")}</span>
          </button>
          <button
            type="button"
            aria-haspopup="menu"
            onClick={(event) => {
              if (rows.length === 1) onRowMenu(rows[0], at(event.currentTarget));
              else setMenu({ kind: "more", ...at(event.currentTarget) });
            }}
          >
            <DotsThree size={18} weight="bold" />
            <span>{t("Mehr", "More")}</span>
          </button>
          <button type="button" className="danger" aria-label={final ? t("Endgültig löschen", "Delete permanently") : undefined} onClick={onRemove}>
            <Trash size={18} />
            <span>{t("Löschen", "Delete")}</span>
          </button>
        </div>
      </div>
      {menu && (
        <ContextMenu
          key={menu.kind}
          x={menu.x}
          y={menu.y}
          label={menu.kind === "move" ? t("Verschieben nach …", "Move to …") : t(`${rows.length} ausgewählt`, `${rows.length} selected`)}
          onClose={() => {
            setMenu(null);
            if (menu.from.isConnected) menu.from.focus({ preventScroll: true });
          }}
          items={menu.kind === "more" ? more : (target?.folders ?? []).map((f) => ({ icon: <FolderIcon use={f.use} />, label: folderName(f, t), run: () => onMove(f.path) }))}
        />
      )}
    </>
  );
}
