"use client";
// A conversation's settings (#951, schema 185): one dialog with five
// sections – Allgemein (name, icon, topic, description, public/private,
// the linked page, archive and delete), Mitglieder (who is in it, channel
// admins, adding and removing, joining and leaving), Rechte (who posts,
// threads only, slow mode, @channel, calls), Benachrichtigungen (one's own
// level, a snooze, typing and read receipts) and Verlauf (retention and
// export). A left section list on wide screens, tabs on top on phones.
// Everyone sees every section that concerns them; what they may not change
// is shown, not offered (the server decides the same, lib/chat-rules.ts).
// Single choices save at once with a "Gespeichert" next to the section's
// heading; the name, topic and description save together.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { Archive, Bell, ClockCounterClockwise, FileText, GearSix, Hash, LinkSimple, Lock, ShieldCheck, SignOut, Trash, UsersThree, X } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { Avatar, Modal, PageIcon, api, reportError } from "../ui";
import { confirmDanger } from "../confirm-dialog";
import { SaveState, Switch, useSaveState, type SaveStatus } from "../settings-ui";
import { patchChatList, useChatList } from "./chat-store";
import { NAME_PART, useChatWords } from "./chat-names";
import { encryptChat } from "../e2ee-store";
import { PeoplePicker } from "../people-picker";
import type { ChatContext } from "./chat-view";
import { conversationTitle } from "@/lib/chat-client";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { SLOW_MODE_CHOICES, snoozeEnd, type CallRule, type MentionRule, type PostRule } from "@/lib/chat-rules";
import type { ChannelSummary, NotifyLevel } from "@/lib/chat";
import type { ChannelPerson } from "@/lib/chat-settings";

const EmojiPicker = dynamic(() => import("../emoji-picker"), { ssr: false });

// How many people one request adds to a private channel.
const MEMBERS_ADDED = 50;
// The retention a channel offers (days), as far as the workspace allows.
const RETENTION_CHOICES = [1, 7, 30, 90, 180, 365, 730] as const;

export type SettingsSection = "general" | "members" | "rights" | "notify" | "history";

// The choice shown at once, before the server answered (and back to the
// stored one if it refused).
function usePending<V>(value: V, onPick: (value: V) => unknown): [V, (value: V) => void] {
  const [pending, setPending] = useState<{ value: V } | null>(null);
  const pick = (next: V) => {
    setPending({ value: next });
    void Promise.resolve(onPick(next)).finally(() => setPending(null));
  };
  return [pending ? pending.value : value, pick];
}

// A choice as a card: a radio with its title and one line of explanation.
function ChoiceCards<V extends string>({
  name,
  label,
  value,
  options,
  onPick,
  disabled,
}: {
  name: string;
  label: string;
  value: V;
  options: { value: V; title: string; hint: string }[];
  onPick: (value: V) => unknown;
  disabled?: boolean;
}) {
  const [shown, pick] = usePending(value, onPick);
  return (
    <div className="cs-choices" role="radiogroup" aria-label={label} data-disabled={disabled || undefined}>
      {options.map((o) => (
        <label key={o.value} className="cs-choice" data-active={shown === o.value}>
          <input type="radio" name={name} value={o.value} checked={shown === o.value} disabled={disabled} onChange={() => pick(o.value)} />
          <span className="cs-choice-mark" aria-hidden="true" />
          <span className="cs-choice-text">
            <strong>{o.title}</strong>
            <small>{o.hint}</small>
          </span>
        </label>
      ))}
    </div>
  );
}

// A segmented choice (the settings' look, app/globals.css .segmented).
function Segmented<V extends string>({ name, label, value, options, onPick, disabled }: { name: string; label: string; value: V; options: { value: V; title: string }[]; onPick: (value: V) => unknown; disabled?: boolean }) {
  const [shown, pick] = usePending(value, onPick);
  return (
    <span className="segmented cs-segmented" role="radiogroup" aria-label={label} data-disabled={disabled || undefined}>
      {options.map((o) => (
        <label key={o.value} data-active={shown === o.value}>
          <input type="radio" name={name} value={o.value} checked={shown === o.value} disabled={disabled} onChange={() => pick(o.value)} />
          {o.title}
        </label>
      ))}
    </span>
  );
}

// One row: label and explanation left, the control right (stacked on phones).
// `inline`: a small control (a switch, a button) stays beside the text on phones.
function Row({ label, hint, children, wide = false, inline = false, htmlFor }: { label: string; hint?: ReactNode; children?: ReactNode; wide?: boolean; inline?: boolean; htmlFor?: string }) {
  return (
    <div className={`cs-row${wide ? " wide" : ""}${inline ? " inline" : ""}`}>
      <div className="cs-row-text">
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span className="cs-row-label">{label}</span>}
        {hint && <small>{hint}</small>}
      </div>
      {children !== undefined && <div className="cs-row-control">{children}</div>}
    </div>
  );
}

// A section's heading with its explanation and the saving state.
function SectionHead({ title, hint, status }: { title: string; hint?: string; status?: SaveStatus }) {
  return (
    <header className="cs-head">
      <div>
        <h3>{title}</h3>
        {hint && <p>{hint}</p>}
      </div>
      {status && <SaveState status={status} />}
    </header>
  );
}

// A quiet note above a section's rows: why something is read-only.
const Note = ({ children }: { children: ReactNode }) => (
  <p className="cs-note" role="note">
    {children}
  </p>
);

