"use client";
// Writing a mail (docs/specs/mail.md, part 3): a panel on wide screens, the
// whole screen on phones. From (account or one of its aliases), To/Cc/Bcc with suggestions from
// the workspace's people, addresses written to before and the contacts
// database (all in the browser), subject, plain-text body with the account's
// signature (above or below the quote; an HTML signature goes into an HTML
// part), text snippets and templates with "/" or the picker
// (./compose-helpers.tsx, loaded on first use) – their placeholders filled
// from the recipient's record in the contacts database (#1441),
// attachments (picker or drop, size checked), drafts saved to the account's
// Drafts folder while writing, "Mit KI schreiben/verbessern" where the
// administrators allow it. Sending waits the undo time (lib/mail-app/send-queue.ts).
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { loadView } from "../load-view";
import { Paperclip, PaperPlaneTilt, Sparkle, Trash, X, CaretDown, Notepad, ClockCountdown, BellSimpleZ } from "@phosphor-icons/react";
import { REMIND_CHOICES } from "@/lib/mail-app/organise";
import { MenuContent } from "../menu-sheet";
import { safeCollisionPadding } from "../safe-area";
import type { MailAddress, OutgoingAttachment, OutgoingMessage, ParsedMail } from "@/lib/mail/mime";
import { forwardAttachments, forwardHeader, forwardSubject, quoteText, replyRecipients, replySubject, replyThreading } from "@/lib/mail/mime";
import { addressedTo, senderAddress, senderOptions, type MailAccount, type MailSnippet } from "@/lib/mail-app/accounts";
import { autosaveGap, composeBody, htmlWithSignature, insertText, matchSnippets, ownText, slashQuery, withOwnText } from "@/lib/mail-app/compose";
import { fillPlaceholders, hasPlaceholders, oneLine } from "@/lib/mail-app/placeholders";
import { sanitizeMailHtml } from "@/lib/mail/sanitize";
import { completeToken, currentToken, formatAddressForField, parseAddressList, suggestAddresses, type Address } from "@/lib/mail-app/addresses";
import type { ListedEnvelope } from "@/lib/mail-app/inbox";
import { draftFields } from "@/lib/mail-app/draft";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { formatCombo } from "@/lib/keymap";
import { appleOS, currentOS } from "@/lib/device-os";
import { useLocale, useT } from "../i18n";
import { Select } from "../select";
import { dismissToast, showToast, showUndo } from "../toast";
import { Button, IconButton } from "../ui-kit";
import { mailErrorText, useMail, useMailContext } from "./use-mail";
import { mailAi, mailPlainText, useAiGate, type Tone } from "./mail-actions";
import type { ReplyKind } from "./mail-reader";
import type { ContactValues } from "./compose-helpers";
import { useBackLayer } from "../use-back-layer";
import { useDialogFocus } from "../dialog-focus";
import { useNextRow } from "../focus-after";

const SnippetSuggestions = lazy(() => loadView(() => import("./compose-helpers").then((m) => ({ default: m.SnippetSuggestions })), { quiet: true }));
const SnippetPicker = lazy(() => loadView(() => import("./compose-helpers").then((m) => ({ default: m.SnippetPicker }))));

// What the providers usually take; the server's own limit (SIZE) still applies.
export const ATTACHMENTS_MAX_BYTES = 20 * 1024 * 1024;

export type ComposeDraft = {
  key: string;
  accountId: string;
  // The address it goes out from, one of the account's (none: its own).
  from?: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  attachments: OutgoingAttachment[];
  inReplyTo?: string;
  references?: string[];
  // In the account it came to, whichever this one goes out from.
  answered: { account?: string; folder: string; uid: number } | null;
  // The copy in the Drafts folder.
  saved: { folder: string; uid: number } | null;
  // Taken back from sending while a copy of it still went there: where it is then.
  storing?: Promise<ComposeDraft["saved"]>;
  // Written before – taken back from sending, or in no folder: saved without
  // another change.
  unsaved?: boolean;
  showCc: boolean;
  // "Erinnern, wenn keine Antwort" after this many days (0: no).
  remindDays?: number;
};

