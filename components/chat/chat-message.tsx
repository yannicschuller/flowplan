"use client";
// One chat message (#951): name and time (left out while one person's
// messages run on), the text, files, reactions, its thread's replies and
// what was made of it; tools on hover and keyboard focus (message-keys.ts) –
// react, reply in the thread, and the menu: edit, delete, as a task or page,
// remind me later, pin, copy link.
import { clockOptions, formatDateTime } from "@/lib/clock";
import { memo, useId, useMemo, useRef, useState } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuContent } from "../menu-sheet";
import { ArrowBendUpLeft, BellRinging, CheckSquare, DotsThree, File as FileIcon, LinkSimple, Lock, PencilSimple, PhoneCall, PushPin, Trash, WebhooksLogo } from "@phosphor-icons/react";
import { useClockVersion } from "@/lib/use-clock";
import { useLocale, useT } from "../i18n";
import { Avatar } from "../ui";
import { safeCollisionPadding } from "../safe-area";
import { ReactionPicker, Reactions } from "../reactions";
import { fileSizeText, attachmentKind } from "../comment-body";
import { ClipPlayer } from "../clip-player";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { pageLocationHash } from "@/lib/page-location";
import { ChatText, type ChatRefs } from "./chat-text";
import { ChatComposer, type ComposerPage } from "./chat-composer";
import { toComposer, type ChatMessage, type ComposerRef } from "@/lib/chat-client";
import type { WebhookCard } from "@/lib/chat-webhook-format";
import { useToolbarKeys } from "../toolbar-keys";
import { focusSoon } from "../focus-after";
import { smallPictureUrl } from "@/lib/small-picture-address";

export type MessageActions = {
  react: (m: ChatMessage, emoji: string, on: boolean) => void;
  thread?: (m: ChatMessage) => void;
  edit: (m: ChatMessage, text: string) => Promise<boolean>;
  remove: (m: ChatMessage) => void;
  toTask?: (m: ChatMessage) => void;
  toPage?: (m: ChatMessage) => void;
  remind?: (m: ChatMessage) => void;
  pin?: (m: ChatMessage, on: boolean) => void;
  copyLink: (m: ChatMessage) => void;
  retry: (m: ChatMessage) => void;
  // A message that was not sent, given up.
  discard: (m: ChatMessage) => void;
  openPage: (pageId: string, rowId: string | null) => void;
};

// The same functions on every render, each calling the one that holds now:
// with functions new every time all messages would be drawn again.
export function useSteadyActions(actions: MessageActions): MessageActions {
  const latest = useRef(actions);
  latest.current = actions;
  const names = (Object.keys(actions) as (keyof MessageActions)[]).filter((name) => actions[name]).join();
  return useMemo(() => {
    const call = (name: string) => (...args: unknown[]) => (latest.current[name as keyof MessageActions] as ((...a: unknown[]) => unknown) | undefined)?.(...args);
    return Object.fromEntries(names.split(",").map((name) => [name, call(name)])) as unknown as MessageActions;
  }, [names]);
}

export const timeOf = (ms: number) => new Date(ms).toLocaleTimeString(LOCALE_TAG, clockOptions({ hour: "2-digit", minute: "2-digit" }));