export function ChannelSettingsDialog({
  ctx,
  channel: initial,
  onClose,
  onChanged,
  onLeft,
  section: firstSection,
}: {
  ctx: ChatContext;
  channel: ChannelSummary;
  onClose: () => void;
  onChanged: () => void;
  onLeft: () => void;
  section?: SettingsSection;
}) {
  const t = useT();
  const id = useId();
  const [channel, setChannel] = useState(initial);
  const [status, run] = useSaveState();
  const list = useChatList(ctx.workspaceId).list;
  const words = useChatWords(useMemo(() => [channel], [channel]));
  const title = conversationTitle(channel, ctx.me.id, words);
  const isChannel = channel.kind === "channel";
  const sections = useMemo(
    () =>
      (
        [
          isChannel && { id: "general", label: t("Allgemein", "General"), icon: GearSix },
          { id: "members", label: t("Mitglieder", "Members"), icon: UsersThree },
          isChannel && { id: "rights", label: t("Rechte", "Permissions"), icon: ShieldCheck },
          { id: "notify", label: t("Benachrichtigungen", "Notifications"), icon: Bell },
          { id: "history", label: t("Verlauf", "History"), icon: ClockCounterClockwise },
        ] as const
      ).filter(Boolean) as readonly { id: SettingsSection; label: string; icon: typeof GearSix }[],
    [isChannel, t],
  );
  const [section, setSection] = useState<SettingsSection>(firstSection && sections.some((s) => s.id === firstSection) ? firstSection : sections[0].id);
  const tabs = useRef<HTMLDivElement>(null);
  // A section starts at its top.
  useEffect(() => {
    const scroller = tabs.current?.closest(".modal");
    if (scroller) scroller.scrollTop = 0;
  }, [section]);

  // The conversation as the server sees it now, after a change.
  const refresh = useCallback(async () => {
    const fresh = await api<ChannelSummary>(`/api/chat/channel?id=${channel.id}`);
    setChannel(fresh);
    onChanged();
    return fresh;
  }, [channel.id, onChanged]);
  // A command that saves at once: "Speichert …", then "Gespeichert".
  const save = useCallback(
    async (body: Record<string, unknown>) => {
      const result = await run(async () => {
        const answer = await api<Record<string, unknown>>("/api/command", body);
        await refresh();
        return answer;
      });
      if (result === undefined) return null;
      return result;
    },
    [run, refresh],
  );
  const update = (fields: Record<string, unknown>) => save({ action: "chat.channel.update", channelId: channel.id, ...fields });

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"];
    if (!keys.includes(e.key)) return;
    e.preventDefault();
    const index = sections.findIndex((s) => s.id === section);
    const next =
      e.key === "Home" ? 0 : e.key === "End" ? sections.length - 1 : (index + (e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1) + sections.length) % sections.length;
    setSection(sections[next].id);
    tabs.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")[next]?.focus();
  };

  return (
    <Modal open onClose={onClose} title={isChannel ? t("Kanaleinstellungen", "Channel settings") : t("Einstellungen der Unterhaltung", "Conversation settings")} subtitle={isChannel ? `#${title}` : title} sheet wide className="chat-settings-dialog">
      <div className="cs-layout">
        <div className="cs-nav" role="tablist" aria-orientation="vertical" aria-label={t("Bereiche der Einstellungen", "Settings sections")} ref={tabs} onKeyDown={onTabKey}>
          {sections.map((s) => {
            const Icon = s.icon;
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                id={`${id}-tab-${s.id}`}
                aria-selected={section === s.id}
                aria-controls={`${id}-panel`}
                tabIndex={section === s.id ? 0 : -1}
                className="cs-tab"
                onClick={() => setSection(s.id)}
              >
                <Icon size={16} aria-hidden="true" />
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>
        <div className="cs-panel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${section}`}>
          {section === "general" && <GeneralSection ctx={ctx} channel={channel} title={title} status={status} update={update} onLeft={onLeft} onClose={onClose} />}
          {section === "members" && <MembersSection ctx={ctx} channel={channel} status={status} save={save} refresh={refresh} onLeft={onLeft} />}
          {section === "rights" && <RightsSection channel={channel} status={status} update={update} />}
          {section === "notify" && <NotifySection ctx={ctx} channel={channel} status={status} save={save} showTyping={list?.showTyping !== false} />}
          {section === "history" && <HistorySection channel={channel} status={status} update={update} workspaceDays={list?.retentionDays ?? null} />}
        </div>
      </div>
    </Modal>
  );
}

type Save = (body: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
type Update = (fields: Record<string, unknown>) => Promise<Record<string, unknown> | null>;

// ---- Allgemein ----

function GeneralSection({
  ctx,
  channel,
  title,
  status,
  update,
  onLeft,
  onClose,
}: {
  ctx: ChatContext;
  channel: ChannelSummary;
  title: string;
  status: SaveStatus;
  update: Update;
  onLeft: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const manage = channel.mayManage;
  const encrypted = channel.encrypted;
  const [name, setName] = useState(channel.general ? "" : title);
  const [topic, setTopic] = useState(channel.topic ?? "");
  const [description, setDescription] = useState(channel.description ?? "");
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = (!channel.general && name.trim() !== title) || topic.trim() !== (channel.topic ?? "") || description.trim() !== (channel.description ?? "");
  const reset = () => {
    setName(channel.general ? "" : title);
    setTopic(channel.topic ?? "");
    setDescription(channel.description ?? "");
  };
  const submit = async () => {
    if (!dirty || (!channel.general && !name.trim())) return;
    setBusy(true);
    try {
      const fields: Record<string, unknown> = {};
      if (!channel.general && name.trim() !== title)
        Object.assign(fields, encrypted && channel.spaceId ? { nameCipher: await encryptChat(channel.spaceId, channel.id, NAME_PART, name.trim()) } : { name: name.trim() });
      if (!encrypted) {
        if (topic.trim() !== (channel.topic ?? "")) fields.topic = topic.trim() || null;
        if (description.trim() !== (channel.description ?? "")) fields.description = description.trim() || null;
      }
      await update(fields);
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="cs-section">
      <SectionHead title={t("Allgemein", "General")} hint={t("Wie der Kanal heißt und worum es geht.", "What the channel is called and what it's about.")} status={status} />
      {!manage && <Note>{t("Diese Angaben ändert, wer den Bereich bearbeiten darf, und die Kanal-Admins.", "These details are changed by people who may edit the space and by channel admins.")}</Note>}
      <form
        className="cs-group"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h4 className="cs-group-title">
          {t("Name und Beschreibung", "Name and description")}
        </h4>
        <Row label={t("Name", "Name")} htmlFor={`${id}-name`} hint={channel.general ? t("„Allgemein“ hat jeder Bereich – sein Name bleibt.", "Every space has “General” – its name stays.") : undefined} wide>
          <div className="cs-name">
            <button
              type="button"
              className="cs-icon-button"
              disabled={!manage || encrypted}
              aria-label={channel.icon ? t(`Symbol: ${channel.icon}. Ändern`, `Icon: ${channel.icon}. Change`) : t("Symbol wählen", "Choose an icon")}
              title={encrypted ? t("In verschlüsselten Bereichen haben Kanäle kein Symbol.", "In encrypted spaces channels have no icon.") : t("Symbol", "Icon")}
              onClick={() => setPicking(true)}
            >
              {channel.icon ? <span className="cs-icon-emoji">{channel.icon}</span> : channel.private ? <Lock size={18} aria-hidden="true" /> : <Hash size={18} aria-hidden="true" />}
            </button>
            <input
              id={`${id}-name`}
              className="input"
              value={channel.general ? title : name}
              maxLength={80}
              required={!channel.general}
              disabled={!manage || channel.general}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
        </Row>
        {!encrypted ? (
          <>
            <Row label={t("Thema", "Topic")} htmlFor={`${id}-topic`} hint={t("Eine Zeile, oben im Kanal.", "One line, at the top of the channel.")} wide>
              <input id={`${id}-topic`} className="input" value={topic} maxLength={250} disabled={!manage} onChange={(e) => setTopic(e.target.value)} placeholder={manage ? t("z. B. Launch am 12. März", "e.g. Launch on 12 March") : ""} />
            </Row>
            <Row label={t("Beschreibung", "Description")} htmlFor={`${id}-description`} hint={t("Wofür der Kanal da ist – für alle, die neu dazukommen.", "What the channel is for – for everyone who joins.")} wide>
              <textarea id={`${id}-description`} className="input cs-textarea" value={description} maxLength={1000} rows={3} disabled={!manage} onChange={(e) => setDescription(e.target.value)} />
            </Row>
          </>
        ) : (
          <Row label={t("Thema und Beschreibung", "Topic and description")} hint={t("In Ende-zu-Ende verschlüsselten Bereichen nicht möglich: Der Server könnte sie lesen.", "Not possible in end-to-end encrypted spaces: the server could read them.")} />
        )}
        {manage && dirty && (
          <div className="cs-footer">
            <span className="cs-footer-text">{t("Ungespeicherte Änderungen", "Unsaved changes")}</span>
            <button type="button" className="button" onClick={reset} disabled={busy}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button type="submit" className="button primary" disabled={busy || (!channel.general && !name.trim())}>
              {t("Speichern", "Save")}
            </button>
          </div>
        )}
      </form>

      <div className="cs-group">
        <h4 className="cs-group-title">{t("Sichtbarkeit", "Visibility")}</h4>
        <Row
          label={t("Wer den Kanal sieht", "Who sees the channel")}
          hint={
            channel.general
              ? t("„Allgemein“ bleibt öffentlich.", "“General” stays public.")
              : channel.private
                ? t("Privat: nur seine Mitglieder.", "Private: only its members.")
                : t("Öffentlich: alle, die den Bereich lesen dürfen.", "Public: everyone who may read the space.")
          }
        >
          <Segmented
            name={`${id}-visibility`}
            label={t("Sichtbarkeit", "Visibility")}
            value={channel.private ? "private" : "public"}
            disabled={!channel.mayAdmin || channel.general}
            options={[
              { value: "public", title: t("Öffentlich", "Public") },
              { value: "private", title: t("Privat", "Private") },
            ]}
            onPick={(v) =>
              confirmDanger(
                v === "private"
                  ? t("Kanal privat machen? Mitglied wird, wer ihn schon geöffnet hat; alle anderen sehen ihn nicht mehr.", "Make the channel private? Everyone who has opened it becomes a member; nobody else sees it any more.")
                  : t("Kanal öffentlich machen? Alle, die den Bereich lesen dürfen, sehen dann seinen ganzen Verlauf.", "Make the channel public? Everyone who may read the space then sees its whole history."),
                v === "private" ? t("Privat machen", "Make private") : t("Öffentlich machen", "Make public"),
              ).then((ok) => (ok ? update({ private: v === "private" }) : null))
            }
          />
        </Row>
      </div>

      <LinkedPage ctx={ctx} channel={channel} update={update} />

      {(manage && !channel.general) || channel.mayDelete ? (
        <div className="cs-group cs-danger">
          <h4 className="cs-group-title">{t("Gefahrenzone", "Danger zone")}</h4>
          {manage && !channel.general && (
            <Row
              label={channel.archived ? t("Kanal wiederherstellen", "Restore channel") : t("Kanal archivieren", "Archive channel")}
              hint={channel.archived ? t("Dann lässt sich darin wieder schreiben.", "Then people can write in it again.") : t("Niemand schreibt mehr darin; der Verlauf bleibt lesbar.", "Nobody writes in it any more; the history stays readable.")}
            >
              <button
                type="button"
                className="button cs-danger-button"
                onClick={() =>
                  void (channel.archived ? Promise.resolve(true) : confirmDanger(t("Diesen Kanal archivieren?", "Archive this channel?"), t("Archivieren", "Archive"))).then(async (ok) => {
                    if (ok && (await update({ archived: !channel.archived })) && !channel.archived) onClose();
                  })
                }
              >
                <Archive size={15} aria-hidden="true" />
                {channel.archived ? t("Wiederherstellen", "Restore") : t("Archivieren", "Archive")}
              </button>
            </Row>
          )}
          {channel.mayDelete && (
            <Row label={t("Kanal löschen", "Delete channel")} hint={t("Mit allen Nachrichten und Dateien – das lässt sich nicht rückgängig machen.", "With all messages and files – this can't be undone.")}>
              <button
                type="button"
                className="button cs-danger-button"
                onClick={() =>
                  void confirmDanger(t("Diesen Kanal mit allen Nachrichten löschen?", "Delete this channel with all its messages?"), t("Löschen", "Delete")).then(async (ok) => {
                    if (!ok) return;
                    try {
                      await api("/api/command", { action: "chat.channel.delete", channelId: channel.id });
                      onLeft();
                    } catch (e) {
                      reportError(e);
                    }
                  })
                }
              >
                <Trash size={15} aria-hidden="true" />
                {t("Löschen", "Delete")}
              </button>
            </Row>
          )}
        </div>
      ) : null}
      {picking && (
        <Modal open sheet title={t("Symbol des Kanals", "Channel icon")} onClose={() => setPicking(false)} className="cs-emoji-dialog">
          {channel.icon && (
            <div className="cs-emoji-remove">
              <button
                type="button"
                className="button compact"
                onClick={() =>
                  void update({ icon: null }).then(() => setPicking(false))
                }
              >
                <X size={14} aria-hidden="true" />
                {t("Symbol entfernen", "Remove icon")}
              </button>
            </div>
          )}
          <EmojiPicker
            selected={channel.icon || undefined}
            onSelect={async (emoji) => {
              if (await update({ icon: emoji })) setPicking(false);
            }}
          />
        </Modal>
      )}
    </section>
  );
}

// "Verknüpfte Seite": a page or database pinned to the channel, shown in
// its header to everyone who may read it.
function LinkedPage({ ctx, channel, update }: { ctx: ChatContext; channel: ChannelSummary; update: Update }) {
  const t = useT();
  const id = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const linked = channel.linkedPage;
  const known = linked ? ctx.pages.find((p) => p.id === linked.id) : undefined;
  const linkedTitle = known?.title || linked?.title || t("Ohne Titel", "Untitled");
  const matches = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return [];
    return ctx.pages.filter((p) => p.title.toLocaleLowerCase().includes(q) && p.id !== linked?.id).slice(0, 8);
  }, [ctx.pages, query, linked?.id]);
  return (
    <div className="cs-group">
      <h4 className="cs-group-title">{t("Verknüpfte Seite", "Linked page")}</h4>
      <Row
        label={t("Seite im Kanal", "Page in the channel")}
        hint={t("Erscheint oben im Kanal als Lesezeichen – nur für alle, die die Seite lesen dürfen.", "Shows at the top of the channel as a bookmark – only for people who may read the page.")}
        wide
      >
        <div className="cs-linked">
          {linked ? (
            <div className="cs-linked-page">
              <PageIcon name={known?.icon || linked.icon || (linked.kind === "database" ? "table" : "file")} size={16} />
              <button type="button" className="text-button cs-linked-title" onClick={() => ctx.onOpenPage(linked.id, null)}>
                {linkedTitle}
              </button>
              {channel.mayManage && (
                <button type="button" className="icon-button" aria-label={t("Verknüpfung entfernen", "Remove link")} title={t("Verknüpfung entfernen", "Remove link")} onClick={() => void update({ linkedPageId: null })}>
                  <X size={14} />
                </button>
              )}
            </div>
          ) : (
            !channel.mayManage && <p className="cs-empty">{t("Keine Seite verknüpft.", "No page linked.")}</p>
          )}
          {channel.mayManage && (
            <div className="cs-page-search">
              <LinkSimple size={15} aria-hidden="true" className="cs-page-search-icon" />
              <input
                className="input"
                type="search"
                role="combobox"
                aria-expanded={open && matches.length > 0}
                aria-controls={`${id}-pages`}
                aria-label={linked ? t("Andere Seite verknüpfen", "Link another page") : t("Seite verknüpfen", "Link a page")}
                placeholder={linked ? t("Andere Seite suchen …", "Search another page…") : t("Seite oder Datenbank suchen …", "Search a page or database…")}
                value={query}
                onFocus={() => setOpen(true)}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setOpen(true);
                }}
              />
              {open && matches.length > 0 && (
                <ul className="cs-page-results" id={`${id}-pages`} role="listbox" aria-label={t("Seiten", "Pages")}>
                  {matches.map((p) => (
                    <li key={p.id} role="option" aria-selected={false}>
                      <button
                        type="button"
                        onClick={() =>
                          void update({ linkedPageId: p.id }).then(() => {
                            setQuery("");
                            setOpen(false);
                          })
                        }
                      >
                        <PageIcon name={p.icon || (p.kind === "database" ? "table" : "file")} size={16} />
                        <span>{p.title || t("Ohne Titel", "Untitled")}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </Row>
    </div>
  );
}

// ---- Mitglieder ----

function MembersSection({
  ctx,
  channel,
  status,
  save,
  refresh,
  onLeft,
}: {
  ctx: ChatContext;
  channel: ChannelSummary;
  status: SaveStatus;
  save: Save;
  refresh: () => Promise<ChannelSummary>;
  onLeft: () => void;
}) {
  const t = useT();
  const [people, setPeople] = useState<ChannelPerson[] | null>(null);
  const [more, setMore] = useState(false);
  const [adding, setAdding] = useState<string[]>([]);
  const load = useCallback(async () => {
    try {
      const answer = await api<{ people: ChannelPerson[]; more: boolean }>(`/api/chat/people?channel=${channel.id}`);
      setPeople(answer.people);
      setMore(answer.more);
    } catch (e) {
      reportError(e);
    }
  }, [channel.id]);
  useEffect(() => {
    void load();
  }, [load]);
  const isChannel = channel.kind === "channel";
  const membersEditable = isChannel && channel.private;
  const candidates = useMemo(() => ctx.members.filter((m) => !m.guest && !(people ?? []).some((p) => p.id === m.id)), [ctx.members, people]);
  const act = async (body: Record<string, unknown>) => {
    const result = await save(body);
    if (result) await load();
    return result;
  };
  const reason = (p: ChannelPerson) =>
    p.admin === "space" ? t("Verwaltet den Bereich", "Manages the space") : p.admin === "creator" ? t("Hat den Kanal angelegt", "Created the channel") : p.admin === "promoted" ? t("Kanal-Admin", "Channel admin") : null;
  const leave = () =>
    void confirmDanger(
      channel.kind === "direct" || channel.private ? t("Diese Unterhaltung verlassen?", "Leave this conversation?") : t("Diesen Kanal verlassen? Du kannst ihm jederzeit wieder beitreten.", "Leave this channel? You can join it again at any time."),
      t("Verlassen", "Leave"),
    ).then(async (ok) => {
      if (!ok) return;
      try {
        await api("/api/command", { action: "chat.channel.leave", channelId: channel.id });
        onLeft();
      } catch (e) {
        reportError(e);
      }
    });
  return (
    <section className="cs-section">
      <SectionHead
        title={t("Mitglieder", "Members")}
        hint={
          !isChannel
            ? t("Wer in dieser Direktnachricht ist.", "Who is in this direct message.")
            : channel.private
              ? t("Nur Mitglieder sehen diesen privaten Kanal.", "Only members see this private channel.")
              : t("Öffentlich: Alle, die den Bereich lesen dürfen, sehen den Kanal und können ihm beitreten.", "Public: everyone who may read the space sees the channel and can join it.")
        }
        status={status}
      />
      <div className="cs-group">
        <Row
          inline
          label={channel.joined ? t("Du bist dabei", "You're in") : t("Du bist nicht beigetreten", "You haven't joined")}
          hint={
            channel.joined
              ? channel.general
                ? t("„Allgemein“ verlässt niemand.", "Nobody leaves “General”.")
                : undefined
              : t("Der Kanal steht nicht in deiner Liste und meldet nur, wenn dich jemand persönlich erwähnt.", "The channel isn't in your list and only notifies you when someone mentions you personally.")
          }
        >
          {channel.joined ? (
            !channel.general && (
              <button type="button" className="button" onClick={leave}>
                <SignOut size={15} aria-hidden="true" />
                {t("Verlassen", "Leave")}
              </button>
            )
          ) : (
            <button type="button" className="button primary" onClick={() => void act({ action: "chat.channel.join", channelId: channel.id }).then(() => refresh())}>
              {t("Beitreten", "Join")}
            </button>
          )}
        </Row>
      </div>
      {membersEditable && channel.mayPost && (
        <div className="cs-group cs-add">
          <PeoplePicker
            people={candidates}
            chosen={adding}
            onChange={setAdding}
            max={MEMBERS_ADDED}
            label={t("Mitglieder hinzufügen", "Add members")}
            full={t(`Höchstens ${MEMBERS_ADDED} auf einmal.`, `At most ${MEMBERS_ADDED} at once.`)}
            workspaceId={ctx.workspaceId}
          />
          <div className="cs-add-actions">
            <button
              type="button"
              className="button primary"
              disabled={!adding.length}
              onClick={() =>
                void act({ action: "chat.channel.members", channelId: channel.id, add: adding }).then((r) => {
                  if (r) setAdding([]);
                })
              }
            >
              {adding.length > 1 ? t(`${adding.length} hinzufügen`, `Add ${adding.length}`) : t("Hinzufügen", "Add")}
            </button>
          </div>
        </div>
      )}
      <div className="cs-group">
        <h4 className="cs-group-title">
          {people ? (more ? t(`Mehr als ${people.length} Personen`, `More than ${people.length} people`) : people.length === 1 ? t("1 Person", "1 person") : t(`${people.length} Personen`, `${people.length} people`)) : t("Lädt …", "Loading…")}
        </h4>
        <ul className="cs-people" aria-label={t("Mitglieder", "Members")}>
          {(people ?? []).map((p) => {
            const why = reason(p);
            return (
              <li key={p.id} className="cs-person">
                <Avatar name={p.name} userId={p.id} />
                <span className="cs-person-text">
                  <span className="cs-person-name">
                    {p.name}
                    {p.id === ctx.me.id && <span className="muted"> {t("(du)", "(you)")}</span>}
                  </span>
                  {why && (
                    <span className="cs-person-role">
                      <ShieldCheck size={12} aria-hidden="true" /> {p.admin === "promoted" ? why : `${t("Kanal-Admin", "Channel admin")} · ${why}`}
                    </span>
                  )}
                </span>
                <span className="cs-person-actions">
                  {isChannel && channel.mayAdmin && p.admin === null && (
                    <button type="button" className="button compact" onClick={() => void act({ action: "chat.channel.admins", channelId: channel.id, add: [p.id] })}>
                      {t("Zum Admin machen", "Make admin")}
                    </button>
                  )}
                  {isChannel && channel.mayAdmin && p.admin === "promoted" && (
                    <button type="button" className="button compact" onClick={() => void act({ action: "chat.channel.admins", channelId: channel.id, remove: [p.id] })}>
                      {t("Admin entfernen", "Remove admin")}
                    </button>
                  )}
                  {membersEditable && channel.mayManage && p.id !== ctx.me.id && (
                    <button
                      type="button"
                      className="button compact"
                      aria-label={t(`${p.name} aus dem Kanal entfernen`, `Remove ${p.name} from the channel`)}
                      onClick={() =>
                        void confirmDanger(t(`${p.name} aus dem Kanal entfernen?`, `Remove ${p.name} from the channel?`), t("Entfernen", "Remove")).then(
                          (ok) => (ok ? act({ action: "chat.channel.members", channelId: channel.id, remove: [p.id] }) : null),
                        )
                      }
                    >
                      {t("Entfernen", "Remove")}
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        {isChannel && (
          <p className="cs-foot-note">
            {t(
              "Kanal-Admins sind, wer den Bereich verwaltet, wer den Kanal angelegt hat, und wen ein Kanal-Admin dazu macht. Sie legen die Rechte fest.",
              "Channel admins are the people who manage the space, whoever created the channel and anyone a channel admin promotes. They set the permissions.",
            )}
          </p>
        )}
      </div>
    </section>
  );
}

// ---- Rechte ----

function RightsSection({ channel, status, update }: { channel: ChannelSummary; status: SaveStatus; update: Update }) {
  const t = useT();
  const id = useId();
  const r = channel.rules;
  const locked = !channel.mayAdmin;
  const slowLabel = (s: number) =>
    s % 3600 === 0
      ? s === 3600
        ? t("1 Stunde", "1 hour")
        : t(`${s / 3600} Stunden`, `${s / 3600} hours`)
      : s % 60 === 0
        ? s === 60
          ? t("1 Minute", "1 minute")
          : t(`${s / 60} Minuten`, `${s / 60} minutes`)
        : t(`${s} Sekunden`, `${s} seconds`);
  return (
    <section className="cs-section">
      <SectionHead title={t("Rechte", "Permissions")} hint={t("Wer in diesem Kanal was darf. Kanal-Admins dürfen immer alles.", "Who may do what in this channel. Channel admins may always do everything.")} status={status} />
      {locked && <Note>{t("Diese Rechte ändern die Kanal-Admins.", "Channel admins change these permissions.")}</Note>}
      <div className="cs-group">
        <h4 className="cs-group-title">{t("Schreiben", "Posting")}</h4>
        <Row label={t("Wer neue Beiträge schreibt", "Who writes new posts")} wide>
          <ChoiceCards<PostRule>
            name={`${id}-post`}
            label={t("Wer neue Beiträge schreibt", "Who writes new posts")}
            value={r.post}
            disabled={locked}
            onPick={(v) => update({ postRule: v })}
            options={[
              { value: "all", title: t("Alle mit Zugriff", "Everyone with access"), hint: t("Wer den Kanal lesen darf, schreibt auch.", "Whoever may read the channel also writes.") },
              { value: "editors", title: t("Nur Bearbeiter", "Editors only"), hint: t("Wer den Bereich bearbeiten darf, und Kanal-Admins.", "People who may edit the space, and channel admins.") },
              { value: "admins", title: t("Nur Kanal-Admins", "Channel admins only"), hint: t("Ein Ankündigungskanal: Die anderen lesen und reagieren.", "An announcement channel: the others read and react.") },
            ]}
          />
        </Row>
        <Row inline
          label={t("Threads erzwingen", "Replies in threads only")}
          hint={t("Antworten gehen nur in Threads, nie zusätzlich in den Kanal. In Threads antworten alle, die hier schreiben dürfen – auch wenn neue Beiträge oben eingeschränkt sind.", "Replies go only into threads, never also to the channel. Everyone who may write here replies in threads – even when new posts are limited above.")}
        >
          <Switch checked={r.threadsOnly} disabled={locked} label={t("Threads erzwingen", "Replies in threads only")} onChange={(on) => void update({ threadsOnly: on })} />
        </Row>
        <Row label={t("Langsamer Modus", "Slow mode")} htmlFor={`${id}-slow`} hint={t("Höchstens eine Nachricht pro Person in dieser Zeit. Kanal-Admins sind ausgenommen.", "At most one message per person in this time. Channel admins are exempt.")}>
          <select id={`${id}-slow`} className="input control-md" value={r.slowMode ?? ""} disabled={locked} onChange={(e) => void update({ slowMode: e.target.value ? Number(e.target.value) : null })}>
            <option value="">{t("Aus", "Off")}</option>
            {[...new Set([...SLOW_MODE_CHOICES, ...(r.slowMode ? [r.slowMode] : [])])]
              .sort((a, b) => a - b)
              .map((s) => (
                <option key={s} value={s}>
                  {slowLabel(s)}
                </option>
              ))}
          </select>
        </Row>
      </div>
      <div className="cs-group">
        <h4 className="cs-group-title">{t("Erwähnungen und Anrufe", "Mentions and calls")}</h4>
        <Row label={t("@channel verwenden", "Use @channel")} hint={t("Benachrichtigt alle im Kanal auf einmal.", "Notifies everyone in the channel at once.")}>
          <Segmented<MentionRule>
            name={`${id}-mention`}
            label={t("@channel verwenden", "Use @channel")}
            value={r.mention}
            disabled={locked}
            onPick={(v) => update({ mentionRule: v })}
            options={[
              { value: "all", title: t("Alle", "Everyone") },
              { value: "admins", title: t("Nur Admins", "Admins only") },
            ]}
          />
        </Row>
        <Row label={t("Anrufe starten", "Start calls")} hint={t("An einem laufenden Anruf nehmen trotzdem alle teil, die den Kanal lesen.", "Everyone who reads the channel can still join a running call.")}>
          <Segmented<CallRule>
            name={`${id}-call`}
            label={t("Anrufe starten", "Start calls")}
            value={r.call}
            disabled={locked}
            onPick={(v) => update({ callRule: v })}
            options={[
              { value: "all", title: t("Alle", "Everyone") },
              { value: "editors", title: t("Bearbeiter", "Editors") },
              { value: "none", title: t("Niemand", "Nobody") },
            ]}
          />
        </Row>
      </div>
    </section>
  );
}

// ---- Benachrichtigungen ----

function NotifySection({ ctx, channel, status, save, showTyping }: { ctx: ChatContext; channel: ChannelSummary; status: SaveStatus; save: Save; showTyping: boolean }) {
  const t = useT();
  const id = useId();
  const notify = (fields: Record<string, unknown>) => save({ action: "chat.notify", channelId: channel.id, ...fields });
  const until = channel.mutedUntil ? new Date(channel.mutedUntil) : null;
  const untilText = until ? until.toLocaleString(LOCALE_TAG, { weekday: "short", hour: "2-digit", minute: "2-digit" }) : "";
  return (
    <section className="cs-section">
      <SectionHead title={t("Benachrichtigungen", "Notifications")} hint={t("Nur für dich – die anderen merken davon nichts.", "Just for you – nobody else notices.")} status={status} />
      <div className="cs-group">
        <h4 className="cs-group-title">{t("Benachrichtige mich bei", "Notify me about")}</h4>
        <div className="cs-block">
          <ChoiceCards<NotifyLevel>
            name={`${id}-level`}
            label={t("Benachrichtige mich bei", "Notify me about")}
            value={channel.notify}
            onPick={(v) => notify({ level: v })}
            options={[
              { value: "all", title: t("Allen Nachrichten", "All messages"), hint: t("Jede neue Nachricht meldet sich.", "Every new message notifies you.") },
              { value: "mentions", title: t("Nur Erwähnungen", "Mentions only"), hint: t("Wenn dich jemand erwähnt oder in deinem Thread antwortet.", "When someone mentions you or replies in your thread.") },
              { value: "muted", title: t("Stumm", "Muted"), hint: t("Nichts – auch keine Erwähnungen.", "Nothing – not even mentions.") },
            ]}
          />
          {channel.notifyOwn ? (
            <button type="button" className="text-button cs-reset" onClick={() => void notify({ level: null })}>
              {t("Auf Standard zurücksetzen", "Reset to default")}
            </button>
          ) : (
            <small>{t("Gerade der Standard dieser Unterhaltung.", "Currently this conversation's default.")}</small>
          )}
        </div>
        <Row
          label={t("Eine Weile stumm", "Mute for a while")}
          hint={until ? t(`Stumm bis ${untilText}. Danach wieder wie oben eingestellt.`, `Muted until ${untilText}. Then as set above again.`) : t("Danach meldet sich die Unterhaltung wieder wie oben eingestellt.", "Afterwards the conversation notifies you as set above again.")}
        >
          {until ? (
            <button type="button" className="button" onClick={() => void notify({ mutedUntil: null })}>
              {t("Aufheben", "Unmute")}
            </button>
          ) : (
            <span className="cs-buttons">
              <button type="button" className="button" onClick={() => void notify({ mutedUntil: snoozeEnd("hour", new Date()) })}>
                {t("1 Stunde", "1 hour")}
              </button>
              <button type="button" className="button" onClick={() => void notify({ mutedUntil: snoozeEnd("morning", new Date()) })}>
                {t("Bis morgen 8:00", "Until 8:00 tomorrow")}
              </button>
            </span>
          )}
        </Row>
      </div>
      <div className="cs-group">
        <h4 className="cs-group-title">{t("Für alle deine Unterhaltungen", "For all your conversations")}</h4>
        <Row inline label={t("Anzeigen, wenn ich schreibe", "Show when I'm typing")} hint={t("Aus, sehen die anderen nicht, dass du gerade schreibst.", "Off, the others don't see that you're typing.")}>
          <Switch
            checked={showTyping}
            label={t("Anzeigen, wenn ich schreibe", "Show when I'm typing")}
            onChange={(on) => void save({ action: "chat.showTyping", on }).then((r) => r && patchChatList(ctx.workspaceId, { showTyping: on }))}
          />
        </Row>
        {channel.kind === "direct" && (
          <Row inline label={t("Lesebestätigungen", "Read receipts")} hint={t("Gilt für alle deine Direktnachrichten: Aus, siehst du auch nicht, was die anderen gelesen haben.", "Applies to all your direct messages: off, you also don't see what the others have read.")}>
            <Switch checked={channel.receipts !== undefined} label={t("Lesebestätigungen", "Read receipts")} onChange={(on) => void save({ action: "chat.receipts", on })} />
          </Row>
        )}
      </div>
    </section>
  );
}

// ---- Verlauf ----

function HistorySection({ channel, status, update, workspaceDays }: { channel: ChannelSummary; status: SaveStatus; update: Update; workspaceDays: number | null }) {
  const t = useT();
  const id = useId();
  const days = (n: number) => (n === 1 ? t("1 Tag", "1 day") : n % 365 === 0 ? (n === 365 ? t("1 Jahr", "1 year") : t(`${n / 365} Jahre`, `${n / 365} years`)) : t(`${n} Tage`, `${n} days`));
  const workspaceText = workspaceDays === null ? t("für immer", "forever") : days(workspaceDays);
  const choices = [...new Set([...RETENTION_CHOICES, ...(channel.rules.retentionDays ? [channel.rules.retentionDays] : [])])].filter((d) => workspaceDays === null || d <= workspaceDays).sort((a, b) => a - b);
  const exportHref = (format: "md" | "json") => `/api/chat/export?channel=${channel.id}&format=${format}`;
  return (
    <section className="cs-section">
      <SectionHead title={t("Verlauf", "History")} hint={t("Wie lange Nachrichten bleiben, und der Verlauf als Datei.", "How long messages stay, and the history as a file.")} status={status} />
      {channel.kind === "channel" && (
        <div className="cs-group">
          <h4 className="cs-group-title">{t("Aufbewahrung", "Retention")}</h4>
          <Row
            label={t("Nachrichten aufbewahren", "Keep messages")}
            htmlFor={`${id}-retention`}
            hint={
              channel.mayAdmin
                ? t(`Der Arbeitsbereich bewahrt sie ${workspaceText} auf; ein Kanal höchstens so lange. Ältere Nachrichten werden gelöscht.`, `The workspace keeps them ${workspaceText}; a channel at most as long. Older messages are deleted.`)
                : t("Das legen die Kanal-Admins fest, höchstens so lange wie der Arbeitsbereich.", "Channel admins set this, at most as long as the workspace.")
            }
          >
            <select
              id={`${id}-retention`}
              className="input control-md"
              value={channel.rules.retentionDays ?? ""}
              disabled={!channel.mayAdmin}
              onChange={(e) => void update({ retentionDays: e.target.value ? Number(e.target.value) : null })}
            >
              <option value="">{t("Wie der Arbeitsbereich", "As the workspace")}</option>
              {choices.map((d) => (
                <option key={d} value={d}>
                  {days(d)}
                </option>
              ))}
            </select>
          </Row>
        </div>
      )}
      <div className="cs-group">
        <h4 className="cs-group-title">{t("Exportieren", "Export")}</h4>
        <Row
          label={t("Verlauf herunterladen", "Download the history")}
          hint={
            channel.encrypted
              ? t("Nicht für Ende-zu-Ende verschlüsselte Bereiche: Der Server kann ihre Nachrichten nicht lesen.", "Not for end-to-end encrypted spaces: the server can't read their messages.")
              : t("Alle Nachrichten mit Threads, so wie du sie lesen darfst. Markdown zum Lesen, JSON für andere Programme.", "All messages with their threads, as you may read them. Markdown for reading, JSON for other programs.")
          }
        >
          {!channel.encrypted && (
            <span className="cs-buttons">
              <a className="button" href={exportHref("md")} download>
                <FileText size={15} aria-hidden="true" />
                Markdown
              </a>
              <a className="button" href={exportHref("json")} download>
                <FileText size={15} aria-hidden="true" />
                JSON
              </a>
            </span>
          )}
        </Row>
      </div>
    </section>
  );
}