let serial = 0;
const newKey = () => `c${Date.now().toString(36)}${(serial++).toString(36)}`;
const field = (list: MailAddress[]) => list.map((a) => formatAddressForField({ name: a.name ?? "", address: a.address })).join(", ");
export function blankDraft(account: MailAccount | null): ComposeDraft {
  return { key: newKey(), accountId: account?.id ?? "", to: "", cc: "", bcc: "", subject: "", body: composeBody("new", account), attachments: [], answered: null, saved: null, showCc: false };
}

type T = (de: string, en: string) => string;

// Reply, reply all or forward of a mail, in the account it came to.
export function replyDraft(kind: ReplyKind, mail: ParsedMail, envelope: ListedEnvelope, account: MailAccount | null, own: string[], t: T, locale: string, aiText?: string): ComposeDraft {
  // Goes to others: in the language's own clock, not in the person's.
  const date = (mail.date ?? new Date(envelope.date)).toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" });
  const sender = mail.from ? mail.from.name || mail.from.address : "";
  const text = mailPlainText(mail);
  const from = account ? addressedTo(account, mail) : undefined;
  if (kind === "forward") {
    const header = forwardHeader(mail, { title: t("Weitergeleitete Nachricht", "Forwarded message"), from: t("Von", "From"), date: t("Datum", "Date"), subject: t("Betreff", "Subject"), to: t("An", "To") });
    return {
      ...blankDraft(account),
      from,
      subject: forwardSubject(mail.subject),
      body: composeBody("forward", account, { quoted: `${header}\n${text}` }),
      attachments: forwardAttachments(mail),
    };
  }
  const recipients = replyRecipients(mail, own, kind === "replyAll");
  const threading = replyThreading(mail);
  const quote = quoteText(text, t(`Am ${date} schrieb ${sender}:`, `On ${date}, ${sender} wrote:`));
  return {
    ...blankDraft(account),
    from,
    to: field(recipients.to),
    cc: field(recipients.cc),
    showCc: recipients.cc.length > 0,
    subject: replySubject(mail.subject),
    body: composeBody("reply", account, { own: aiText, quoted: quote }),
    inReplyTo: threading.inReplyTo,
    references: threading.references,
    answered: { account: envelope.account, folder: envelope.folder, uid: envelope.uid },
  };
}

// A saved draft opened again (flowplan#1409): the whole message, in its
// account; the next save replaces it, sending or discarding removes it.
export function editDraft(mail: ParsedMail, envelope: ListedEnvelope, account: MailAccount | null): ComposeDraft {
  const html = (value: string) => mailPlainText({ ...mail, text: null, html: value });
  return { ...blankDraft(account), accountId: envelope.account, from: mail.from?.address, ...draftFields(mail, envelope, html) };
}

export function draftMessage(draft: ComposeDraft, account: MailAccount): { message: OutgoingMessage; invalid: string[]; recipients: number } {
  const to = parseAddressList(draft.to),
    cc = parseAddressList(draft.cc),
    bcc = parseAddressList(draft.bcc);
  const asMail = (list: Address[]) => list.map((a) => ({ name: a.name || undefined, address: a.address }));
  return {
    message: {
      from: { name: account.name || undefined, address: senderAddress(account, draft.from) },
      to: asMail(to.addresses),
      cc: asMail(cc.addresses),
      bcc: asMail(bcc.addresses),
      subject: draft.subject,
      text: draft.body,
      attachments: draft.attachments,
      inReplyTo: draft.inReplyTo,
      references: draft.references,
    },
    invalid: [...to.invalid, ...cc.invalid, ...bcc.invalid],
    recipients: to.addresses.length + cc.addresses.length + bcc.addresses.length,
  };
}

