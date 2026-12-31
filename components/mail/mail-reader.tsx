"use client";
// One mail open (docs/specs/mail.md, part 3). HTML mail goes through
// sanitizeMailHtml (DOMPurify, lib/mail/sanitize.ts) and is shown in a
// sandboxed frame (no scripts, no same origin) whose own Content Security
// Policy allows only the mail's embedded pictures – remote ones after "Bilder
// laden" (once, or always for the sender). Plain text gets its links. The
// actions: reply, reply all, forward, archive, delete, flag, unread, move,
// and handing the mail to Flowplan (task, page, record, reference) and to
// the AI, both only on a click.
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { loadView } from "../load-view";
import {
  Archive,
  ArrowBendDoubleUpLeft,
  ArrowBendUpLeft,
  ArrowBendUpRight,
  CaretLeft,
  CaretUp,
  ClockCountdown,
  DotsThree,
  DownloadSimple,
  EnvelopeOpen,
  EnvelopeSimple,
  Flag,
  FolderSimple,
  ImageBroken,
  Paperclip,
  PencilSimple,
  Trash,
} from "@phosphor-icons/react";
import { sanitizeMailHtml } from "@/lib/mail/sanitize";
import type { OmittedAttachment, ParsedAttachment, ParsedMail } from "@/lib/mail/mime";
import { frameDocument, linkify } from "@/lib/mail-app/content";
import { htmlWithoutQuote, splitQuote } from "@/lib/mail-app/quotes";
import { attachmentView } from "@/lib/mail-app/attachment-view";
import { isFlagged, isUnread, type ListedEnvelope } from "@/lib/mail-app/inbox";
import { allowSender, remoteAllowed } from "@/lib/mail-app/prefs";
import { accountLabel } from "@/lib/mail-app/accounts";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useLocale, useT } from "../i18n";
import { useLocalFileViewer } from "../local-file-viewer";
import { MenuContent, MenuSubContent } from "../menu-sheet";
import { safeCollisionPadding } from "../safe-area";
import { downloadBlob } from "../ui";
import { Button, EmptyState, IconButton } from "../ui-kit";
import { confirmRemoval } from "./confirm-removal";
import { FolderIcon, folderName } from "./folder-icon";
import { moving } from "./undo-move";
import type { MovedMail } from "@/lib/mail-app/moved";
import { mailErrorText, useMail, useMailContext } from "./use-mail";
import { MailLinkMenuItems, MailAiBar, type MailLinkAction } from "./mail-actions";

export type ReplyKind = "reply" | "replyAll" | "forward";

// "Abmelden" and invitations (components/mail/mail-extras.tsx), loaded with
// the first mail that has one.
const MailExtras = lazy(() => loadView(() => import("./mail-extras"), { quiet: true }));
const mayHaveExtras = (mail: ParsedMail) =>
  mail.headers.some((h) => h.key.toLowerCase() === "list-unsubscribe") || mail.attachments.some((a) => /^text\/calendar\b/i.test(a.mimeType) || /\.ics$/i.test(a.filename ?? ""));

const formatBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const who = (a: { name?: string; address: string } | null | undefined) => (a ? (a.name ? `${a.name} <${a.address}>` : a.address) : "");

