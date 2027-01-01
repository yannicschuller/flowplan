"use client";
// A conversation open (docs/specs/mail.md "Conversations"): its mails oldest
// first, each folded to one line (sender, date, the start of the text) but
// the newest, the one opened and the unread ones; a click on a line opens
// that mail, a click on an open mail's sender folds it again. Each open mail
// is a MailReader with its own actions (reply, archive, delete, flag, move:
// that mail only; "Edit" on a saved draft, flowplan#1409) and its quoted
// text folded behind "…". Loaded when the
// first conversation of more than one mail opens (components/mail/mail-view.tsx).
import { useEffect, useMemo, useRef, useState } from "react";
import { CaretDown, CaretLeft } from "@phosphor-icons/react";
import type { ParsedMail } from "@/lib/mail/mime";
import { envelopeKey, isUnread, senderName, type ListedEnvelope, type ThreadRow } from "@/lib/mail-app/inbox";
import { formatDateTime } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useT } from "../i18n";
import { IconButton } from "../ui-kit";
import type { MailLinkAction } from "./mail-actions";
import { MailReader, type ReplyKind } from "./mail-reader";

export default function MailConversation({
  row,
  selected,
  onBack,
  onReply,
  onLink,
  onOpen,
  onClosed,
  onSnooze,
  editDraft,
}: {
  row: ThreadRow;
  // The mail of the address (#mail/…/<uid>): open and scrolled to.
  selected: ListedEnvelope;
  onBack?: () => void;
  onReply: (kind: ReplyKind, mail: ParsedMail, envelope: ListedEnvelope, draft?: string) => void;
  onLink: (action: MailLinkAction, mail: ParsedMail, envelope: ListedEnvelope) => void;
  // Another mail of the conversation becomes the one of the address.
  onOpen: (envelope: ListedEnvelope) => void;
  // The last mail of the conversation left the folder.
  onClosed: () => void;
  onSnooze?: (messages: ListedEnvelope[]) => void;
  // A saved draft of the conversation opens in the editor (its reader's
  // "Edit"); undefined for a mail that is not one.
  editDraft?: (envelope: ListedEnvelope) => (() => void) | undefined;
}) {
  const t = useT();
  const selectedKey = envelopeKey(selected);
  const [open, setOpen] = useState<Set<string>>(() => new Set([selectedKey, envelopeKey(row.latest), ...row.messages.filter(isUnread).map(envelopeKey)]));
  // Mails that left (archived, deleted, moved) before the list knows it.
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  const items = useRef(new Map<string, HTMLLIElement>());
  useEffect(() => {
    setOpen((current) => (current.has(selectedKey) ? current : new Set([...current, selectedKey])));
    if (row.messages.length > 1) items.current.get(selectedKey)?.scrollIntoView({ block: "nearest" });
  }, [selectedKey, row.messages.length]);
  const messages = useMemo(() => row.messages.filter((m) => !gone.has(envelopeKey(m))), [row.messages, gone]);
  const subject = row.messages[0].subject || row.latest.subject || t("(ohne Betreff)", "(no subject)");
  const toggle = (e: ListedEnvelope, on: boolean) =>
    setOpen((current) => {
      const next = new Set(current);
      if (on) next.add(envelopeKey(e));
      else next.delete(envelopeKey(e));
      return next;
    });

  return (
    <section className="mail-thread" aria-labelledby="mail-reader-subject">
      <header className="mail-thread-head">
        {onBack && <IconButton className="mail-reader-back" label={t("Zurück zur Liste", "Back to the list")} icon={<CaretLeft size={18} />} onClick={onBack} />}
        <h2 id="mail-reader-subject" tabIndex={-1}>
          {subject}
        </h2>
        <span className="muted mail-thread-count">{messages.length === 1 ? t("1 Mail", "1 mail") : t(`${messages.length} Mails`, `${messages.length} mails`)}</span>
      </header>
      <ol className="mail-thread-list" aria-label={t("Mails der Unterhaltung", "Mails of the conversation")}>
        {messages.map((m) => {
          const key = envelopeKey(m);
          const ref = (el: HTMLLIElement | null) => {
            if (el) items.current.set(key, el);
            else items.current.delete(key);
          };
          if (!open.has(key))
            return (
              <li key={key} ref={ref} className="mail-thread-item" data-unread={isUnread(m) ? "" : undefined}>
                <button
                  type="button"
                  className="mail-thread-line"
                  aria-expanded="false"
                  onClick={() => {
                    toggle(m, true);
                    onOpen(m);
                  }}
                >
                  <span className="mail-thread-from">{senderName(m) || t("(kein Absender)", "(no sender)")}</span>
                  <span className="mail-thread-snippet">{m.snippet}</span>
                  <time className="mail-thread-date" dateTime={new Date(m.date).toISOString()}>
                    {formatDateTime(new Date(m.date), LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" })}
                  </time>
                  <CaretDown size={14} aria-hidden="true" />
                </button>
              </li>
            );
          return (
            <li key={key} ref={ref} className="mail-thread-item mail-thread-item-open">
              <MailReader
                envelope={m}
                embedded
                focusOnLoad={key === selectedKey}
                onCollapse={() => toggle(m, false)}
                onReply={(kind, mail, draft) => onReply(kind, mail, m, draft)}
                onLink={(action, mail) => onLink(action, mail, m)}
                onSnooze={onSnooze}
                onEdit={editDraft?.(m)}
                onClosed={() => {
                  const left = messages.filter((x) => envelopeKey(x) !== key);
                  if (!left.length) return onClosed();
                  setGone((g) => new Set([...g, key]));
                  if (key === selectedKey) onOpen(left[left.length - 1]);
                }}
              />
            </li>
          );
        })}
      </ol>
    </section>
  );
}