// The room a picture takes in the message, never larger than itself
// (app/chat.css .chat-file-image: 320 × 240 with its border).
function shownSize({ width, height }: { width?: number; height?: number }) {
  if (!width || !height) return {};
  const scale = Math.min(1, 318 / width, 238 / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// Drawn again only when something of it changed: a long conversation is not
// while someone writes, a message comes or the view around it changes.
export const ChatMessageItem = memo(function ChatMessageItem({
  m,
  text,
  refs,
  me,
  people,
  pages,
  composerPages,
  runOn,
  highlight,
  mayPost,
  encrypted,
  pinned,
  actions,
}: {
  m: ChatMessage;
  // The readable text (decrypted in encrypted spaces; null: not readable).
  text: string | null;
  refs: ChatRefs;
  me: string;
  people: ReadonlyMap<string, string>;
  pages: ReadonlyMap<string, { title: string }>;
  composerPages: readonly ComposerPage[];
  runOn: boolean;
  highlight: boolean;
  mayPost: boolean;
  encrypted: boolean;
  pinned: boolean;
  actions: MessageActions;
}) {
  const t = useT();
  const locale = useLocale();
  useClockVersion();
  const [editing, setEditing] = useState<{ text: string; refs: ComposerRef[] } | null>(null);
  const root = useRef<HTMLElement>(null);
  // The editor goes away with the caret in it: on with the message.
  const endEdit = (from = document.activeElement) => {
    setEditing(null);
    focusSoon(() => root.current, from);
  };
  const tools = useToolbarKeys<HTMLDivElement>();
  const textId = useId();
  // Imported from Slack by someone without an account here (lib/chat-slack-import.ts),
  // or posted by an incoming webhook (lib/chat-webhooks.ts): never a person.
  const name =
    m.author?.name ?? m.webhook?.name ?? (m.importedAuthor ? t(`${m.importedAuthor} (Slack)`, `${m.importedAuthor} (Slack)`) : t("Gelöschtes Konto", "Deleted account"));
  const when = new Date(m.createdAt);
  const full = when.toLocaleString(LOCALE_TAG, clockOptions({ dateStyle: "medium", timeStyle: "short" }));
  const live = !m.deleted && !m.pending;
  const readable = text !== null;
  return (
    <article
      ref={root}
      className={`chat-message${runOn ? " run-on" : ""}${highlight ? " flash" : ""}${m.pending ? " pending" : ""}${m.failed ? " failed" : ""}${m.deleted ? " deleted" : ""}${pinned ? " pinned" : ""}`}
      data-chat-message={m.id}
      aria-label={t(`${name}, ${full}`, `${name}, ${full}`)}
      aria-describedby={editing ? undefined : textId}
      tabIndex={-1}
    >
      <div className="chat-message-gutter">
        {runOn ? (
          <time dateTime={when.toISOString()}>{timeOf(m.createdAt)}</time>
        ) : m.webhook ? (
          <span className="chat-webhook-avatar" aria-hidden="true">
            {m.webhook.icon || <WebhooksLogo size={18} />}
          </span>
        ) : (
          <Avatar name={name} userId={m.author?.id} />
        )}
      </div>
      <div className="chat-message-main">
        {!runOn && (
          <header className="chat-message-head">
            <strong>{name}</strong>
            {m.webhook && (
              <span className="chat-webhook-badge" title={t("Von einem eingehenden Webhook gepostet", "Posted by an incoming webhook")}>
                {t("Webhook", "Webhook")}
              </span>
            )}
            <time dateTime={when.toISOString()} title={full}>
              {timeOf(m.createdAt)}
            </time>
            {pinned && (
              <span className="chat-message-pin" title={t("Angeheftet", "Pinned")}>
                <PushPin size={12} weight="fill" aria-label={t("Angeheftet", "Pinned")} />
              </span>
            )}
          </header>
        )}
        {m.threadId && m.alsoChannel && <div className="chat-message-thread-note">{t("Antwort in einem Thread", "Replied in a thread")}</div>}
        {editing ? (
          <ChatComposer
            label={t("Nachricht bearbeiten", "Edit message")}
            placeholder=""
            initial={editing}
            people={[...people.entries()].map(([id, n]) => ({ id, name: n }))}
            channelMention={false}
            pages={composerPages}
            workspaceId=""
            attach={false}
            autoFocus
            submitLabel={t("Speichern", "Save")}
            onCancel={() => endEdit()}
            onSend={async (value) => {
              const from = document.activeElement;
              const ok = await actions.edit(m, value);
              if (ok) endEdit(from);
              return ok;
            }}
          />
        ) : m.deleted ? (
          <p id={textId} className="chat-message-text muted">{t("Diese Nachricht wurde gelöscht.", "This message was deleted.")}</p>
        ) : readable ? (
          <div id={textId} className="chat-message-text">
            {m.callId && (
              <p className="chat-call-note">
                <PhoneCall size={14} aria-hidden="true" /> {t("hat einen Anruf gestartet", "started a call")}
              </p>
            )}
            {text && <ChatText text={text} refs={refs} me={me} people={people} pages={pages} />}
            {!!m.webhook?.cards.length && <WebhookCards cards={m.webhook.cards} refs={refs} me={me} people={people} pages={pages} />}
            {m.editedAt && (
              <span className="chat-edited" title={formatDateTime(new Date(m.editedAt), LOCALE_TAG)}>
                {t("(bearbeitet)", "(edited)")}
              </span>
            )}
          </div>
        ) : (
          <p id={textId} className="chat-message-text muted">
            <Lock size={12} aria-hidden="true" /> {encrypted ? t("Verschlüsselte Nachricht – entsperre den Bereich, um sie zu lesen.", "Encrypted message – unlock the space to read it.") : ""}
          </p>
        )}
        {m.attachments.length > 0 && (
          <ul className="chat-files">
            {m.attachments.map((f) =>
              f.clip ? (
                // A video clip (lib/clips.ts): the player with speeds and transcript.
                <li key={f.id} className="chat-file-clip">
                  <ClipPlayer src={f.url} name={f.name} />
                </li>
              ) : attachmentKind(f) === "image" ? (
                <li key={f.id}>
                  <a href={f.url} target="_blank" rel="noopener noreferrer" className="chat-file-image">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={smallPictureUrl(f.url, 480, f.name)} alt={f.name} loading="lazy" decoding="async" {...shownSize(f)} />
                  </a>
                </li>
              ) : (
                <li key={f.id}>
                  <a href={f.url} target="_blank" rel="noopener noreferrer" className="chip chat-file">
                    <FileIcon size={14} aria-hidden="true" />
                    <span>{f.name}</span>
                    <small>{fileSizeText(f.size)}</small>
                  </a>
                </li>
              ),
            )}
          </ul>
        )}
        {m.links.length > 0 && (
          <div className="chat-made">
            {m.links.map((l) => (
              <a key={`${l.pageId}:${l.rowId}`} className="chip chat-made-link" href={pageLocationHash({ pageId: l.pageId, rowId: l.rowId ?? undefined })}>
                {l.rowId ? <CheckSquare size={12} aria-hidden="true" /> : <FileIcon size={12} aria-hidden="true" />}
                {pages.get(l.pageId)?.title || (l.rowId ? t("Aufgabe", "Task") : t("Seite", "Page"))}
              </a>
            ))}
          </div>
        )}
        {m.reactions.length > 0 && live && (
          <Reactions reactions={m.reactions.map((r) => ({ ...r, names: [] }))} disabled={!mayPost} onToggle={(emoji, on) => actions.react(m, emoji, on)} />
        )}
        {m.replyCount > 0 && !m.threadId && actions.thread && (
          <button type="button" className="chat-thread-link" onClick={() => actions.thread!(m)}>
            {m.replyCount === 1 ? t("1 Antwort", "1 reply") : t(`${m.replyCount} Antworten`, `${m.replyCount} replies`)}
            {m.lastReplyAt && <small> · {new Date(m.lastReplyAt).toLocaleString(locale === "de" ? "de-DE" : LOCALE_TAG, clockOptions({ dateStyle: "short", timeStyle: "short" }))}</small>}
          </button>
        )}
        {m.failed && (
          <p className="chat-message-failed" role="alert">
            {t("Nicht gesendet.", "Not sent.")}{" "}
            <button type="button" className="link-button" onClick={() => actions.retry(m)}>
              {t("Erneut senden", "Send again")}
            </button>{" "}
            <button type="button" className="link-button" onClick={() => actions.discard(m)}>
              {t("Verwerfen", "Discard")}
            </button>
          </p>
        )}
      </div>
      {live && !editing && (
        <div ref={tools} className="chat-message-tools" role="toolbar" aria-label={t("Aktionen der Nachricht", "Message actions")}>
          {mayPost && (
            <ReactionPicker
              className="chat-react"
              pickerClassName="chat-reaction-picker"
              label={t("Reagieren", "React")}
              title={t("Reagieren", "React")}
              reactions={m.reactions}
              onToggle={(emoji, on) => actions.react(m, emoji, on)}
            />
          )}
          {actions.thread && !m.threadId && mayPost && (
            <button type="button" className="icon-button" aria-label={t("Im Thread antworten", "Reply in thread")} title={t("Im Thread antworten", "Reply in thread")} onClick={() => actions.thread!(m)}>
              <ArrowBendUpLeft size={16} />
            </button>
          )}
          <Dropdown.Root>
            <Dropdown.Trigger className="icon-button" aria-label={t("Weitere Aktionen", "More actions")} title={t("Weitere Aktionen", "More actions")}>
              <DotsThree size={16} />
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <MenuContent className="dropdown chat-menu" align="end" sideOffset={4} collisionPadding={safeCollisionPadding()}>
                {m.mayEdit && readable && (
                  <Dropdown.Item className="dropdown-item" onSelect={() => setEditing(toComposer(text ?? "", refs, { untitled: t("Ohne Titel", "Untitled") }))}>
                    <PencilSimple /> {t("Bearbeiten", "Edit")}
                  </Dropdown.Item>
                )}
                {actions.toTask && readable && !encrypted && (
                  <Dropdown.Item className="dropdown-item" onSelect={() => actions.toTask!(m)}>
                    <CheckSquare /> {t("Als Aufgabe", "As a task")}
                  </Dropdown.Item>
                )}
                {actions.toPage && readable && !encrypted && (
                  <Dropdown.Item className="dropdown-item" onSelect={() => actions.toPage!(m)}>
                    <FileIcon /> {t("Als Seite", "As a page")}
                  </Dropdown.Item>
                )}
                {actions.remind && (
                  <Dropdown.Item className="dropdown-item" onSelect={() => actions.remind!(m)}>
                    <BellRinging /> {t("Später erinnern", "Remind me later")}
                  </Dropdown.Item>
                )}
                {actions.pin && (
                  <Dropdown.Item className="dropdown-item" onSelect={() => actions.pin!(m, !pinned)}>
                    <PushPin /> {pinned ? t("Lösen", "Unpin") : t("Anheften", "Pin")}
                  </Dropdown.Item>
                )}
                <Dropdown.Item className="dropdown-item" onSelect={() => actions.copyLink(m)}>
                  <LinkSimple /> {t("Link kopieren", "Copy link")}
                </Dropdown.Item>
                {m.mayDelete && (
                  <Dropdown.Item className="dropdown-item danger" onSelect={() => actions.remove(m)}>
                    <Trash /> {t("Löschen", "Delete")}
                  </Dropdown.Item>
                )}
              </MenuContent>
            </Dropdown.Portal>
          </Dropdown.Root>
        </div>
      )}
    </article>
  );
});

// Slack's legacy attachments of a webhook's message (lib/chat-webhook-format.ts):
// cards with a coloured stripe (a named colour – a class, never a style),
// the pretext above, author, title (a link only to http(s) or mailto), text,
// fields and footer. The Markdown parts render like any message's text.
const CARD_COLOR = /^(green|yellow|orange|red|pink|purple|blue|gray)$/;
const cardLink = (href: string | undefined) => (href && /^(https?:|mailto:)/i.test(href) ? href : null);
function WebhookCards({
  cards,
  refs,
  me,
  people,
  pages,
}: {
  cards: readonly WebhookCard[];
  refs: ChatRefs;
  me: string;
  people: ReadonlyMap<string, string>;
  pages: ReadonlyMap<string, { title: string }>;
}) {
  const md = (text: string) => <ChatText text={text} refs={refs} me={me} people={people} pages={pages} />;
  return (
    <div className="chat-cards">
      {cards.map((c, i) => {
        const link = cardLink(c.titleLink);
        return (
          <div key={i} className="chat-card-wrap">
            {c.pretext && <div className="chat-card-pretext">{md(c.pretext)}</div>}
            <section className={`chat-card${c.color && CARD_COLOR.test(c.color) ? ` color-${c.color}` : ""}`}>
              {c.author && <div className="chat-card-author">{c.author}</div>}
              {c.title &&
                (link ? (
                  <a className="chat-card-title" href={link} target="_blank" rel="noopener noreferrer">
                    {c.title}
                  </a>
                ) : (
                  <div className="chat-card-title">{c.title}</div>
                ))}
              {c.text && <div className="chat-card-text">{md(c.text)}</div>}
              {!!c.fields?.length && (
                <dl className="chat-card-fields">
                  {c.fields.map((f, j) => (
                    <div key={j} className={`chat-card-field${f.short ? " short" : ""}`}>
                      {f.title && <dt>{f.title}</dt>}
                      {f.value && <dd>{md(f.value)}</dd>}
                    </div>
                  ))}
                </dl>
              )}
              {c.footer && <div className="chat-card-footer">{c.footer}</div>}
            </section>
          </div>
        );
      })}
    </div>
  );
}
