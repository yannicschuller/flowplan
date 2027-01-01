"use client";
// A mail's menu (components/mail/mail-menu.tsx has the entries). In the
// message list (right-click, a long press, the context menu key or Shift+F10):
// the reader's actions for that row without opening it first – a sheet on
// phones (components/context-menu.tsx), where a long press selects and "Mehr"
// of the selection's bar opens it. Read, flag, archive, delete and move apply
// to the whole row (a conversation's mails); open, reply, forward, handing to
// Flowplan and the .eml download to its newest mail, the one a click opens. On
// a row that is chosen together with others it is the choice's menu: what
// applies to several, for all of them. In the reader it is the "⋯" of its
// mail, without what the bar beside it has as buttons.
import type { ParsedMail } from "@/lib/mail/mime";
import { isUnread, type ListedEnvelope, type ThreadRow } from "@/lib/mail-app/inbox";
import { finalRemoval, mailGroups, moveChoice } from "@/lib/mail-app/selection";
import type { MovedMail } from "@/lib/mail-app/moved";
import { useT } from "../i18n";
import { ContextMenu } from "../context-menu";
import { downloadBlob } from "../ui";
import { confirmRemoval } from "./confirm-removal";
import { moving } from "./undo-move";
import type { MailLinkAction } from "./mail-actions";
import { mailMenu } from "./mail-menu";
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
  reader,
}: {
  // The "⋯" of the open mail.
  reader?: boolean;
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
  // Not in the reader, where the mail is open and answered from the bar.
  onOpen?: (e: ListedEnvelope) => void;
  onReply?: (kind: ReplyKind, mail: ParsedMail, envelope: ListedEnvelope) => void;
  onLink: (action: MailLinkAction, mail: ParsedMail, envelope: ListedEnvelope) => void;
  // The row leaves this folder (archived, deleted, moved).
  onLeaves: () => void;
}) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const e = row.latest;
  const label = chosen ? t(`${chosen.length} ausgewählt`, `${chosen.length} selected`) : e.subject || t("(ohne Betreff)", "(no subject)");
  const messages = chosen ? chosen.flatMap((r) => r.messages) : row.messages;
  const failed = (err: unknown) => ctx.notifyError(mailErrorText(err, t, ctx.boot));
  const act = (work: () => Promise<unknown>) => void work().catch(failed);
  const flagAll = (of: ListedEnvelope[], name: "\\Seen" | "\\Flagged", on: boolean) => act(() => Promise.all(mailGroups(of).map((g) => runtime.setFlag(g.account, g.folder, g.uids, name, on))));
  // The row leaves the folder, with "Rückgängig".
  const leave = (work: (account: string, folder: string, uids: number[]) => Promise<MovedMail | null>) => {
    onLeaves();
    act(() => moving(runtime, mailGroups(messages).map((g) => work(g.account, g.folder, g.uids)), t, failed));
  };
  // For good only after a question, as with the Delete key.
  const remove = async () => {
    if (await confirmRemoval(runtime, mailGroups(messages), t)) leave((account, folder, uids) => runtime.remove(account, folder, uids));
  };
  // The newest mail's content (parsed once, kept by the runtime).
  const withMail = (use: (mail: ParsedMail) => void) => act(() => runtime.message(e.account, e.folder, e.uid).then(use));
  const done = (run: () => void) => () => {
    onDone?.();
    run();
  };
  const archiveOf = (account: string) => runtime.folderOf(account, "archive")?.path;
  const inList = !reader;
  const one = !chosen;
  const read = { run: done(() => flagAll(messages, "\\Seen", true)), disabled: !messages.some(isUnread) };
  // Unread: the newest of each row.
  const unread = { run: done(() => flagAll(chosen ? chosen.map((r) => r.latest) : [e], "\\Seen", false)), disabled: !!chosen?.every((r) => isUnread(r.latest)), several: !!chosen };
  const items = mailMenu(t, {
    open: one && inList && onOpen ? done(() => onOpen(e)) : undefined,
    reply: one && inList && onReply ? done(() => withMail((mail) => onReply("reply", mail, e))) : undefined,
    read: chosen || row.unread > 0 ? read : undefined,
    unread: chosen || !row.unread ? unread : undefined,
    move: { folders: moveChoice(messages, snapshot.folders)?.folders ?? [], run: (path) => leave((account, folder, uids) => runtime.move(account, folder, uids, path)) },
    archive: inList && (chosen ? messages : [e]).every((m) => archiveOf(m.account) && archiveOf(m.account) !== m.folder) ? done(() => leave((account, folder, uids) => runtime.move(account, folder, uids, archiveOf(account)!))) : undefined,
    snooze: one && onSnooze ? done(() => onSnooze(row.messages.filter((m) => m.folder === e.folder && m.account === e.account))) : undefined,
    link: one ? (action) => done(() => withMail((mail) => onLink(action, mail, e)))() : undefined,
    replyAll: one && inList && onReply ? done(() => withMail((mail) => onReply("replyAll", mail, e))) : undefined,
    forward: one && inList && onReply ? done(() => withMail((mail) => onReply("forward", mail, e))) : undefined,
    flag: one && inList ? { on: row.flagged, run: done(() => flagAll(messages, "\\Flagged", !row.flagged)) } : undefined,
    eml: one
      ? done(() =>
          act(async () => {
            const raw = await runtime.raw(e.account, e.folder, e.uid);
            if (raw) downloadBlob(`${(e.subject || "mail").replace(/[^\p{L}\d ._-]+/gu, "").slice(0, 80) || "mail"}.eml`, new Blob([raw as BlobPart], { type: "message/rfc822" }));
          }),
        )
      : undefined,
    remove: inList ? { final: finalRemoval(messages, snapshot.folders), run: () => act(remove) } : undefined,
  });
  return <ContextMenu x={x} y={y} label={label} items={items} onClose={onClose} onlyOpener={!!chosen} />;
}
