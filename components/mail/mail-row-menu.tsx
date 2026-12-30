"use client";
// The context menu of a row in the message list (right-click, a long press,
// the context menu key or Shift+F10): the reader's actions for that row
// without opening it first – a sheet on phones (components/context-menu.tsx),
// where a long press selects and "Mehr" of the selection's bar opens it.
// Read, flag, archive, delete and move apply to the whole row (a
// conversation's mails); open, reply, forward, handing to Flowplan and the
// .eml download to its newest mail, the one a click opens. On a row that is
// chosen together with others it is the choice's menu: what applies to
// several, for all of them.
import { useState } from "react";
import {
  Archive,
  ArrowBendDoubleUpLeft,
  ArrowBendUpLeft,
  ArrowBendUpRight,
  CaretLeft,
  CheckSquare,
  ClockCountdown,
  Database,
  DownloadSimple,
  EnvelopeOpen,
  EnvelopeSimple,
  FileText,
  Flag,
  FolderSimple,
  Trash,
} from "@phosphor-icons/react";
import type { ParsedMail } from "@/lib/mail/mime";
import type { ListedEnvelope, ThreadRow } from "@/lib/mail-app/inbox";
import { mailGroups, moveChoice } from "@/lib/mail-app/selection";
import { isUnread } from "@/lib/mail-app/inbox";
import { useT } from "../i18n";
import { ContextMenu, type ContextMenuItem } from "../context-menu";
import { downloadBlob } from "../ui";
import { confirmRemoval } from "./confirm-removal";
import { FolderIcon, folderName } from "./folder-icon";
import { moving } from "./undo-move";
import type { MovedMail } from "@/lib/mail-app/moved";
import type { MailLinkAction } from "./mail-actions";
import type { ReplyKind } from "./mail-reader";
import { mailErrorText, useMail, useMailContext } from "./use-mail";

