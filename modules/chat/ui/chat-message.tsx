"use client";
// One chat message (#951): name and time (left out while one person's
// messages run on), the text, files, reactions, its thread's replies and
// what was made of it; tools on hover and keyboard focus – react, reply in
// the thread, and the menu: edit, delete, as a task or page, remind me
// later, pin, copy link.
import { displayDateTime, displayTime } from "@/modules/shared/display-date";
import { useState } from "react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { ArrowBendUpLeft, BellRinging, CheckSquare, DotsThree, File as FileIcon, LinkSimple, Lock, PencilSimple, PhoneCall, PushPin, Smiley, Trash, WebhooksLogo } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Avatar } from "@/modules/ui/ui/ui";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { Reactions, quickReactions } from "@/modules/ui/ui/reactions";
import { fileSizeText, attachmentKind } from "@/modules/editor-kit/ui/comment-body";
import { ClipPlayer } from "@/modules/files/ui/clip-player";
import { pageLocationHash } from "@/modules/ui/page-location";
import { ChatText, type ChatRefs } from "./chat-text";
import { ChatComposer, type ComposerPage } from "./chat-composer";
import { toComposer, type ChatMessage, type ComposerRef } from "@/modules/chat/chat-client";
import { cn } from "@/modules/ui/cn";
import type { CardColor, WebhookCard } from "@/modules/chat/chat-webhook-format";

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
  openPage: (pageId: string, rowId: string | null) => void;
};

export const timeOf = (ms: number) => displayTime(ms);

