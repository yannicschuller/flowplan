"use client";
// Writing a mail (docs/specs/mail.md, part 3): a panel on wide screens, the
// whole screen on phones. From (account), To/Cc/Bcc with suggestions from
// the workspace's people and addresses written to before (both in the
// browser), subject, plain-text body with the account's signature,
// attachments (picker or drop, size checked), drafts saved to the account's
// Drafts folder while writing, "Mit KI schreiben/verbessern" where the
// administrators allow it. Sending waits the undo time (modules/mail/mail-app/send-queue.ts).
import { useEffectEvent, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Paperclip, PaperPlaneTilt, Sparkle, Trash, X, CaretDown } from "@phosphor-icons/react";
import type { MailAddress, OutgoingAttachment, OutgoingMessage, ParsedMail } from "@/modules/mail/mime";
import { forwardAttachments, forwardHeader, forwardSubject, quoteText, replyRecipients, replySubject, replyThreading } from "@/modules/mail/mime";
import { accountLabel, type MailAccount } from "@/modules/mail/mail-app/accounts";
import { completeToken, currentToken, formatAddressForField, parseAddressList, suggestAddresses, type Address } from "@/modules/mail/mail-app/addresses";
import type { ListedEnvelope } from "@/modules/mail/mail-app/inbox";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { formatCombo } from "@/modules/ui/keymap";
import { appleOS, currentOS } from "@/modules/shared/device-os";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { Button, IconButton } from "@/modules/ui/ui/ui-kit";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { mailErrorText, useMail, useMailContext } from "./use-mail";
import { mailAi, mailPlainText, toneOf, useAiGate, type Tone } from "./mail-actions";
import { errorMessage } from "@/modules/platform/error-message";
import type { ReplyKind } from "./mail-reader";

// What the providers usually take; the server's own limit (SIZE) still applies.
export const ATTACHMENTS_MAX_BYTES = 20 * 1024 * 1024;

export type ComposeDraft = {
  key: string;
  accountId: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  attachments: OutgoingAttachment[];
  inReplyTo?: string;
  references?: string[];
  answered: { folder: string; uid: number } | null;
  // The copy in the Drafts folder.
  saved: { folder: string; uid: number } | null;
  showCc: boolean;
};

let serial = 0;
const newKey = () => `c${Date.now().toString(36)}${(serial++).toString(36)}`;
const field = (list: MailAddress[]) => list.map((a) => formatAddressForField({ name: a.name ?? "", address: a.address })).join(", ");
const withSignature = (body: string, account: MailAccount | null) => (account?.signature.trim() ? `${body}\n\n-- \n${account.signature.trim()}` : body);

export function blankDraft(account: MailAccount | null): ComposeDraft {
  return { key: newKey(), accountId: account?.id ?? "", to: "", cc: "", bcc: "", subject: "", body: withSignature("", account), attachments: [], answered: null, saved: null, showCc: false };
}

type T = (de: string, en: string) => string;

// Reply, reply all or forward of a mail, in the account it came to.
export function replyDraft(kind: ReplyKind, mail: ParsedMail, envelope: ListedEnvelope, account: MailAccount | null, own: string[], t: T, locale: string, aiText?: string): ComposeDraft {
  const date = (mail.date ?? new Date(envelope.date)).toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" });
  const sender = mail.from ? mail.from.name || mail.from.address : "";
  const text = mailPlainText(mail);
  if (kind === "forward") {
    const header = forwardHeader(mail, { title: t("Weitergeleitete Nachricht", "Forwarded message"), from: t("Von", "From"), date: t("Datum", "Date"), subject: t("Betreff", "Subject"), to: t("An", "To") });
    return {
      ...blankDraft(account),
      subject: forwardSubject(mail.subject),
      body: withSignature(`${header}\n${text}`, account).replace(/^\n+/, "\n"),
      attachments: forwardAttachments(mail),
    };
  }
  const recipients = replyRecipients(mail, own, kind === "replyAll");
  const threading = replyThreading(mail);
  const quote = quoteText(text, t(`Am ${date} schrieb ${sender}:`, `On ${date}, ${sender} wrote:`));
  return {
    ...blankDraft(account),
    to: field(recipients.to),
    cc: field(recipients.cc),
    showCc: recipients.cc.length > 0,
    subject: replySubject(mail.subject),
    body: `${aiText ? `${aiText.trim()}\n` : ""}${withSignature("", account)}${quote}`,
    inReplyTo: threading.inReplyTo,
    references: threading.references,
    answered: { folder: envelope.folder, uid: envelope.uid },
  };
}