function base64(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// The app's colours for the frame's text, background and links.
function frameColors() {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return { text: read("--text", "#222"), background: read("--bg", "#fff"), link: read("--blue", "#2563eb") };
}

export function MailReader({
  envelope,
  onBack,
  onReply,
  onLink,
  onClosed,
  embedded,
  onCollapse,
  focusOnLoad = true,
  onSnooze,
  onEdit,
}: {
  envelope: ListedEnvelope;
  // One mail of a conversation (./mail-thread.tsx): the sender as its
  // heading (a click folds it), quoted text folded behind "…".
  embedded?: boolean;
  onCollapse?: () => void;
  focusOnLoad?: boolean;
  // "Zurückstellen …" (components/mail/organise-ui.tsx).
  onSnooze?: (messages: ListedEnvelope[]) => void;
  // Back to the list, where list and reader take turns (phones and a
  // narrow main area: app/mail.css .mail-reader-back).
  onBack?: () => void;
  // `draft`: the AI's reply text to start with.
  onReply: (kind: ReplyKind, mail: ParsedMail, draft?: string) => void;
  onLink: (action: MailLinkAction, mail: ParsedMail) => void;
  // The mail left this folder (archived, deleted, moved).
  onClosed: () => void;
  // A saved draft (flowplan#1409): continue writing it in the editor.
  onEdit?: (mail: ParsedMail) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const [mail, setMail] = useState<ParsedMail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loadOnce, setLoadOnce] = useState(false);
  const [quoteShown, setQuoteShown] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const ownId = useId();
  const headingId = embedded ? ownId : "mail-reader-subject";
  const { account, folder, uid } = envelope;
  const accountInfo = runtime.account(account);
  const sender = envelope.from[0]?.address ?? mail?.from?.address ?? "";

  useEffect(() => {
    let live = true;
    setMail(null);
    setError(null);
    setLoadOnce(false);
    runtime
      .message(account, folder, uid)
      .then((parsed) => {
        if (!live) return;
        setMail(parsed);
        if (focusOnLoad) requestAnimationFrame(() => heading.current?.focus({ preventScroll: !embedded }));
      })
      .catch((e) => live && setError(e));
    return () => {
      live = false;
    };
  }, [runtime, account, folder, uid]);

  // Open = read (Settings → Mail), once the content is there.
  useEffect(() => {
    if (mail && snapshot.settings.markReadOnOpen && isUnread(envelope)) void runtime.setFlag(account, folder, [uid], "\\Seen", true).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mail]);

  const allowRemote = remoteAllowed(snapshot.settings, sender, loadOnce);
  const body = useMemo(() => {
    if (!mail?.html) return null;
    // Embedded pictures (cid:) as data: URLs – the sandboxed frame has an
    // opaque origin and could not read this page's blob: URLs.
    const blobs: string[] = [];
    const cidMap: Record<string, string> = {};
    const dataUrls = new Map<string, string>();
    for (const part of mail.attachments) {
      if (!part.contentId || !part.mimeType.startsWith("image/") || part.content.length > 5 * 1024 * 1024) continue;
      const url = URL.createObjectURL(new Blob([part.content as BlobPart], { type: part.mimeType }));
      blobs.push(url);
      cidMap[part.contentId] = url;
      dataUrls.set(url, `data:${part.mimeType.replace(/[^a-z0-9.+/-]/gi, "")};base64,${base64(part.content)}`);
    }
    const result = sanitizeMailHtml(mail.html, { allowRemote, cidMap });
    let html = result.html;
    for (const [blob, data] of dataUrls) html = html.split(blob).join(data);
    for (const url of blobs) URL.revokeObjectURL(url);
    // In a conversation the trailing quote waits behind "…".
    const folded = embedded && !quoteShown ? htmlWithoutQuote(html) : null;
    return { doc: frameDocument(folded ?? html, { allowRemote, dark: ctx.dark, colors: frameColors() }), blocked: result.blockedRemote, folded: folded !== null };
  }, [mail, allowRemote, ctx.dark, embedded, quoteShown]);
  const text = useMemo(() => {
    const full = mail?.text ?? "";
    if (!embedded || quoteShown) return { shown: full, folded: false };
    const parts = splitQuote(full);
    return { shown: parts.quote ? parts.body : full, folded: !!parts.quote };
  }, [mail, embedded, quoteShown]);
  const quoteToggle = (body?.folded || text.folded || quoteShown) && embedded && (
    <button
      type="button"
      className="mail-quote-toggle"
      aria-expanded={quoteShown}
      aria-label={quoteShown ? t("Zitierten Text ausblenden", "Hide quoted text") : t("Zitierten Text zeigen", "Show quoted text")}
      title={quoteShown ? t("Zitierten Text ausblenden", "Hide quoted text") : t("Zitierten Text zeigen", "Show quoted text")}
      onClick={() => setQuoteShown(!quoteShown)}
    >
      …
    </button>
  );

  const files = (mail?.attachments ?? []).filter((a) => !(a.related && a.contentId) || a.disposition === "attachment");
  const date = mail?.date ?? new Date(envelope.date);
  const dateText = date.toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" });
  const flagged = isFlagged(envelope);
  const folders = snapshot.folders[account] ?? [];
  const archive = runtime.folderOf(account, "archive");
  const act = (work: () => Promise<unknown>, closes = false) => {
    if (closes) onClosed();
    void work().catch((e) => ctx.notifyError(mailErrorText(e, t, ctx.boot)));
  };

  // The mail leaves this folder, with "Rückgängig".
  const leave = (work: () => Promise<MovedMail | null>) => act(() => moving(runtime, [work()], t, (e) => ctx.notifyError(mailErrorText(e, t, ctx.boot))), true);

  // For good only after a question, as with the Delete key.
  const remove = async () => {
    if (await confirmRemoval(runtime, [{ account, folder, uids: [uid] }], t)) leave(() => runtime.remove(account, folder, [uid]));
  };

  const meta = (
    <dl className="mail-reader-meta">
      {!embedded && (
        <>
          <dt>{t("Von", "From")}</dt>
          <dd>{who(mail?.from ?? envelope.from[0])}</dd>
        </>
      )}
      {(mail?.to.length ?? envelope.to.length) > 0 && (
        <>
          <dt>{t("An", "To")}</dt>
          <dd>{(mail?.to ?? envelope.to).map(who).join(", ")}</dd>
        </>
      )}
      {(mail?.cc.length ?? 0) > 0 && (
        <>
          <dt>{t("Cc", "Cc")}</dt>
          <dd>{mail!.cc.map(who).join(", ")}</dd>
        </>
      )}
      <dt>{t("Datum", "Date")}</dt>
      <dd>
        <time dateTime={date.toISOString()}>{dateText}</time>
        {snapshot.accounts.length > 1 && accountInfo && <span className="mail-reader-account"> · {accountLabel(accountInfo)}</span>}
      </dd>
    </dl>
  );
  let head: ReactNode;
  if (embedded)
    head = (
      <header className="mail-reader-head mail-thread-head-open">
        <h3 id={headingId} ref={heading} tabIndex={-1}>
          <button type="button" className="mail-thread-sender" aria-expanded="true" onClick={onCollapse} title={t("Zuklappen", "Collapse")}>
            <span>{who(mail?.from ?? envelope.from[0])}</span>
            <CaretUp size={14} aria-hidden="true" />
          </button>
        </h3>
        {meta}
      </header>
    );
  else
    head = (
      <header className="mail-reader-head">
        <h2 id={headingId} ref={heading} tabIndex={-1}>
          {envelope.subject || t("(ohne Betreff)", "(no subject)")}
        </h2>
        {meta}
      </header>
    );

  return (
    <article className={`mail-reader${embedded ? " mail-reader-embedded" : ""}`} aria-labelledby={headingId}>
      {embedded && head}
      <div className="mail-reader-bar" role="toolbar" aria-label={t("Aktionen für diese Mail", "Actions for this mail")}>
        {onBack && <IconButton className="mail-reader-back" label={t("Zurück zur Liste", "Back to the list")} icon={<CaretLeft size={18} />} onClick={onBack} />}
        {onEdit && (
          <Button size="sm" variant="primary" icon={<PencilSimple size={16} />} shortcut="↵" aria-keyshortcuts="Enter" disabled={!mail} onClick={() => mail && onEdit(mail)}>
            {t("Bearbeiten", "Edit")}
          </Button>
        )}
        <IconButton label={t("Antworten (R)", "Reply (R)")} icon={<ArrowBendUpLeft size={18} />} disabled={!mail} onClick={() => mail && onReply("reply", mail)} />
        <IconButton label={t("Allen antworten (A)", "Reply all (A)")} icon={<ArrowBendDoubleUpLeft size={18} />} disabled={!mail} onClick={() => mail && onReply("replyAll", mail)} />
        <IconButton label={t("Weiterleiten (F)", "Forward (F)")} icon={<ArrowBendUpRight size={18} />} disabled={!mail} onClick={() => mail && onReply("forward", mail)} />
        <span className="mail-reader-bar-gap" />
        {archive && archive.path !== folder && (
          <IconButton label={t("Archivieren (E)", "Archive (E)")} icon={<Archive size={18} />} onClick={() => leave(() => runtime.move(account, folder, [uid], archive.path))} />
        )}
        <IconButton label={t("Löschen (#)", "Delete (#)")} icon={<Trash size={18} />} onClick={() => void remove()} />
        <IconButton
          label={flagged ? t("Markierung entfernen (S)", "Unflag (S)") : t("Markieren (S)", "Flag (S)")}
          pressed={flagged}
          icon={<Flag size={18} weight={flagged ? "fill" : "regular"} />}
          onClick={() => act(() => runtime.setFlag(account, folder, [uid], "\\Flagged", !flagged))}
        />
        <Dropdown.Root>
          <Dropdown.Trigger asChild>
            <IconButton label={t("Weitere Aktionen", "More actions")} icon={<DotsThree size={18} weight="bold" />} />
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown mail-menu" align="end" sideOffset={4}>
              <Dropdown.Item className="dropdown-item" onSelect={() => act(() => runtime.setFlag(account, folder, [uid], "\\Seen", false), true)}>
                <EnvelopeSimple />
                {t("Als ungelesen markieren (U)", "Mark as unread (U)")}
              </Dropdown.Item>
              {folders.length > 1 && (
                <Dropdown.Sub>
                  <Dropdown.SubTrigger className="dropdown-item">
                    <FolderSimple />
                    {t("Verschieben nach …", "Move to …")}
                  </Dropdown.SubTrigger>
                  <Dropdown.Portal>
                    <MenuSubContent className="dropdown mail-menu" collisionPadding={safeCollisionPadding()}>
                      {folders
                        .filter((f) => f.selectable && f.path !== folder)
                        .map((f) => (
                          <Dropdown.Item key={f.path} className="dropdown-item" onSelect={() => leave(() => runtime.move(account, folder, [uid], f.path))}>
                            <FolderIcon use={f.use} />
                            {folderName(f, t)}
                          </Dropdown.Item>
                        ))}
                    </MenuSubContent>
                  </Dropdown.Portal>
                </Dropdown.Sub>
              )}
              {onSnooze && (
                <Dropdown.Item className="dropdown-item" onSelect={() => onSnooze([envelope])}>
                  <ClockCountdown />
                  {t("Zurückstellen …", "Snooze …")}
                </Dropdown.Item>
              )}
              {mail && <MailLinkMenuItems onSelect={(action) => onLink(action, mail)} />}
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.Item
                className="dropdown-item"
                disabled={!mail}
                onSelect={() =>
                  act(async () => {
                    const raw = await runtime.raw(account, folder, uid);
                    if (raw) downloadBlob(`${(mail?.subject || "mail").replace(/[^\p{L}\d ._-]+/gu, "").slice(0, 80) || "mail"}.eml`, new Blob([raw as BlobPart], { type: "message/rfc822" }));
                  })
                }
              >
                <DownloadSimple />
                {t("Als .eml herunterladen", "Download as .eml")}
              </Dropdown.Item>
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>
      </div>
      {!embedded && head}
      {ctx.boot.ai && mail && <MailAiBar envelope={envelope} mail={mail} onDraftReply={(text) => onReply("reply", mail, text)} />}
      {mail && mayHaveExtras(mail) && (
        <Suspense fallback={null}>
          <MailExtras mail={mail} envelope={envelope} />
        </Suspense>
      )}
      {body && body.blocked > 0 && !allowRemote && (
        <div className="mail-images-bar" role="note">
          <ImageBroken size={16} aria-hidden="true" />
          <span>{t("Externe Bilder wurden blockiert, damit der Absender nicht sieht, wann du die Mail öffnest.", "External images were blocked so the sender can't see when you open the mail.")}</span>
          <Button size="sm" variant="ghost" onClick={() => setLoadOnce(true)}>
            {t("Einmal laden", "Load once")}
          </Button>
          {sender && (
            <Button size="sm" variant="ghost" onClick={() => void runtime.update((c) => ({ ...c, settings: allowSender(c.settings, sender) })).catch((e) => ctx.notifyError(mailErrorText(e, t)))}>
              {t("Immer für diesen Absender", "Always for this sender")}
            </Button>
          )}
        </div>
      )}
      <div className="mail-reader-body">
        {error ? (
          <EmptyState size="sm" role="alert" icon={<EnvelopeOpen />} title={t("Die Mail lässt sich nicht laden", "The mail can't be loaded")} text={mailErrorText(error, t, ctx.boot)} />
        ) : !mail ? (
          <p className="muted mail-reader-loading" role="status">
            {t("Wird geladen …", "Loading …")}
          </p>
        ) : body ? (
          <iframe
            className="mail-frame"
            title={t("Inhalt der Mail", "Content of the mail")}
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            referrerPolicy="no-referrer"
            srcDoc={body.doc}
          />
        ) : (
          <div className="mail-text">
            {linkify(text.shown).map((part, i) =>
              part.href ? (
                <a key={i} href={part.href} target="_blank" rel="noopener noreferrer">
                  {part.text}
                </a>
              ) : (
                <span key={i}>{part.text}</span>
              ),
            )}
          </div>
        )}
        {mail && quoteToggle}
      </div>
      {(files.length > 0 || !!mail?.omitted?.length) && (
        <Attachments
          key={`${account}/${folder}/${uid}`}
          files={files}
          omitted={mail?.omitted ?? []}
          onFetch={(file, use) => act(async () => use(await runtime.attachment(account, folder, uid, file)))}
        />
      )}
    </article>
  );
}

// `omitted`: attachments of a large message not downloaded to open it
// (lib/mail/partial.ts), fetched from the server on a click. A click on the
// name or preview opens pictures and PDFs in the viewer and saves everything
// else (#1985).
function Attachments({ files, omitted, onFetch }: { files: ParsedAttachment[]; omitted: OmittedAttachment[]; onFetch: (file: OmittedAttachment, use: (bytes: Uint8Array) => unknown) => void }) {
  const t = useT();
  const { show, viewer } = useLocalFileViewer();
  const save = (file: ParsedAttachment | OmittedAttachment, name: string, bytes: Uint8Array) =>
    downloadBlob(name, new Blob([bytes as BlobPart], { type: file.mimeType || "application/octet-stream" }));
  // The name with its preview or icon, one button.
  const opener = (file: ParsedAttachment | OmittedAttachment, name: string, picture: ReactNode, withBytes: (use: (bytes: Uint8Array) => unknown) => void) => {
    const view = attachmentView(file),
      viewable = !!view;
    return (
      <button
        type="button"
        className="mail-attachment-open"
        aria-label={viewable ? t(`${name} öffnen`, `Open ${name}`) : undefined}
        title={viewable ? t(`${name} öffnen`, `Open ${name}`) : t(`${name} herunterladen`, `Download ${name}`)}
        onClick={(event) => {
          const from = event.currentTarget;
          withBytes((bytes) => (view ? show(view, name, bytes, from) : save(file, name, bytes)));
        }}
      >
        {picture}
        <span className="mail-attachment-name">{name}</span>
      </button>
    );
  };
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const made = files.map((f) => URL.createObjectURL(new Blob([f.content as BlobPart], { type: f.mimeType || "application/octet-stream" })));
    setUrls(made);
    return () => made.forEach((u) => URL.revokeObjectURL(u));
  }, [files]);
  const count = files.length + omitted.length;
  return (
    <section className="mail-attachments" aria-label={t("Anhänge", "Attachments")}>
      <h3>
        <Paperclip size={14} aria-hidden="true" /> {count === 1 ? t("1 Anhang", "1 attachment") : t(`${count} Anhänge`, `${count} attachments`)}
      </h3>
      <ul>
        {files.map((file, i) => {
          const name = file.filename || t(`Anhang ${i + 1}`, `Attachment ${i + 1}`);
          const image = attachmentView(file)?.kind === "image";
          return (
            <li key={i} className="mail-attachment">
              {opener(file, name, image && urls[i] ? <img src={urls[i]} alt="" className="mail-attachment-preview" /> : <Paperclip size={18} aria-hidden="true" />, (use) => void use(file.content))}
              <span className="muted">{formatBytes(file.content.length)}</span>
              <IconButton
                size="sm"
                label={t(`${name} herunterladen`, `Download ${name}`)}
                icon={<DownloadSimple size={16} />}
                onClick={() => save(file, name, file.content)}
              />
            </li>
          );
        })}
        {omitted.map((file, i) => {
          const name = file.filename || t(`Anhang ${files.length + i + 1}`, `Attachment ${files.length + i + 1}`);
          return (
            <li key={`omitted-${file.section}`} className="mail-attachment">
              {opener(file, name, <Paperclip size={18} aria-hidden="true" />, (use) => onFetch(file, use))}
              <span className="muted">{formatBytes(file.size)}</span>
              <IconButton size="sm" label={t(`${name} herunterladen`, `Download ${name}`)} icon={<DownloadSimple size={16} />} onClick={() => onFetch(file, (bytes) => save(file, name, bytes))} />
            </li>
          );
        })}
      </ul>
      {viewer}
    </section>
  );
}