export function ChatMessageItem({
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
  const [editing, setEditing] = useState<{ text: string; refs: ComposerRef[] } | null>(null);
  const [reacting, setReacting] = useState(false);
  // Imported from Slack by someone without an account here (modules/chat/chat-slack-import.ts),
  // or posted by an incoming webhook (modules/chat/chat-webhooks.ts): never a person.
  const name =
    m.author?.name ?? m.webhook?.name ?? (m.importedAuthor ? t(`${m.importedAuthor} (Slack)`, `${m.importedAuthor} (Slack)`) : t("Gelöschtes Konto", "Deleted account"));
  const when = new Date(m.createdAt);
  const full = displayDateTime(when);
  const live = !m.deleted && !m.pending;
  const readable = text !== null;
  return (
    <article
      className={cn(
        "chat-message relative flex gap-2.5 px-5 py-1.5 outline-none chat-narrow:px-3",
        runOn && "py-px",
        highlight ? "bg-mark-bg [transition:background_var(--motion-slow)_var(--ease-standard)]" : "hover-any:bg-hover focus-within:bg-hover",
        m.pending && "opacity-60",
        pinned && "shadow-chat-pinned",
      )}
      data-chat-message={m.id}
      aria-label={t(`${name}, ${full}`, `${name}, ${full}`)}
      tabIndex={-1}
    >
      <div className="flex w-8 flex-none justify-center">
        {runOn ? (
          <time dateTime={when.toISOString()} className="invisible text-2xs leading-5.5 text-muted-foreground message-hover:visible message-focus:visible">
            {timeOf(m.createdAt)}
          </time>
        ) : m.webhook ? (
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-fixed-8 bg-surface text-[1.125rem] leading-none text-secondary-text" aria-hidden="true">
            {m.webhook.icon || <WebhooksLogo size={18} />}
          </span>
        ) : (
          <Avatar name={name} userId={m.author?.id} />
        )}
      </div>
      <div className="min-w-0 flex-1">
        {!runOn && (
          <header className="flex items-baseline gap-2">
            <strong>{name}</strong>
            {m.webhook && (
              <span className="no-select self-center rounded-fixed-4 bg-hover px-1.25 text-2xs leading-4 font-semibold tracking-[0.02em] text-secondary-text uppercase" title={t("Von einem eingehenden Webhook gepostet", "Posted by an incoming webhook")}>
                {t("Webhook", "Webhook")}
              </span>
            )}
            <time dateTime={when.toISOString()} title={full} className="text-xs text-muted-foreground">
              {timeOf(m.createdAt)}
            </time>
            {pinned && (
              <span className="text-primary" title={t("Angeheftet", "Pinned")}>
                <PushPin size={12} weight="fill" aria-label={t("Angeheftet", "Pinned")} />
              </span>
            )}
          </header>
        )}
        {m.threadId && m.alsoChannel && <div className="text-xs text-muted-foreground">{t("Antwort in einem Thread", "Replied in a thread")}</div>}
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
            place="message"
            onCancel={() => setEditing(null)}
            onSend={async (value) => {
              const ok = await actions.edit(m, value);
              if (ok) setEditing(null);
              return ok;
            }}
          />
        ) : m.deleted ? (
          <p className="chat-message-text muted wrap-anywhere">{t("Diese Nachricht wurde gelöscht.", "This message was deleted.")}</p>
        ) : readable ? (
          <div className="chat-message-text wrap-anywhere">
            {m.callId && (
              <p className="m-0 flex items-center gap-1.5 text-sm text-muted-foreground">
                <PhoneCall size={14} aria-hidden="true" /> {t("hat einen Anruf gestartet", "started a call")}
              </p>
            )}
            {text && <ChatText text={text} refs={refs} me={me} people={people} pages={pages} />}
            {!!m.webhook?.cards.length && <WebhookCards cards={m.webhook.cards} refs={refs} me={me} people={people} pages={pages} />}
            {m.editedAt && (
              <span className="ml-1 text-xs text-muted-foreground" title={displayDateTime(m.editedAt)}>
                {t("(bearbeitet)", "(edited)")}
              </span>
            )}
          </div>
        ) : (
          <p className="chat-message-text muted wrap-anywhere">
            <Lock size={12} aria-hidden="true" /> {encrypted ? t("Verschlüsselte Nachricht – entsperre den Bereich, um sie zu lesen.", "Encrypted message – unlock the space to read it.") : ""}
          </p>
        )}
        {m.attachments.length > 0 && (
          <ul className="chat-files mx-0 mt-1.5 mb-0 flex list-none flex-wrap gap-1.5 p-0">
            {m.attachments.map((f) =>
              f.clip ? (
                // A video clip (modules/calls/clips.ts): the player with speeds and transcript.
                <li key={f.id} className="chat-file-clip basis-full">
                  <ClipPlayer src={f.url} name={f.name} />
                </li>
              ) : attachmentKind(f) === "image" ? (
                <li key={f.id}>
                  <a href={f.url} target="_blank" rel="noopener noreferrer" >
                    <img src={f.url} alt={f.name} loading="lazy" className="block max-h-60 max-w-[min(20rem,100%)] rounded-md border border-border" />
                  </a>
                </li>
              ) : (
                <li key={f.id}>
                  <a href={f.url} target="_blank" rel="noopener noreferrer" className="chip gap-1.5 no-underline">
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
          <div className="mt-1 flex flex-wrap gap-1.5">
            {m.links.map((l) => (
              <a key={`${l.pageId}:${l.rowId}`} className="chip gap-1 no-underline" href={pageLocationHash({ pageId: l.pageId, rowId: l.rowId ?? undefined })}>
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
          <button type="button" className="mt-1 rounded-control [background:none] px-1.5 py-0.5 text-sm font-semibold text-primary hover-any:[background:var(--blue-light)]" onClick={() => actions.thread!(m)}>
            {m.replyCount === 1 ? t("1 Antwort", "1 reply") : t(`${m.replyCount} Antworten`, `${m.replyCount} replies`)}
            {m.lastReplyAt && <small> · {displayDateTime(new Date(m.lastReplyAt))}</small>}
          </button>
        )}
        {m.failed && (
          <p className="mx-0 mt-1 mb-0 text-sm text-danger" role="alert">
            {t("Nicht gesendet.", "Not sent.")}{" "}
            <button type="button" className="link-button underline" onClick={() => actions.retry(m)}>
              {t("Erneut senden", "Send again")}
            </button>
          </p>
        )}
      </div>
      {live && !editing && (
        <div className="absolute -top-3.5 right-4 hidden gap-0.5 rounded-md border border-border bg-popover p-0.5 shadow-raised chat-narrow:right-2 hover-hover:message-hover:flex message-focus:flex has-[[data-state=open]]:flex" role="toolbar" aria-label={t("Aktionen der Nachricht", "Message actions")}>
          {mayPost && (
            <span className="relative">
              <button type="button" className="icon-button" aria-label={t("Reagieren", "React")} title={t("Reagieren", "React")} aria-expanded={reacting} onClick={() => setReacting(!reacting)}>
                <Smiley size={16} />
              </button>
              {reacting && (
                <span className="reaction-picker flex gap-fixed-2 p-fixed-4 [background:var(--bg)] shadow-md origin-bottom-left absolute top-full right-0 z-2" role="group" aria-label={t("Emoji wählen", "Choose emoji")} onKeyDown={(e) => e.key === "Escape" && setReacting(false)}>
                  {quickReactions.map((emoji) => (
                    <button
                      type="button"
                      key={emoji}
                      aria-label={t(`Mit ${emoji} reagieren`, `React with ${emoji}`)}
                      onClick={() => {
                        setReacting(false);
                        actions.react(m, emoji, !m.reactions.find((r) => r.emoji === emoji)?.mine);
                      }}
                    >
                      {emoji}
                    </button>
                  ))}
                </span>
              )}
            </span>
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
              <MenuContent className="dropdown pointer-coarse:[&_.dropdown-item]:min-h-11" align="end" sideOffset={4} collisionPadding={safeCollisionPadding()}>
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
}

// Slack's legacy attachments of a webhook's message (modules/chat/chat-webhook-format.ts):
// cards with a coloured stripe (a named colour – a class, never a style),
// the pretext above, author, title (a link only to http(s) or mailto), text,
// fields and footer. The Markdown parts render like any message's text; the
// margins of their first and last block come from `.chat-message-text .ai-md`
// (chat.css), which holds the cards. A card without a colour has the border's.
const CARD_STRIPE = {
  green: "border-l-(--block-green)",
  yellow: "border-l-(--block-yellow)",
  orange: "border-l-(--block-orange)",
  red: "border-l-(--block-red)",
  pink: "border-l-(--block-pink)",
  purple: "border-l-(--block-purple)",
  blue: "border-l-(--block-blue)",
  gray: "border-l-(--block-gray)",
} satisfies Record<CardColor, string>;
const CARD = "display-grid gap-1 rounded-[0.375rem] border border-l-4 border-border bg-background px-3 py-2";
const CARD_NOTE = "text-xs text-muted-foreground";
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
    <div className="mt-1 display-grid max-w-160 gap-2">
      {cards.map((c, i) => {
        const link = cardLink(c.titleLink);
        return (
          <div key={i}>
            {c.pretext && <div className="mb-1">{md(c.pretext)}</div>}
            <section className={cn(CARD, c.color ? CARD_STRIPE[c.color] : "border-l-border")}>
              {c.author && <div className={CARD_NOTE}>{c.author}</div>}
              {c.title &&
                (link ? (
                  <a className="font-semibold text-primary" href={link} target="_blank" rel="noopener noreferrer">
                    {c.title}
                  </a>
                ) : (
                  <div className="font-semibold">{c.title}</div>
                ))}
              {c.text && <div>{md(c.text)}</div>}
              {!!c.fields?.length && (
                <dl className="mx-0 mt-0.5 mb-0 display-grid grid-cols-2 gap-x-4 gap-y-1.5">
                  {c.fields.map((f, j) => (
                    <div key={j} className={cn("min-w-0", f.short ? "col-auto at-sheet:col-span-full" : "col-span-full")}>
                      {f.title && <dt className="text-xs font-semibold">{f.title}</dt>}
                      {f.value && <dd className="m-0 wrap-anywhere">{md(f.value)}</dd>}
                    </div>
                  ))}
                </dl>
              )}
              {c.footer && <div className={CARD_NOTE}>{c.footer}</div>}
            </section>
          </div>
        );
      })}
    </div>
  );
}