function AddressField({ label, value, onChange, autoFocus, contacts }: { label: string; value: string; onChange: (value: string) => void; autoFocus?: boolean; contacts: Address[] }) {
  const t = useT();
  const ctx = useMailContext();
  const { snapshot } = useMail();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const members = useMemo(() => ctx.members.filter((m) => m.email).map((m) => ({ name: m.name, address: m.email })), [ctx.members]);
  const token = currentToken(value);
  const suggestions = useMemo(
    () => (token.length >= 1 ? suggestAddresses(token, { members, recents: snapshot.recents, contacts, exclude: parseAddressList(value).addresses.map((a) => a.address), limit: 6 }) : []),
    [token, members, snapshot.recents, contacts, value],
  );
  const shown = open && suggestions.length > 0;
  const choose = (a: Address) => {
    onChange(completeToken(value, a));
    setOpen(false);
    setActive(0);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!shown) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((active + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((active - 1 + suggestions.length) % suggestions.length);
    } else if (e.key === "Enter" || e.key === "Tab") {
      if (suggestions[active]) {
        e.preventDefault();
        choose(suggestions[active]);
      }
    } else if (e.key === "Escape") {
      e.stopPropagation();
      setOpen(false);
    }
  };
  return (
    <div className="mail-compose-field mail-address-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={onKey}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        role="combobox"
        aria-expanded={shown}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={shown ? `${id}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="off"
        inputMode="email"
      />
      {shown && (
        <ul className="mail-suggestions" role="listbox" id={`${id}-list`} aria-label={t("Vorschläge", "Suggestions")}>
          {suggestions.map((s, i) => (
            <li
              key={s.address}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(s);
              }}
            >
              <span>{s.name || s.address}</span>
              {s.name && <span className="muted">{s.address}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MailCompose({
  initial,
  onClose,
  onLost,
  onReopen,
  onSend,
  onSchedule,
}: {
  initial: ComposeDraft;
  // Gone from the screen – closed, or another mail in its place – and its
  // text could not be stored.
  onLost: (draft: ComposeDraft, error: unknown) => void;
  // A discarded draft is wanted back; false when it cannot be opened now
  // (another mail is being written, Mail was left).
  onReopen: (draft: ComposeDraft) => boolean;
  // "Später senden …": the time is chosen by the caller (components/mail/organise-ui.tsx),
  // which calls `planned` once the mail waits for it.
  onSchedule?: (draft: ComposeDraft, message: OutgoingMessage, account: MailAccount, planned: () => void) => void;
  // Closed: sent, discarded or kept as a draft.
  onClose: () => void;
  // Queued for sending (the undo toast is the caller's). `storing`: a copy
  // of it is still going into "Entwürfe", and where it is then.
  onSend: (draft: ComposeDraft, message: OutgoingMessage, account: MailAccount, storing?: Promise<ComposeDraft["saved"]>) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const [draft, setDraft] = useState<ComposeDraft>(() => (initial.storing ? { ...initial, storing: undefined } : initial));
  const [error, setError] = useState("");
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiText, setAiText] = useState("");
  const [tone, setTone] = useState<Tone>("friendly");
  const [dragging, setDragging] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const changed = useRef(!!initial.unsaved);
  // Sent, planned or discarded: nothing to keep.
  const settled = useRef(false);
  const failure = useRef<unknown>(null);
  const savingRef = useRef<Promise<unknown>>(Promise.resolve());
  // On its way to "Entwürfe" now, and when it may go there again by itself.
  const storing = useRef(!!initial.storing);
  const againAt = useRef(0);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  // The next copy waits for the one still going up, and replaces it.
  useEffect(() => {
    if (!initial.storing) return;
    savingRef.current = initial.storing.then((saved) => {
      storing.current = false;
      // Its number means another mail in another account's folder.
      if (draftRef.current.accountId !== initial.accountId) return;
      draftRef.current = { ...draftRef.current, saved };
      setDraft((d) => ({ ...d, saved }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const account = runtime.account(draft.accountId) ?? snapshot.accounts[0] ?? null;
  const senders = useMemo(() => senderOptions(snapshot.accounts), [snapshot.accounts]);
  const from = account ? senderAddress(account, draft.from) : "";
  // Its account was removed meanwhile: in the next one's folder the copy's
  // number means another mail.
  const copyOf = (d: ComposeDraft) => (d.accountId === account?.id ? d.saved : null);
  const gate = useAiGate(`compose:${draft.key}`);
  const size = draft.attachments.reduce((n, a) => n + a.content.length, 0);
  const gap = autosaveGap(size);
  const update = (patch: Partial<ComposeDraft>) => {
    changed.current = true;
    // "Entwurf gespeichert" would stand there for too long before it is true again.
    if (gap) setSavedAt(null);
    setDraft((d) => ({ ...d, ...patch }));
  };

  // The contacts database's addresses (Mail settings), loaded with the helpers.
  const [contacts, setContacts] = useState<Address[]>([]);
  const [contactValues, setContactValues] = useState<ContactValues | null>(null);
  const contactsDatabase = snapshot.settings.contactsDatabase;
  useEffect(() => {
    if (!contactsDatabase) {
      setContactValues(null);
      return setContacts([]);
    }
    let live = true;
    void import("./compose-helpers")
      .then(async (m) => {
        const list = await m.loadContacts(contactsDatabase);
        const values = await m.loadContactValues(contactsDatabase, { locale: LOCALE_TAG, yes: t("ja", "yes"), no: t("nein", "no") });
        if (!live) return;
        setContacts(list);
        setContactValues(() => values);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactsDatabase]);
  // Placeholders of a snippet or template (lib/mail-app/placeholders.ts):
  // filled from the record of the one recipient when it is known; else
  // they stay in the text and are filled (or take their fallbacks) when
  // the mail is sent.
  const templated = useRef(false);
  const recipientValues = (to: string) => {
    const list = parseAddressList(to).addresses;
    return list.length === 1 && contactValues ? contactValues(list[0].address) : null;
  };
  const fillNow = (text: string) => {
    if (!hasPlaceholders(text)) return text;
    const values = recipientValues(draftRef.current.to);
    if (!values) {
      templated.current = true;
      return text;
    }
    return fillPlaceholders(text, values).text;
  };

  // Text snippets: "/name" in the text, or the picker.
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const bodyId = useId();
  const [slash, setSlash] = useState<{ start: number; query: string } | null>(null);
  const [slashActive, setSlashActive] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const snippets = snapshot.snippets;
  const slashItems = useMemo(() => (slash && snippets.length ? matchSnippets(snippets, slash.query) : []), [slash, snippets]);
  const caretAfter = useRef<number | null>(null);
  useEffect(() => {
    if (caretAfter.current === null || !bodyRef.current) return;
    bodyRef.current.focus();
    bodyRef.current.setSelectionRange(caretAfter.current, caretAfter.current);
    caretAfter.current = null;
  });
  const insertSnippet = (snippet: MailSnippet, from?: number) => {
    const area = bodyRef.current;
    const end = area ? area.selectionEnd : draft.body.length;
    const start = from ?? (area ? area.selectionStart : draft.body.length);
    const next = insertText(draft.body, start, end, fillNow(snippet.text));
    caretAfter.current = next.caret;
    setSlash(null);
    setPickerOpen(false);
    // A template also fills an empty subject.
    update(snippet.subject && !draft.subject.trim() ? { body: next.text, subject: oneLine(fillNow(snippet.subject)) } : { body: next.text });
  };
  const onBodyKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!slashItems.length || !slash) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSlashActive((slashActive + 1) % slashItems.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSlashActive((slashActive - 1 + slashItems.length) % slashItems.length);
    } else if ((e.key === "Enter" || e.key === "Tab") && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      insertSnippet(slashItems[slashActive] ?? slashItems[0], slash.start);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setSlash(null);
    }
  };

  // Saved into "Entwürfe" a few seconds after the last change.
  const saveDraft = () => {
    savingRef.current = savingRef.current.then(async () => {
      // Read when its turn comes: the save before it may have failed.
      const current = draftRef.current;
      const acc = runtime.account(current.accountId);
      if (!acc || !changed.current) return;
      changed.current = false;
      failure.current = null;
      storing.current = true;
      try {
        const saved = await runtime.saveDraft(acc.id, draftMessage(current, acc).message, current.saved);
        if (saved && draftRef.current.accountId === acc.id) {
          draftRef.current = { ...draftRef.current, saved };
          setDraft((d) => ({ ...d, saved }));
        }
        if (!gap || !changed.current) setSavedAt(Date.now());
      } catch (e) {
        changed.current = true;
        failure.current = e;
        setSavedAt(null);
      }
      storing.current = false;
      againAt.current = Date.now() + autosaveGap(current.attachments.reduce((n, a) => n + a.content.length, 0));
    });
    return savingRef.current;
  };
  useEffect(() => {
    if (!changed.current) return;
    let timer: ReturnType<typeof setTimeout>;
    const saveIn = (ms: number) => {
      timer = setTimeout(() => {
        const left = storing.current ? 4000 : gap ? againAt.current - Date.now() : 0;
        if (left > 0) saveIn(left);
        else void saveDraft();
      }, ms);
    };
    saveIn(4000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.to, draft.cc, draft.bcc, draft.subject, draft.body, draft.attachments, draft.accountId, draft.from]);
  // At once when the app goes to the background (the system may end it there
  // before the seconds are over) or the panel goes away.
  const saveNow = useRef(saveDraft);
  saveNow.current = saveDraft;
  useEffect(() => {
    const hidden = () => document.visibilityState === "hidden" && void saveNow.current();
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, []);
  // With large attachments the last words wait longer, and go up longer: the
  // browser asks before the page closes, also while they still go up after
  // the panel went away.
  const waits = useRef(false);
  waits.current = gap > 0;
  // However it leaves the screen (closed, another mail, another page, Mail
  // locked), it is stored now – or offered again where that fails.
  const lost = useRef(onLost);
  lost.current = onLost;
  const aiUndo = useRef<number | undefined>(undefined);
  useEffect(() => {
    const leaving = (event: BeforeUnloadEvent) => {
      if (settled.current || !waits.current || !(changed.current || storing.current)) return;
      void saveNow.current();
      event.preventDefault();
    };
    window.addEventListener("beforeunload", leaving);
    return () => {
      if (aiUndo.current !== undefined) dismissToast(aiUndo.current);
      void (settled.current ? savingRef.current : saveNow.current()).then(() => {
        window.removeEventListener("beforeunload", leaving);
        if (!settled.current && changed.current) lost.current(draftRef.current, failure.current);
      });
    };
  }, []);

  // Back keeps the draft and closes, as Escape does. On a phone the window is
  // a modal dialog, which back finds by itself.
  useBackLayer(!ctx.phone, onClose);
  // The focus goes into the panel; Escape keeps the draft and closes.
  useEffect(() => {
    if (!panel.current?.contains(document.activeElement)) panel.current?.querySelector<HTMLElement>("input, textarea")?.focus();
  }, []);
  // It goes back to where the mail was started, and on a phone, where the
  // window covers everything, it stays in here until then.
  useDialogFocus(panel, ctx.phone);
  const leaveAttachment = useNextRow(() => {
    const rows = panel.current?.querySelectorAll(".mail-compose-attachments button");
    return rows?.length ? rows : panel.current?.querySelectorAll(".mail-compose-attach");
  });

  const addFiles = async (list: FileList | File[]) => {
    const added: OutgoingAttachment[] = [];
    let total = size;
    for (const file of Array.from(list)) {
      total += file.size;
      if (total > ATTACHMENTS_MAX_BYTES) {
        setError(t("Anhänge zusammen höchstens 20 MB – manche Mailserver nehmen weniger.", "Attachments at most 20 MB together – some mail servers take less."));
        break;
      }
      added.push({ filename: file.name, contentType: file.type || "application/octet-stream", content: new Uint8Array(await file.arrayBuffer()) });
    }
    if (added.length) update({ attachments: [...draftRef.current.attachments, ...added] });
  };

  const send = (later = false) => {
    if (!account) return setError(t("Bitte zuerst ein Konto hinzufügen.", "Please add an account first."));
    // Placeholders still in the text: the recipient's values or the fallbacks.
    const values = templated.current ? recipientValues(draft.to) : null;
    const filled = templated.current ? { ...draft, subject: oneLine(fillPlaceholders(draft.subject, values).text), body: fillPlaceholders(draft.body, values).text } : draft;
    const built = draftMessage(filled, account);
    if (built.invalid.length) return setError(t(`Diese Adressen stimmen nicht: ${built.invalid.join(", ")}`, `These addresses are not valid: ${built.invalid.join(", ")}`));
    if (!built.recipients) return setError(t("Bitte mindestens einen Empfänger angeben.", "Please add at least one recipient."));
    setError("");
    // An HTML signature: an HTML part with it in place of its text.
    if (account.signatureHtml.trim()) {
      const html = htmlWithSignature(filled.body, account, sanitizeMailHtml(account.signatureHtml, { allowRemote: true }).html);
      if (html) built.message.html = html;
    }
    // Later: what is written goes into Drafts first (no autosave runs
    // after it), the copy that waits there replaces it.
    if (later && onSchedule) void saveDraft().then(() => onSchedule({ ...draftRef.current, saved: copyOf(draftRef.current) }, built.message, account, () => (settled.current = true)));
    else {
      // The mail is with the caller now, no draft any more.
      settled.current = true;
      const unsaved = changed.current;
      changed.current = false;
      onSend({ ...filled, saved: copyOf(filled), unsaved }, built.message, account, storing.current ? savingRef.current.then(() => copyOf(draftRef.current)) : undefined);
    }
  };

  const discard = async () => {
    const written = draftRef.current;
    settled.current = true;
    changed.current = false;
    onClose();
    if (account && (written !== initial || initial.saved || initial.unsaved))
      showUndo(t("Entwurf verworfen.", "Draft discarded."), async () => {
        if (onReopen({ ...written, key: newKey(), saved: null, unsaved: true })) return;
        await runtime.saveDraft(account.id, draftMessage(written, account).message, null).then(
          () => showToast({ text: t("Entwurf gespeichert", "Draft saved") }),
          (e) => ctx.notifyError(mailErrorText(e, t, ctx.boot)),
        );
      });
    // The copy an autosave under way is still writing goes, too.
    await savingRef.current;
    const saved = copyOf(draftRef.current);
    if (saved && account) await runtime.discardDraft(account.id, saved).catch(() => undefined);
  };

  const runAi = (mode: "compose" | "improve") =>
    gate.run(() => {
      setAiBusy(true);
      setError("");
      // Signature and quote never come from the answer. The quote goes along
      // for writing (what a reply is about); improving takes one's own text –
      // all of it where nothing of one's own stands above the quote.
      const own = ownText(draft.body).own;
      const all = mode === "improve" && !own.trim();
      const text = (mode === "compose" || all ? draft.body : own).slice(0, 40_000);
      void mailAi(mode === "compose" ? { action: "compose", instructions: aiText, text, tone } : { action: "improve", text, tone }, locale)
        .then((answer) => {
          const written = all ? answer.text : ownText(answer.text ?? "").own;
          // Not into a window closed meanwhile: its draft is stored.
          if (written && panel.current) {
            const before = draftRef.current.body;
            update({ body: all ? written : withOwnText(before, written) });
            aiUndo.current = showUndo(t("Text ersetzt.", "Text replaced."), () => update({ body: before }));
          }
          setAiOpen(false);
        })
        .catch((e) => setError((e as Error).message))
        .finally(() => setAiBusy(false));
    });

  const title = draft.subject.trim() || t("Neue Mail", "New mail");
  return (
    <div
      ref={panel}
      className={`mail-compose${ctx.phone ? " mail-compose-phone" : ""}${dragging ? " mail-compose-drop" : ""}`}
      role="dialog"
      aria-modal={ctx.phone || undefined}
      tabIndex={-1}
      aria-label={title}
      data-testid="mail-compose"
      data-takes-files
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          send();
        } else if (e.key === "Escape" && !e.defaultPrevented) {
          e.preventDefault();
          onClose();
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        void addFiles(e.dataTransfer.files);
      }}
    >
      <header className="mail-compose-head">
        <h2>{title}</h2>
        {savedAt && <span className="muted mail-compose-saved">{t("Entwurf gespeichert", "Draft saved")}</span>}
        <IconButton
          label={t("Schließen (Entwurf behalten)", "Close (keep draft)")}
          icon={<X size={18} />}
          onClick={onClose}
        />
      </header>
      <div className="mail-compose-fields">
        {account && (
          <div className="mail-compose-field">
            {senders.length > 1 ? (
              <>
                <label htmlFor={`${draft.key}-from`}>{t("Von", "From")}</label>
                <Select
                  id={`${draft.key}-from`}
                  value={`${account.id} ${from}`}
                  onChange={(e) => {
                    const next = senders.find((s) => s.value === e.target.value);
                    // Another account keeps its own draft; an alias stays in this one's.
                    if (next) update({ accountId: next.accountId, from: next.address, ...(next.accountId === draft.accountId ? {} : { saved: null }) });
                  }}
                >
                  {senders.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.text}
                    </option>
                  ))}
                </Select>
              </>
            ) : (
              <>
                <span className="mail-compose-label">{t("Von", "From")}</span>
                <span className="mail-compose-from">{account.name ? `${account.name} <${from}>` : from}</span>
              </>
            )}
          </div>
        )}
        <AddressField label={t("An", "To")} value={draft.to} onChange={(to) => update({ to })} autoFocus={!draft.to} contacts={contacts} />
        {!draft.showCc && (
          <button type="button" className="text-button mail-compose-cc-toggle" onClick={() => setDraft((d) => ({ ...d, showCc: true }))}>
            <CaretDown size={12} aria-hidden="true" /> {t("Cc und Bcc", "Cc and Bcc")}
          </button>
        )}
        {draft.showCc && (
          <>
            <AddressField label={t("Cc", "Cc")} value={draft.cc} onChange={(cc) => update({ cc })} contacts={contacts} />
            <AddressField label={t("Bcc", "Bcc")} value={draft.bcc} onChange={(bcc) => update({ bcc })} contacts={contacts} />
          </>
        )}
        <div className="mail-compose-field">
          <label htmlFor={`${draft.key}-subject`}>{t("Betreff", "Subject")}</label>
          <input id={`${draft.key}-subject`} value={draft.subject} onChange={(e) => update({ subject: e.target.value })} maxLength={998} />
        </div>
      </div>
      <textarea
        ref={bodyRef}
        className="mail-compose-body"
        aria-label={t("Text der Mail", "Text of the mail")}
        value={draft.body}
        onChange={(e) => {
          update({ body: e.target.value });
          setSlash(snippets.length ? slashQuery(e.target.value, e.target.selectionStart) : null);
          setSlashActive(0);
        }}
        onKeyDown={onBodyKey}
        onBlur={() => setTimeout(() => setSlash(null), 150)}
        aria-autocomplete={snippets.length ? "list" : undefined}
        aria-controls={slashItems.length ? `${bodyId}-snippets` : undefined}
        aria-activedescendant={slashItems.length ? `${bodyId}-snippets-${slashActive}` : undefined}
        autoFocus={!!draft.to}
        onFocus={(e) => {
          // A reply starts above the quote.
          if (draft.answered && e.currentTarget.selectionStart === e.currentTarget.value.length) e.currentTarget.setSelectionRange(0, 0);
        }}
      />
      {slash && slashItems.length > 0 && (
        <div className="mail-snippet-anchor">
          <Suspense fallback={null}>
            <SnippetSuggestions id={`${bodyId}-snippets`} items={slashItems} active={slashActive} onChoose={(s) => insertSnippet(s, slash.start)} />
          </Suspense>
        </div>
      )}
      {pickerOpen && (
        <Suspense fallback={null}>
          <SnippetPicker
            snippets={snippets}
            onChoose={(s) => insertSnippet(s)}
            onClose={() => {
              setPickerOpen(false);
              bodyRef.current?.focus();
            }}
          />
        </Suspense>
      )}
      {draft.attachments.length > 0 && (
        <ul className="mail-compose-attachments" aria-label={t("Anhänge", "Attachments")}>
          {draft.attachments.map((a, i) => (
            <li key={`${a.filename}-${i}`}>
              <Paperclip size={14} aria-hidden="true" />
              <span>{a.filename}</span>
              <IconButton size="sm" label={t(`${a.filename} entfernen`, `Remove ${a.filename}`)} icon={<X size={14} />} onClick={(e) => {
                leaveAttachment(e.currentTarget.closest("li"));
                update({ attachments: draft.attachments.filter((_, j) => j !== i) });
              }} />
            </li>
          ))}
        </ul>
      )}
      {aiOpen && (
        <div className="mail-compose-ai">
          <label>
            {t("Was soll die KI schreiben?", "What should the AI write?")}
            <textarea rows={2} value={aiText} onChange={(e) => setAiText(e.target.value)} placeholder={t("z. B. Termin am Freitag absagen, neuen vorschlagen", "e.g. cancel Friday's meeting, suggest a new one")} />
          </label>
          <div className="mail-actions-row">
            <Select className="control-sm" aria-label={t("Ton", "Tone")} value={tone} onChange={(e) => setTone(e.target.value as Tone)}>
              <option value="friendly">{t("Freundlich", "Friendly")}</option>
              <option value="short">{t("Kurz", "Short")}</option>
              <option value="formal">{t("Förmlich", "Formal")}</option>
            </Select>
            <Button size="sm" disabled={!draft.body.trim() || aiBusy} onClick={() => runAi("improve")}>
              {t("Text verbessern", "Improve text")}
            </Button>
            <Button size="sm" variant="primary" loading={aiBusy} disabled={!aiText.trim()} onClick={() => runAi("compose")}>
              {t("Schreiben", "Write")}
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p className="form-error mail-compose-error" role="alert">
          {error}
        </p>
      )}
      <footer className="mail-compose-foot">
        <Button variant="primary" icon={<PaperPlaneTilt size={16} />} shortcut={formatCombo("Mod+Enter", appleOS(currentOS()))} onClick={() => send()}>
          {t("Senden", "Send")}
        </Button>
        {onSchedule && (
          <Dropdown.Root>
            <Dropdown.Trigger asChild>
              <IconButton label={t("Weitere Sendeoptionen", "More send options")} icon={<CaretDown size={16} />} pressed={!!draft.remindDays} />
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown mail-menu" align="start" side="top" sideOffset={4}>
                <Dropdown.Item className="dropdown-item" onSelect={() => send(true)}>
                  <ClockCountdown />
                  {t("Später senden …", "Send later …")}
                </Dropdown.Item>
                <Dropdown.Separator className="dropdown-separator" />
                <Dropdown.Label className="dropdown-label">{t("Erinnern, wenn keine Antwort", "Remind if no answer")}</Dropdown.Label>
                <Dropdown.RadioGroup value={String(draft.remindDays ?? 0)} onValueChange={(value) => update({ remindDays: Number(value) })}>
                  {REMIND_CHOICES.map((days) => (
                    <Dropdown.RadioItem key={days} value={String(days)} className="dropdown-item">
                      <BellSimpleZ weight={(draft.remindDays ?? 0) === days ? "fill" : "regular"} />
                      {days === 0 ? t("Nicht erinnern", "Don't remind") : days === 1 ? t("Nach 1 Tag", "After 1 day") : t(`Nach ${days} Tagen`, `After ${days} days`)}
                    </Dropdown.RadioItem>
                  ))}
                </Dropdown.RadioGroup>
              </MenuContent>
            </Dropdown.Portal>
          </Dropdown.Root>
        )}
        {!!draft.remindDays && (
          <span className="muted mail-compose-remind">{draft.remindDays === 1 ? t("Erinnerung nach 1 Tag", "Reminder after 1 day") : t(`Erinnerung nach ${draft.remindDays} Tagen`, `Reminder after ${draft.remindDays} days`)}</span>
        )}
        <span className="mail-compose-tools">
          <IconButton className="mail-compose-attach" label={t("Dateien anhängen", "Attach files")} icon={<Paperclip size={18} />} onClick={() => files.current?.click()} />
          <IconButton
            label={t("Textbaustein einfügen", "Insert a text snippet")}
            pressed={pickerOpen}
            icon={<Notepad size={18} />}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setPickerOpen(!pickerOpen)}
          />
          {ctx.boot.ai && <IconButton label={t("Mit KI schreiben oder verbessern", "Write or improve with AI")} pressed={aiOpen} icon={<Sparkle size={18} />} onClick={() => setAiOpen(!aiOpen)} />}
          <span className="mail-reader-bar-gap" />
          <IconButton label={t("Entwurf verwerfen", "Discard draft")} icon={<Trash size={18} />} onClick={() => void discard()} />
        </span>
        <input
          ref={files}
          type="file"
          multiple
          hidden
          data-testid="mail-compose-files"
          onChange={(e) => {
            const list = e.target.files;
            if (list?.length) void addFiles(list).catch((err) => setError(mailErrorText(err, t)));
            e.target.value = "";
          }}
        />
      </footer>
      {gate.notice}
    </div>
  );
}