export function draftMessage(draft: ComposeDraft, account: MailAccount) {
  const to = parseAddressList(draft.to),
    cc = parseAddressList(draft.cc),
    bcc = parseAddressList(draft.bcc);
  const asMail = (list: Address[]) => list.map((a) => ({ name: a.name || undefined, address: a.address }));
  const message: OutgoingMessage = {
    from: { name: account.name || undefined, address: account.email },
    to: asMail(to.addresses),
    cc: asMail(cc.addresses),
    bcc: asMail(bcc.addresses),
    subject: draft.subject,
    text: draft.body,
    attachments: draft.attachments,
    inReplyTo: draft.inReplyTo,
    references: draft.references,
  };
  return {
    message,
    invalid: [...to.invalid, ...cc.invalid, ...bcc.invalid],
    recipients: to.addresses.length + cc.addresses.length + bcc.addresses.length,
  };
}

function AddressField({ label, value, onChange, autoFocus }: { label: string; value: string; onChange: (value: string) => void; autoFocus?: boolean }) {
  const t = useT();
  const ctx = useMailContext();
  const { snapshot } = useMail();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const members = useMemo(() => ctx.members.filter((m) => m.email).map((m) => ({ name: m.name, address: m.email })), [ctx.members]);
  const token = currentToken(value);
  const suggestions = useMemo(
    () => (token.length >= 1 ? suggestAddresses(token, { members, recents: snapshot.recents, exclude: parseAddressList(value).addresses.map((a) => a.address), limit: 6 }) : []),
    [token, members, snapshot.recents, value],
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
        <div className="mail-suggestions" role="listbox" id={`${id}-list`} aria-label={t("Vorschläge", "Suggestions")}>
          {suggestions.map((s, i) => (
            <div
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
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function MailCompose({
  initial,
  onClose,
  onSend,
}: {
  initial: ComposeDraft;
  // Closed: sent, discarded or kept as a draft.
  onClose: () => void;
  // Queued for sending (the undo toast is the caller's).
  onSend: (draft: ComposeDraft, message: OutgoingMessage, account: MailAccount) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const [draft, setDraft] = useState<ComposeDraft>(initial);
  const [error, setError] = useState("");
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiText, setAiText] = useState("");
  const [tone, setTone] = useState<Tone>("friendly");
  const [dragging, setDragging] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const changed = useRef(false);
  const savingRef = useRef<Promise<unknown>>(Promise.resolve());
  // The latest draft for the saving below; every change goes through changeDraft.
  const draftRef = useRef(draft);
  const changeDraft = (change: (d: ComposeDraft) => ComposeDraft) => {
    const next = change(draftRef.current);
    draftRef.current = next;
    setDraft(next);
  };
  const account = runtime.account(draft.accountId) ?? snapshot.accounts[0] ?? null;
  const gate = useAiGate(`compose:${draft.key}`);
  const update = (patch: Partial<ComposeDraft>) => {
    changed.current = true;
    changeDraft((d) => ({ ...d, ...patch }));
  };
  const size = draft.attachments.reduce((n, a) => n + a.content.length, 0);

  // Saved into "Entwürfe" a few seconds after the last change.
  const saveDraft = () => {
    const current = draftRef.current;
    const acc = runtime.account(current.accountId);
    if (!acc || !changed.current) return savingRef.current;
    changed.current = false;
    savingRef.current = savingRef.current.then(async () => {
      try {
        const saved = await runtime.saveDraft(acc.id, draftMessage(current, acc).message, draftRef.current.saved);
        if (saved) {
          changeDraft((d) => ({ ...d, saved }));
          setSavedAt(Date.now());
        }
      } catch {
        changed.current = true;
      }
    });
    return savingRef.current;
  };
  const saveDraftNow = () => {
    saveDraft().catch((cause) => {
      console.warn("Mail: draft save failed", cause);
    });
  };
  const saveDraftLater = useEffectEvent(saveDraftNow);
  useSubscription(() => {
    if (!changed.current) return () => {};
    const timer = setTimeout(saveDraftLater, 4000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.to, draft.cc, draft.bcc, draft.subject, draft.body, draft.attachments, draft.accountId]);

  // The focus goes into the panel; Escape keeps the draft and closes.
  useLayoutSync(() => {
    if (!panel.current?.contains(document.activeElement)) panel.current?.querySelector<HTMLElement>("input, textarea")?.focus();
  }, []);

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

  const send = () => {
    if (!account) return setError(t("Bitte zuerst ein Konto hinzufügen.", "Please add an account first."));
    const built = draftMessage(draft, account);
    if (built.invalid.length) return setError(t(`Diese Adressen stimmen nicht: ${built.invalid.join(", ")}`, `These addresses are not valid: ${built.invalid.join(", ")}`));
    if (!built.recipients) return setError(t("Bitte mindestens einen Empfänger angeben.", "Please add at least one recipient."));
    onSend(draft, built.message, account);
  };

  const discard = async () => {
    const saved = draftRef.current.saved;
    onClose();
    if (saved && account) await runtime.discardDraft(account.id, saved).catch((cause) => {
        console.warn("Mail: draft discard failed", cause);
      });
  };

  const runAi = (mode: "compose" | "improve") =>
    gate.run(() => {
      setAiBusy(true);
      setError("");
      const text = draft.body.slice(0, 40_000);
      mailAi(mode === "compose" ? { action: "compose", instructions: aiText, text, tone } : { action: "improve", text, tone }, locale)
        .then((answer) => {
          if (answer.text) update({ body: answer.text });
          setAiOpen(false);
        })
        .catch((e) => setError(errorMessage(e) ?? ""))
        .finally(() => setAiBusy(false))
        .catch((cause) => {
          console.warn("Mail: AI answer failed", cause);
        });
    });

  const title = draft.subject.trim() || t("Neue Mail", "New mail");
  return (
    <div
      ref={panel}
      className={`mail-compose${ctx.phone ? " mail-compose-phone" : ""}${dragging ? " mail-compose-drop" : ""}`}
      role="dialog"
      aria-label={title}
      data-testid="mail-compose"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          send();
        } else if (e.key === "Escape" && !e.defaultPrevented) {
          e.preventDefault();
          saveDraftNow();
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
        if (!e.currentTarget.contains(e.relatedTarget instanceof Node ? e.relatedTarget : null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        addFiles(e.dataTransfer.files).catch((cause) => {
          console.warn("Mail: attaching dropped files failed", cause);
        });
      }}
    >
      <header className="mail-compose-head">
        <h2>{title}</h2>
        {savedAt && <span className="muted mail-compose-saved">{t("Entwurf gespeichert", "Draft saved")}</span>}
        <IconButton
          label={t("Schließen (Entwurf behalten)", "Close (keep draft)")}
          icon={<X size={18} />}
          onClick={() => {
            saveDraftNow();
            onClose();
          }}
        />
      </header>
      <div className="mail-compose-fields">
        {snapshot.accounts.length > 1 && (
          <div className="mail-compose-field">
            <label htmlFor={`${draft.key}-from`}>{t("Von", "From")}</label>
            <Select id={`${draft.key}-from`} value={account?.id ?? ""} onChange={(e) => update({ accountId: e.target.value, saved: null })}>
              {snapshot.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {accountLabel(a) === a.email ? a.email : `${accountLabel(a)} <${a.email}>`}
                </option>
              ))}
            </Select>
          </div>
        )}
        <AddressField label={t("An", "To")} value={draft.to} onChange={(to) => update({ to })} autoFocus={!draft.to} />
        {!draft.showCc && (
          <button type="button" className="text-button mail-compose-cc-toggle" onClick={() => changeDraft((d) => ({ ...d, showCc: true }))}>
            <CaretDown size={12} aria-hidden="true" /> {t("Cc und Bcc", "Cc and Bcc")}
          </button>
        )}
        {draft.showCc && (
          <>
            <AddressField label={t("Cc", "Cc")} value={draft.cc} onChange={(cc) => update({ cc })} />
            <AddressField label={t("Bcc", "Bcc")} value={draft.bcc} onChange={(bcc) => update({ bcc })} />
          </>
        )}
        <div className="mail-compose-field">
          <label htmlFor={`${draft.key}-subject`}>{t("Betreff", "Subject")}</label>
          <input id={`${draft.key}-subject`} value={draft.subject} onChange={(e) => update({ subject: e.target.value })} maxLength={998} />
        </div>
      </div>
      <textarea
        className="mail-compose-body"
        aria-label={t("Text der Mail", "Text of the mail")}
        value={draft.body}
        onChange={(e) => update({ body: e.target.value })}
        autoFocus={!!draft.to}
        onFocus={(e) => {
          // A reply starts above the quote.
          if (draft.answered && e.currentTarget.selectionStart === e.currentTarget.value.length) e.currentTarget.setSelectionRange(0, 0);
        }}
      />
      {draft.attachments.length > 0 && (
        <ul className="mail-compose-attachments" aria-label={t("Anhänge", "Attachments")}>
          {draft.attachments.map((a, i) => (
            <li key={`${a.filename}-${i}`}>
              <Paperclip size={14} aria-hidden="true" />
              <span>{a.filename}</span>
              <IconButton size="sm" label={t(`${a.filename} entfernen`, `Remove ${a.filename}`)} icon={<X size={14} />} onClick={() => update({ attachments: draft.attachments.filter((_, j) => j !== i) })} />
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
            <Select className="control-sm" aria-label={t("Ton", "Tone")} value={tone} onChange={(e) => setTone(toneOf(e.target.value) ?? tone)}>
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
        <p className="form-error text-danger text-md wrap-anywhere mail-compose-error" role="alert">
          {error}
        </p>
      )}
      <footer className="mail-compose-foot">
        <Button variant="primary" icon={<PaperPlaneTilt size={16} />} shortcut={formatCombo("Mod+Enter", appleOS(currentOS()))} onClick={send}>
          {t("Senden", "Send")}
        </Button>
        <IconButton label={t("Dateien anhängen", "Attach files")} icon={<Paperclip size={18} />} onClick={() => files.current?.click()} />
        {ctx.boot.ai && <IconButton label={t("Mit KI schreiben oder verbessern", "Write or improve with AI")} pressed={aiOpen} icon={<Sparkle size={18} />} onClick={() => setAiOpen(!aiOpen)} />}
        <span className="mail-reader-bar-gap" />
        <IconButton label={t("Entwurf verwerfen", "Discard draft")} icon={<Trash size={18} />} onClick={() => {
            discard().catch((cause) => {
              console.warn("Mail: draft discard failed", cause);
            });
          }} />
        <input
          ref={files}
          type="file"
          multiple
          hidden
          data-testid="mail-compose-files"
          onChange={(e) => {
            const list = e.target.files;
            if (list?.length) addFiles(list).catch((err) => setError(mailErrorText(err, t)));
            e.target.value = "";
          }}
        />
      </footer>
      {gate.notice}
    </div>
  );
}