export function MailRowMenu({
  row,
  x,
  y,
  onClose,
  onOpen,
  onReply,
  onLink,
  onLeaves,
  onSnooze,
  onDone,
  chosen,
}: {
  // Every chosen row, when `row` is one of several.
  chosen?: ThreadRow[];
  // An action ran that does not take the row away (the phone's selection ends).
  onDone?: () => void;
  // "Zurückstellen …" for the whole row (components/mail/organise-ui.tsx).
  onSnooze?: (messages: ListedEnvelope[]) => void;
  row: ThreadRow;
  x: number;
  y: number;
  onClose: () => void;
  onOpen: (e: ListedEnvelope) => void;
  onReply: (kind: ReplyKind, mail: ParsedMail, envelope: ListedEnvelope) => void;
  onLink: (action: MailLinkAction, mail: ParsedMail, envelope: ListedEnvelope) => void;
  // The row leaves this folder (archived, deleted, moved).
  onLeaves: () => void;
}) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const [choosing, setChoosing] = useState(false);
  const e = row.latest;
  const label = chosen ? t(`${chosen.length} ausgewählt`, `${chosen.length} selected`) : e.subject || t("(ohne Betreff)", "(no subject)");
  const messages = chosen ? chosen.flatMap((r) => r.messages) : row.messages;
  const act = (work: () => Promise<unknown>) => void work().catch((err) => ctx.notifyError(mailErrorText(err, t, ctx.boot)));
  const each = (work: (account: string, folder: string, uids: number[]) => Promise<unknown>) => act(() => Promise.all(mailGroups(messages).map((g) => work(g.account, g.folder, g.uids))));
  // The row leaves the folder, with "Rückgängig".
  const leave = (work: (account: string, folder: string, uids: number[]) => Promise<MovedMail | null>) => {
    onLeaves();
    act(() => moving(runtime, mailGroups(messages).map((g) => work(g.account, g.folder, g.uids)), t, (err) => ctx.notifyError(mailErrorText(err, t, ctx.boot))));
  };
  // For good only after a question, as with the Delete key.
  const remove = async () => {
    if (await confirmRemoval(runtime, mailGroups(messages), t)) leave((account, folder, uids) => runtime.remove(account, folder, uids));
  };
  // The newest mail's content (parsed once, kept by the runtime).
  const withMail = (use: (mail: ParsedMail) => void) => act(() => runtime.message(e.account, e.folder, e.uid).then(use));
  const folders = chosen ? (moveChoice(messages, snapshot.folders)?.folders ?? []) : (snapshot.folders[e.account] ?? []).filter((f) => f.selectable && f.path !== e.folder);
  const archive = runtime.folderOf(e.account, "archive");
  const flagged = row.flagged;

  if (choosing)
    return (
      <ContextMenu
        key="move"
        x={x}
        y={y}
        label={t("Verschieben nach …", "Move to …")}
        onClose={onClose}
        items={[
          { icon: <CaretLeft />, label: t("Zurück", "Back"), keepOpen: true, run: () => setChoosing(false) },
          "separator",
          ...folders.map((f) => ({ icon: <FolderIcon use={f.use} />, label: folderName(f, t), run: () => leave((account, folder, uids) => runtime.move(account, folder, uids, f.path)) })),
        ]}
      />
    );

  if (chosen) {
    const archiveOf = (account: string) => runtime.folderOf(account, "archive");
    const archivable = messages.every((m) => archiveOf(m.account) && archiveOf(m.account)!.path !== m.folder);
    return (
      <ContextMenu
        key="chosen"
        x={x}
        y={y}
        label={label}
        onClose={onClose}
        items={[
          // Read applies to every mail, unread to the newest of each row, as in the phone's bar.
          { icon: <EnvelopeOpen />, label: t("Als gelesen markieren", "Mark as read"), disabled: !messages.some(isUnread), run: () => each((account, folder, uids) => runtime.setFlag(account, folder, uids, "\\Seen", true)) },
          {
            icon: <EnvelopeSimple />,
            label: t("Als ungelesen markieren", "Mark as unread"),
            disabled: chosen.every((r) => isUnread(r.latest)),
            run: () => act(() => Promise.all(mailGroups(chosen.map((r) => r.latest)).map((g) => runtime.setFlag(g.account, g.folder, g.uids, "\\Seen", false)))),
          },
          "separator",
          ...(folders.length > 0 ? [{ icon: <FolderSimple />, label: t("Verschieben nach …", "Move to …"), keepOpen: true, run: () => setChoosing(true) }] : []),
          ...(archivable ? [{ icon: <Archive />, label: t("Archivieren (E)", "Archive (E)"), run: () => leave((account, folder, uids) => runtime.move(account, folder, uids, archiveOf(account)!.path)) }] : []),
          { icon: <Trash />, label: t("Löschen (#)", "Delete (#)"), danger: true, run: () => act(remove) },
        ]}
      />
    );
  }

  const items: ContextMenuItem[] = [
    { icon: <EnvelopeOpen />, label: t("Öffnen", "Open"), run: () => onOpen(e) },
    "separator",
    { icon: <ArrowBendUpLeft />, label: t("Antworten (R)", "Reply (R)"), run: () => withMail((mail) => onReply("reply", mail, e)) },
    { icon: <ArrowBendDoubleUpLeft />, label: t("Allen antworten (A)", "Reply all (A)"), run: () => withMail((mail) => onReply("replyAll", mail, e)) },
    { icon: <ArrowBendUpRight />, label: t("Weiterleiten (F)", "Forward (F)"), run: () => withMail((mail) => onReply("forward", mail, e)) },
    "separator",
    row.unread > 0
      ? { icon: <EnvelopeOpen />, label: t("Als gelesen markieren", "Mark as read"), run: () => each((account, folder, uids) => runtime.setFlag(account, folder, uids, "\\Seen", true)) }
      : { icon: <EnvelopeSimple />, label: t("Als ungelesen markieren (U)", "Mark as unread (U)"), run: () => act(() => runtime.setFlag(e.account, e.folder, [e.uid], "\\Seen", false)) },
    {
      icon: <Flag weight={flagged ? "fill" : "regular"} />,
      label: flagged ? t("Markierung entfernen (S)", "Unflag (S)") : t("Markieren (S)", "Flag (S)"),
      run: () => each((account, folder, uids) => runtime.setFlag(account, folder, uids, "\\Flagged", !flagged)),
    },
    "separator",
    ...(folders.length > 0 ? [{ icon: <FolderSimple />, label: t("Verschieben nach …", "Move to …"), keepOpen: true, run: () => setChoosing(true) }] : []),
    ...(archive && archive.path !== e.folder ? [{ icon: <Archive />, label: t("Archivieren (E)", "Archive (E)"), run: () => leave((account, folder, uids) => runtime.move(account, folder, uids, archive.path)) }] : []),
    ...(onSnooze ? [{ icon: <ClockCountdown />, label: t("Zurückstellen …", "Snooze …"), run: () => onSnooze(row.messages.filter((m) => m.folder === e.folder && m.account === e.account)) }] : []),
    { icon: <Trash />, label: t("Löschen (#)", "Delete (#)"), danger: true, run: () => act(remove) },
    "separator",
    { icon: <CheckSquare />, label: t("Als Aufgabe …", "As a task …"), run: () => withMail((mail) => onLink("task", mail, e)) },
    { icon: <FileText />, label: t("Als Seite …", "As a page …"), run: () => withMail((mail) => onLink("page", mail, e)) },
    { icon: <Database />, label: t("Zu Datensatz …", "To a record …"), run: () => withMail((mail) => onLink("record", mail, e)) },
    { icon: <EnvelopeSimple />, label: t("In Seite einfügen …", "Insert into a page …"), run: () => withMail((mail) => onLink("card", mail, e)) },
    "separator",
    {
      icon: <DownloadSimple />,
      label: t("Als .eml herunterladen", "Download as .eml"),
      run: () =>
        act(async () => {
          const raw = await runtime.raw(e.account, e.folder, e.uid);
          if (raw) downloadBlob(`${(e.subject || "mail").replace(/[^\p{L}\d ._-]+/gu, "").slice(0, 80) || "mail"}.eml`, new Blob([raw as BlobPart], { type: "message/rfc822" }));
        }),
    },
  ];
  const shown = onDone
    ? items.map((item) =>
        item === "separator" || item.keepOpen || item.danger
          ? item
          : {
              ...item,
              run: () => {
                onDone();
                item.run();
              },
            },
      )
    : items;
  return <ContextMenu key="main" x={x} y={y} label={label} items={shown} onClose={onClose} />;
}
