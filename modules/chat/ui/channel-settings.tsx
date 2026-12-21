"use client";
// A conversation's settings (#951, schema 185): one dialog with five
// sections – Allgemein (name, icon, topic, description, public/private,
// the linked page, archive and delete), Mitglieder (who is in it, channel
// admins, adding and removing, joining and leaving), Rechte (who posts,
// threads only, slow mode, @channel, calls), Benachrichtigungen (one's own
// level, a snooze, typing and read receipts), Verlauf (retention and
// export) and, for channel admins, Webhooks (incoming webhooks, #1234,
// modules/chat/chat-webhooks.ts). A left section list on wide screens, tabs on top on phones.
// Everyone sees every section that concerns them; what they may not change
// is shown, not offered (the server decides the same, modules/chat/chat-rules.ts).
// Single choices save at once with a "Gespeichert" next to the section's
// heading; the name, topic and description save together.
import { displayDateTime } from "@/modules/shared/display-date";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { formatClockTime } from "@/modules/ui/clock";
import { useCallback, useId, useRef, useState, useMemo } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { Archive, ArrowsClockwise, Bell, ClockCounterClockwise, Copy, FileText, GearSix, Hash, LinkSimple, Lock, ShieldCheck, SignOut, Trash, UsersThree, WebhooksLogo, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { classifyError } from "@/modules/shared/error-kinds";
import { redactSecrets } from "@/modules/platform/redact";
import { ApiError, Avatar, Modal, PageIcon, api, friendlyError, reportError } from "@/modules/ui/ui/ui";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { Switch, useSaveState, type SaveStatus } from "@/modules/ui/ui/form-primitives";
import { ChoiceCards, Segmented, SettingsDialog, SettingsFooter, SettingsGroup, SettingsNote as Note, SettingsRow as Row, SettingsSection as Section, type SettingsSectionItem } from "@/modules/settings-kit/ui/settings-dialog";
import { patchChatList, useChatList } from "./chat-store";
import { NAME_PART, useChatWords } from "./chat-names";
import { encryptChat } from "@/modules/auth/ui/e2ee-store";
import { PeoplePicker } from "./people-picker";
import type { ChatContext } from "@/modules/chat/ui/chat-context";
import { CHAT_LIMITS, conversationTitle } from "@/modules/chat/chat-client";
import { SLOW_MODE_CHOICES, snoozeEnd, type CallRule, type MentionRule, type PostRule } from "@/modules/chat/chat-rules";
import type { ChannelSummary } from "@/modules/chat/chat";
import type { NotifyLevel } from "@/modules/chat/chat-access";
import { cn } from "@/modules/ui/cn";

// A member's actions: quieter and smaller than the dialog's buttons.
const PERSON_BUTTON = "button compact px-2.5 py-1 text-sm-plus text-secondary-text";
const BUTTONS = "inline-flex flex-wrap gap-2";
const FOOT_NOTE = "m-0 border-t border-t-border px-4 py-3 text-sm leading-normal text-muted-foreground";
import type { ChannelPerson } from "@/modules/chat/chat-settings";
import type { ChatWebhookView } from "@/modules/chat/chat-webhooks";
import { copyRefusedText, copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { PresenceDot, usePresence, usePresenceWords } from "./presence";

const EmojiPicker = dynamic(() => import("@/modules/ui/ui/emoji-picker"), { ssr: false });

// How many people one request adds to a private channel.
const MEMBERS_ADDED = 50;
// The retention a channel offers (days), as far as the workspace allows.
const RETENTION_CHOICES = [1, 7, 30, 90, 180, 365, 730] as const;

export type SettingsSection = "general" | "members" | "rights" | "notify" | "history" | "webhooks";

function settingsFailure(cause: unknown) {
  const { kind, detail } = classifyError(cause instanceof Error ? cause : null);
  const refusal = cause instanceof ApiError && !cause.transient && cause.status >= 400 && cause.status < 500;
  return refusal && detail && redactSecrets(detail) === detail ? { kind, detail } : { kind };
}

function reportSettingsFailure(cause: unknown) {
  if (cause instanceof Error && cause.name === "AbortError") return;
  reportError(settingsFailure(cause));
}

function runSettingsAction(action: Promise<unknown>) {
  action.catch(reportSettingsFailure);
}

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
  const [channel, setChannel] = useState(initial);
  const [status, run] = useSaveState();
  const list = useChatList(ctx.workspaceId, ctx.me.id).list;
  const words = useChatWords(useMemo(() => [channel], [channel]));
  const title = conversationTitle(channel, ctx.me.id, words);
  const isChannel = channel.kind === "channel";
  const sections = (
        [
          isChannel && { id: "general", label: t("Allgemein", "General"), icon: GearSix },
          { id: "members", label: t("Mitglieder", "Members"), icon: UsersThree },
          isChannel && { id: "rights", label: t("Rechte", "Permissions"), icon: ShieldCheck },
          { id: "notify", label: t("Benachrichtigungen", "Notifications"), icon: Bell },
          { id: "history", label: t("Verlauf", "History"), icon: ClockCounterClockwise },
          // Incoming webhooks: channel admins of unencrypted spaces.
          isChannel && channel.mayAdmin && !channel.encrypted && { id: "webhooks", label: t("Webhooks", "Webhooks"), icon: WebhooksLogo },
        ] satisfies (false | SettingsSectionItem<SettingsSection>)[]
      ).filter((section) => section !== false);
  const [section, setSection] = useState<SettingsSection>(firstSection && sections.some((s) => s.id === firstSection) ? firstSection : sections[0].id);

  // The conversation as the server sees it now, after a change.
  const refresh = async () => {
    const fresh = await api<ChannelSummary>(`/api/chat/channel?id=${channel.id}`);
    setChannel(fresh);
    onChanged();
    return fresh;
  };
  // A command that saves at once: "Speichert …", then "Gespeichert".
  const save = async (body: SettingsCommand) => {
    const result = await run(async () => {
      try {
        const answer = await api<SettingsAnswer>("/api/command", body);
        await refresh();
        return answer;
      } catch (cause) {
        throw new Error(friendlyError(settingsFailure(cause)));
      }
    });
    if (result === undefined) return null;
    return result;
  };
  const update = (fields: ChannelFields) => save({ action: "chat.channel.update", channelId: channel.id, ...fields });

  return (
    <SettingsDialog
      title={isChannel ? t("Kanaleinstellungen", "Channel settings") : t("Einstellungen der Unterhaltung", "Conversation settings")}
      subtitle={isChannel ? `#${title}` : title}
      onClose={onClose}
      sections={sections}
      section={section}
      onSection={setSection}
    >
      {section === "general" && <GeneralSection ctx={ctx} channel={channel} title={title} status={status} update={update} onLeft={onLeft} onClose={onClose} />}
      {section === "members" && <MembersSection ctx={ctx} channel={channel} status={status} save={save} refresh={refresh} onLeft={onLeft} />}
      {section === "rights" && <RightsSection channel={channel} status={status} update={update} />}
      {section === "notify" && <NotifySection ctx={ctx} channel={channel} status={status} save={save} showTyping={list?.showTyping !== false} />}
      {section === "history" && <HistorySection channel={channel} status={status} update={update} workspaceDays={list?.retentionDays ?? null} />}
      {section === "webhooks" && <WebhooksSection channel={channel} />}
    </SettingsDialog>
  );
}

type ChannelFields = {
  name?: string;
  nameCipher?: string;
  topic?: string | null;
  description?: string | null;
  icon?: string | null;
  private?: boolean;
  archived?: boolean;
  linkedPageId?: string | null;
  postRule?: PostRule;
  mentionRule?: MentionRule;
  callRule?: CallRule;
  threadsOnly?: boolean;
  slowMode?: number | null;
  retentionDays?: number | null;
  voice?: boolean;
};
type NotifyFields = { level: NotifyLevel | null } | { mutedUntil: number | null };
type MemberCommand = { action: "chat.channel.members" | "chat.channel.admins"; channelId: string } & ({ add: string[] } | { remove: string[] });
type SettingsCommand =
  | ({ action: "chat.channel.update"; channelId: string } & ChannelFields)
  | ({ action: "chat.notify"; channelId: string } & NotifyFields)
  | MemberCommand
  | { action: "chat.channel.join"; channelId: string }
  | { action: "chat.showTyping" | "chat.receipts"; on: boolean };
type ChannelPeople = { people: ChannelPerson[]; more: boolean };
type SettingsAnswer = { ok: boolean } | ChannelPeople | { notify: NotifyLevel; own: boolean; mutedUntil: number | null } | { showTyping: boolean } | { receipts: boolean };
type Save = (body: SettingsCommand) => Promise<SettingsAnswer | null>;
type Update = (fields: ChannelFields) => Promise<SettingsAnswer | null>;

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
    const work = async () => {
      const fields: ChannelFields = {};
      if (!channel.general && name.trim() !== title)
        Object.assign(fields, encrypted && channel.spaceId ? { nameCipher: await encryptChat(channel.spaceId, channel.id, NAME_PART, name.trim()) } : { name: name.trim() });
      if (!encrypted) {
        if (topic.trim() !== (channel.topic ?? "")) fields.topic = topic.trim() || null;
        if (description.trim() !== (channel.description ?? "")) fields.description = description.trim() || null;
      }
      await update(fields);
    };
    await work().finally(() => {
      setBusy(false);
    });
  };
  const changeIcon = async (icon: string | null) => {
    if (await update({ icon })) setPicking(false);
  };
  return (
    <Section title={t("Allgemein", "General")} hint={t("Wie der Kanal heißt und worum es geht.", "What the channel is called and what it's about.")} status={status}>
      {!manage && <Note>{t("Diese Angaben ändert, wer den Bereich bearbeiten darf, und die Kanal-Admins.", "These details are changed by people who may edit the space and by channel admins.")}</Note>}
      <SettingsGroup
        title={t("Name und Beschreibung", "Name and description")}
        onSubmit={(e) => {
          e.preventDefault();
          runSettingsAction(submit());
        }}
      >
        <Row label={t("Name", "Name")} htmlFor={`${id}-name`} hint={channel.general ? t("„Allgemein“ hat jeder Bereich – sein Name bleibt.", "Every space has “General” – its name stays.") : undefined} wide>
          <div className="flex gap-2">
            <button
              type="button"
              className="inline-flex w-10 flex-none items-center justify-center rounded-[0.375rem] border border-border [background:var(--bg)] text-muted-foreground hover:enabled:[background:var(--hover)]"
              disabled={!manage || encrypted}
              aria-label={channel.icon ? t(`Symbol: ${channel.icon}. Ändern`, `Icon: ${channel.icon}. Change`) : t("Symbol wählen", "Choose an icon")}
              title={encrypted ? t("In verschlüsselten Bereichen haben Kanäle kein Symbol.", "In encrypted spaces channels have no icon.") : t("Symbol", "Icon")}
              onClick={() => setPicking(true)}
            >
              {channel.icon ? <span className="text-[1.25rem] leading-none">{channel.icon}</span> : channel.private ? <Lock size={18} aria-hidden="true" /> : <Hash size={18} aria-hidden="true" />}
            </button>
            <input
              id={`${id}-name`}
              className="input min-w-0 flex-1"
              value={channel.general ? title : name}
              maxLength={CHAT_LIMITS.name}
              required={!channel.general}
              disabled={!manage || channel.general}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
        </Row>
        {!encrypted ? (
          <>
            <Row label={t("Thema", "Topic")} htmlFor={`${id}-topic`} hint={t("Eine Zeile, oben im Kanal.", "One line, at the top of the channel.")} wide>
              <input id={`${id}-topic`} className="input" value={topic} maxLength={CHAT_LIMITS.topic} disabled={!manage} onChange={(e) => setTopic(e.target.value)} placeholder={manage ? t("z. B. Launch am 12. März", "e.g. Launch on 12 March") : ""} />
            </Row>
            <Row label={t("Beschreibung", "Description")} htmlFor={`${id}-description`} hint={t("Wofür der Kanal da ist – für alle, die neu dazukommen.", "What the channel is for – for everyone who joins.")} wide>
              <textarea id={`${id}-description`} className="input min-h-18 resize-y leading-normal" value={description} maxLength={CHAT_LIMITS.description} rows={3} disabled={!manage} onChange={(e) => setDescription(e.target.value)} />
            </Row>
          </>
        ) : (
          <Row label={t("Thema und Beschreibung", "Topic and description")} hint={t("In Ende-zu-Ende verschlüsselten Bereichen nicht möglich: Der Server könnte sie lesen.", "Not possible in end-to-end encrypted spaces: the server could read them.")} />
        )}
        {manage && dirty && (
          <SettingsFooter text={t("Ungespeicherte Änderungen", "Unsaved changes")}>
            <button type="button" className="button" onClick={reset} disabled={busy}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button type="submit" className="button primary" disabled={busy || (!channel.general && !name.trim())}>
              {t("Speichern", "Save")}
            </button>
          </SettingsFooter>
        )}
      </SettingsGroup>

      <SettingsGroup title={t("Sichtbarkeit", "Visibility")}>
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
              ).then((ok) => (ok ? update({ private: v === "private" }) : null)).catch(reportSettingsFailure)
            }
          />
        </Row>
      </SettingsGroup>

      <LinkedPage ctx={ctx} channel={channel} update={update} />

      {(manage && !channel.general) || channel.mayDelete ? (
        <SettingsGroup title={t("Gefahrenzone", "Danger zone")} danger>
          {manage && !channel.general && (
            <Row
              label={channel.archived ? t("Kanal wiederherstellen", "Restore channel") : t("Kanal archivieren", "Archive channel")}
              hint={channel.archived ? t("Dann lässt sich darin wieder schreiben.", "Then people can write in it again.") : t("Niemand schreibt mehr darin; der Verlauf bleibt lesbar.", "Nobody writes in it any more; the history stays readable.")}
            >
              <button
                type="button"
                className="button sd-danger-button"
                onClick={() =>
                  runSettingsAction((channel.archived ? Promise.resolve(true) : confirmDanger(t("Diesen Kanal archivieren?", "Archive this channel?"), t("Archivieren", "Archive"))).then(async (ok) => {
                    if (ok && (await update({ archived: !channel.archived })) && !channel.archived) onClose();
                  }))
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
                className="button sd-danger-button"
                onClick={() =>
                  runSettingsAction(confirmDanger(t("Diesen Kanal mit allen Nachrichten löschen?", "Delete this channel with all its messages?"), t("Löschen", "Delete")).then(async (ok) => {
                    if (!ok) return;
                    await api("/api/command", { action: "chat.channel.delete", channelId: channel.id });
                    onLeft();
                  }))
                }
              >
                <Trash size={15} aria-hidden="true" />
                {t("Löschen", "Delete")}
              </button>
            </Row>
          )}
        </SettingsGroup>
      ) : null}
      {picking && (
        <Modal open sheet title={t("Symbol des Kanals", "Channel icon")} onClose={() => setPicking(false)}>
          {channel.icon && (
            <div className="mb-2 flex justify-end">
              <button
                type="button"
                className="button compact"
                onClick={() => runSettingsAction(changeIcon(null))}
              >
                <X size={14} aria-hidden="true" />
                {t("Symbol entfernen", "Remove icon")}
              </button>
            </div>
          )}
          <EmojiPicker
            selected={channel.icon || undefined}
            onSelect={(emoji) => changeIcon(emoji).catch(reportSettingsFailure)}
          />
        </Modal>
      )}
    </Section>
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
    <SettingsGroup title={t("Verknüpfte Seite", "Linked page")}>
      <Row
        label={t("Seite im Kanal", "Page in the channel")}
        hint={t("Erscheint oben im Kanal als Lesezeichen – nur für alle, die die Seite lesen dürfen.", "Shows at the top of the channel as a bookmark – only for people who may read the page.")}
        wide
      >
        <div className="display-grid gap-2">
          {linked ? (
            <div className="cs-linked-page flex items-center gap-2 rounded-[0.5rem] border border-border bg-hover py-1.5 pr-1.5 pl-3">
              <PageIcon name={known?.icon || linked.icon || (linked.kind === "database" ? "table" : "file")} size={16} />
              <button type="button" className="text-button min-w-0 flex-1 truncate text-left font-medium text-foreground" onClick={() => ctx.onOpenPage(linked.id, null)}>
                {linkedTitle}
              </button>
              {channel.mayManage && (
                <button type="button" className="icon-button" aria-label={t("Verknüpfung entfernen", "Remove link")} title={t("Verknüpfung entfernen", "Remove link")} onClick={() => runSettingsAction(update({ linkedPageId: null }))}>
                  <X size={14} />
                </button>
              )}
            </div>
          ) : (
            !channel.mayManage && <p className="m-0 text-muted-foreground">{t("Keine Seite verknüpft.", "No page linked.")}</p>
          )}
          {channel.mayManage && (
            <div className="relative">
              <LinkSimple size={15} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 [transform:translateY(-50%)] text-muted-foreground" />
              <input
                className="input w-full pl-8.5"
                type="search"
                role="combobox"
                aria-expanded={open && matches.length > 0}
                aria-controls={`${id}-pages`}
                aria-label={linked ? t("Andere Seite verknüpfen", "Link another page") : t("Seite verknüpfen", "Link a page")}
                placeholder={linked ? t("Andere Seite suchen …", "Search another page …") : t("Seite oder Datenbank suchen …", "Search a page or database …")}
                value={query}
                onFocus={() => setOpen(true)}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setOpen(true);
                }}
              />
              {open && matches.length > 0 && (
                <div className="mx-0 mt-1 mb-0 list-none rounded-[0.5rem] border border-border bg-background p-1" id={`${id}-pages`} role="listbox" aria-label={t("Seiten", "Pages")}>
                  {matches.map((p) => (
                    <div key={p.id} role="option" aria-selected={false}>
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 rounded-control [border:0] [background:none] p-2 text-left text-foreground hover:[background:var(--hover)]"
                        onClick={() =>
                          runSettingsAction(update({ linkedPageId: p.id }).then((saved) => {
                            if (!saved) return;
                            setQuery("");
                            setOpen(false);
                          }))
                        }
                      >
                        <PageIcon name={p.icon || (p.kind === "database" ? "table" : "file")} size={16} />
                        <span>{p.title || t("Ohne Titel", "Untitled")}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </Row>
    </SettingsGroup>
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
  // Who is around, and the state from their calendars ("Im Termin bis
  // 15:00", "Abwesend bis …", #951 and modules/scheduling/calendar-status.ts).
  const presence = usePresence(ctx.workspaceId);
  const presenceWords = usePresenceWords();
  const lifetime = useRef<AbortSignal | null>(null);
  const latest = useRef(0);
  const load = useCallback(async (given?: AbortSignal | null) => {
    const signal = given === undefined ? lifetime.current : given;
    if (!signal || signal.aborted) return;
    lifetime.current = signal;
    const request = ++latest.current;
    const answer = await api<ChannelPeople>(`/api/chat/people?channel=${channel.id}`, undefined, {}, signal);
    if (signal.aborted || latest.current !== request) return;
    setPeople(answer.people);
    setMore(answer.more);
  }, [channel.id]);
  useAbortableTask(load, { onError: reportSettingsFailure });
  const isChannel = channel.kind === "channel";
  const membersEditable = isChannel && channel.private;
  const candidates = ctx.members.filter((m) => !m.guest && !(people ?? []).some((p) => p.id === m.id));
  const act = async (body: MemberCommand) => {
    const result = await save(body);
    if (result) await load().catch(reportSettingsFailure);
    return result;
  };
  const join = async () => {
    const joined = await save({ action: "chat.channel.join", channelId: channel.id });
    const loaded = joined && await load().then(() => true, reportSettingsFailure);
    await refresh().catch((cause) => {
      if (loaded) reportSettingsFailure(cause);
    });
  };
  const reason = (p: ChannelPerson) =>
    p.admin === "space"
      ? t("Verwaltet den Bereich", "Manages the space")
      : p.admin === "creator"
        ? t("Hat den Kanal erstellt", "Created the channel")
        : p.admin === "promoted"
          ? t("Kanal-Admin", "Channel admin")
          : null;
  const leave = () =>
    runSettingsAction(confirmDanger(
      channel.kind === "direct" || channel.private
        ? t("Diese Unterhaltung verlassen?", "Leave this conversation?")
        : t("Diesen Kanal verlassen? Du kannst ihm jederzeit wieder beitreten.", "Leave this channel? You can join it again at any time."),
      t("Verlassen", "Leave"),
    ).then(async (ok) => {
      if (!ok) return;
      await api("/api/command", { action: "chat.channel.leave", channelId: channel.id });
      onLeft();
    }));
  return (
    <Section
      title={t("Mitglieder", "Members")}
      hint={
        !isChannel
          ? t("Wer in dieser Direktnachricht ist.", "Who is in this direct message.")
          : channel.private
            ? t("Nur Mitglieder sehen diesen privaten Kanal.", "Only members see this private channel.")
            : t("Öffentlich: Alle, die den Bereich lesen dürfen, sehen den Kanal und können ihm beitreten.", "Public: everyone who may read the space sees the channel and can join it.")
      }
      status={status}
    >
      <SettingsGroup>
        <Row
          inline
          label={channel.joined ? t("Du bist dabei", "You're in") : t("Du bist nicht beigetreten", "You haven't joined")}
          hint={
            channel.joined
              ? channel.general
                ? t("„Allgemein“ verlässt niemand.", "Nobody leaves “General”.")
                : undefined
              : t(
                  "Der Kanal steht nicht in deiner Liste und meldet nur, wenn dich jemand persönlich erwähnt.",
                  "The channel isn't in your list and only notifies you when someone mentions you personally.",
                )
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
            <button type="button" className="button primary" onClick={() => runSettingsAction(join())}>
              {t("Beitreten", "Join")}
            </button>
          )}
        </Row>
      </SettingsGroup>
      {membersEditable && channel.mayPost && (
        <SettingsGroup className="gap-2 px-4 py-3">
          <PeoplePicker
            people={candidates}
            chosen={adding}
            onChange={setAdding}
            max={MEMBERS_ADDED}
            label={t("Mitglieder hinzufügen", "Add members")}
            full={t(`Höchstens ${MEMBERS_ADDED} auf einmal.`, `At most ${MEMBERS_ADDED} at once.`)}
            workspaceId={ctx.workspaceId}
          />
          <div className="no-select flex justify-end">
            <button
              type="button"
              className="button primary"
              disabled={!adding.length}
              onClick={() =>
                runSettingsAction(act({ action: "chat.channel.members", channelId: channel.id, add: adding }).then((r) => {
                  if (r) setAdding([]);
                }))
              }
            >
              {adding.length > 1 ? t(`${adding.length} hinzufügen`, `Add ${adding.length}`) : t("Hinzufügen", "Add")}
            </button>
          </div>
        </SettingsGroup>
      )}
      <SettingsGroup
        title={
          people
            ? more
              ? t(`Mehr als ${people.length} Personen`, `More than ${people.length} people`)
              : people.length === 1
                ? t("1 Person", "1 person")
                : t(`${people.length} Personen`, `${people.length} people`)
            : t("Lädt …", "Loading…")
        }
      >
        <ul className="m-0 list-none px-0 py-1" aria-label={t("Mitglieder", "Members")}>
          {(people ?? []).map((p, i) => {
            const why = reason(p);
            const here = presence[p.id];
            return (
              <li key={p.id} className={cn("flex items-center gap-3 px-4 py-2 at-sheet:flex-wrap", i > 0 && "border-t border-t-border")}>
                <Avatar name={p.name} userId={p.id} />
                <span className="display-grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate font-medium">
                    {here && <PresenceDot presence={here} />} {p.name}
                    {p.id === ctx.me.id && <span className="muted"> {t("(du)", "(you)")}</span>}
                  </span>
                  {here && (here.call || here.meeting || here.out) && <span className="truncate text-sm text-secondary-text">{presenceWords(here)}</span>}
                  {why && (
                    <span className="inline-flex items-center gap-1 text-sm text-primary">
                      <ShieldCheck size={12} aria-hidden="true" /> {p.admin === "promoted" ? why : `${t("Kanal-Admin", "Channel admin")} · ${why}`}
                    </span>
                  )}
                </span>
                <span className="no-select flex flex-wrap justify-end gap-2 at-sheet:ml-auto">
                  {isChannel && channel.mayAdmin && p.admin === null && (
                    <button type="button" className={PERSON_BUTTON} onClick={() => runSettingsAction(act({ action: "chat.channel.admins", channelId: channel.id, add: [p.id] }))}>
                      {t("Zum Admin machen", "Make admin")}
                    </button>
                  )}
                  {isChannel && channel.mayAdmin && p.admin === "promoted" && (
                    <button type="button" className={PERSON_BUTTON} onClick={() => runSettingsAction(act({ action: "chat.channel.admins", channelId: channel.id, remove: [p.id] }))}>
                      {t("Admin entfernen", "Remove admin")}
                    </button>
                  )}
                  {membersEditable && channel.mayManage && p.id !== ctx.me.id && (
                    <button
                      type="button"
                      className={PERSON_BUTTON}
                      aria-label={t(`${p.name} aus dem Kanal entfernen`, `Remove ${p.name} from the channel`)}
                      onClick={() =>
                        runSettingsAction(confirmDanger(t(`${p.name} aus dem Kanal entfernen?`, `Remove ${p.name} from the channel?`), t("Entfernen", "Remove")).then((ok) =>
                          ok ? act({ action: "chat.channel.members", channelId: channel.id, remove: [p.id] }) : null,
                        ))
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
          <p className="m-0 border-t border-t-border px-4 py-3 text-sm leading-normal text-muted-foreground">
            {t(
              "Kanal-Admins sind, wer den Bereich verwaltet, wer den Kanal erstellt hat, und wen ein Kanal-Admin dazu macht. Sie legen die Rechte fest.",
              "Channel admins are the people who manage the space, whoever created the channel and anyone a channel admin promotes. They set the permissions.",
            )}
          </p>
        )}
      </SettingsGroup>
    </Section>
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
    <Section title={t("Rechte", "Permissions")} hint={t("Wer in diesem Kanal was darf. Kanal-Admins dürfen immer alles.", "Who may do what in this channel. Channel admins may always do everything.")} status={status}>
      {locked && <Note>{t("Diese Rechte ändern die Kanal-Admins.", "Channel admins change these permissions.")}</Note>}
      <SettingsGroup title={t("Schreiben", "Posting")}>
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
          <Switch checked={r.threadsOnly} disabled={locked} label={t("Threads erzwingen", "Replies in threads only")} onChange={(on) => runSettingsAction(update({ threadsOnly: on }))} />
        </Row>
        <Row label={t("Langsamer Modus", "Slow mode")} htmlFor={`${id}-slow`} hint={t("Höchstens eine Nachricht pro Person in dieser Zeit. Kanal-Admins sind ausgenommen.", "At most one message per person in this time. Channel admins are exempt.")}>
          <select id={`${id}-slow`} className="input control-md" value={r.slowMode ?? ""} disabled={locked} onChange={(e) => runSettingsAction(update({ slowMode: e.target.value ? Number(e.target.value) : null }))}>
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
      </SettingsGroup>
      <SettingsGroup title={t("Erwähnungen und Anrufe", "Mentions and calls")}>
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
        {/* A voice room (schema 187, modules/chat/chat-rules.ts). */}
        <Row inline
          label={t("Sprachraum", "Voice room")}
          hint={t("Der Anruf des Kanals ist immer offen: Ein Klick, und du bist drin – ohne Klingeln und ohne Ankündigung. Wer drin ist, steht in der Seitenleiste unter dem Kanal. Der Chat bleibt.", "The channel's call is always open: one click and you're in – no ringing, no announcement. Who is in it shows under the channel in the sidebar. The chat stays.")}
        >
          <Switch checked={r.voice} disabled={locked} label={t("Sprachraum", "Voice room")} onChange={(on) => runSettingsAction(update({ voice: on }))} />
        </Row>
      </SettingsGroup>
    </Section>
  );
}

// ---- Benachrichtigungen ----

function NotifySection({ ctx, channel, status, save, showTyping }: { ctx: ChatContext; channel: ChannelSummary; status: SaveStatus; save: Save; showTyping: boolean }) {
  const t = useT();
  const id = useId();
  const notify = (fields: NotifyFields) => save({ action: "chat.notify", channelId: channel.id, ...fields });
  const until = channel.mutedUntil ? new Date(channel.mutedUntil) : null;
  const untilText = until ? displayDateTime(until) : "";
  return (
    <Section title={t("Benachrichtigungen", "Notifications")} hint={t("Nur für dich – die anderen merken davon nichts.", "Just for you – nobody else notices.")} status={status}>
      <SettingsGroup title={t("Benachrichtige mich bei", "Notify me about")}>
        <div className="display-grid gap-2 px-4 pt-2 pb-4">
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
            <button type="button" className="text-button justify-self-start" onClick={() => runSettingsAction(notify({ level: null }))}>
              {t("Auf Standard zurücksetzen", "Reset to default")}
            </button>
          ) : (
            <small className="text-sm-plus text-muted-foreground">{t("Gerade der Standard dieser Unterhaltung.", "Currently this conversation's default.")}</small>
          )}
        </div>
        <Row
          className="border-t border-t-border"
          label={t("Eine Weile stumm", "Mute for a while")}
          hint={until ? t(`Stumm bis ${untilText}. Danach wieder wie oben eingestellt.`, `Muted until ${untilText}. Then as set above again.`) : t("Danach meldet sich die Unterhaltung wieder wie oben eingestellt.", "Afterwards the conversation notifies you as set above again.")}
        >
          {until ? (
            <button type="button" className="button" onClick={() => runSettingsAction(notify({ mutedUntil: null }))}>
              {t("Aufheben", "Unmute")}
            </button>
          ) : (
            <span className={BUTTONS}>
              <button type="button" className="button" onClick={() => runSettingsAction(notify({ mutedUntil: snoozeEnd("hour", new Date()) }))}>
                {t("1 Stunde", "1 hour")}
              </button>
              <button type="button" className="button" onClick={() => runSettingsAction(notify({ mutedUntil: snoozeEnd("morning", new Date()) }))}>
                {t(`Bis morgen ${formatClockTime("08:00")}`, `Until ${formatClockTime("08:00")} tomorrow`)}
              </button>
            </span>
          )}
        </Row>
      </SettingsGroup>
      <SettingsGroup title={t("Für alle deine Unterhaltungen", "For all your conversations")}>
        <Row inline label={t("Anzeigen, wenn ich schreibe", "Show when I'm typing")} hint={t("Aus, sehen die anderen nicht, dass du gerade schreibst.", "Off, the others don't see that you're typing.")}>
          <Switch
            checked={showTyping}
            label={t("Anzeigen, wenn ich schreibe", "Show when I'm typing")}
            onChange={(on) => runSettingsAction(save({ action: "chat.showTyping", on }).then((r) => r && patchChatList(ctx.workspaceId, { showTyping: on })))}
          />
        </Row>
        {channel.kind === "direct" && (
          <Row inline label={t("Lesebestätigungen", "Read receipts")} hint={t("Gilt für alle deine Direktnachrichten: Aus, siehst du auch nicht, was die anderen gelesen haben.", "Applies to all your direct messages: off, you also don't see what the others have read.")}>
            <Switch checked={channel.receipts !== undefined} label={t("Lesebestätigungen", "Read receipts")} onChange={(on) => runSettingsAction(save({ action: "chat.receipts", on }))} />
          </Row>
        )}
      </SettingsGroup>
    </Section>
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
    <Section title={t("Verlauf", "History")} hint={t("Wie lange Nachrichten bleiben, und der Verlauf als Datei.", "How long messages stay, and the history as a file.")} status={status}>
      {channel.kind === "channel" && (
        <SettingsGroup title={t("Aufbewahrung", "Retention")}>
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
              onChange={(e) => runSettingsAction(update({ retentionDays: e.target.value ? Number(e.target.value) : null }))}
            >
              <option value="">{t("Wie der Arbeitsbereich", "As the workspace")}</option>
              {choices.map((d) => (
                <option key={d} value={d}>
                  {days(d)}
                </option>
              ))}
            </select>
          </Row>
        </SettingsGroup>
      )}
      <SettingsGroup title={t("Exportieren", "Export")}>
        <Row
          label={t("Verlauf herunterladen", "Download the history")}
          hint={
            channel.encrypted
              ? t("Nicht für Ende-zu-Ende verschlüsselte Bereiche: Der Server kann ihre Nachrichten nicht lesen.", "Not for end-to-end encrypted spaces: the server can't read their messages.")
              : t("Alle Nachrichten mit Threads, so wie du sie lesen darfst. Markdown zum Lesen, JSON für andere Programme.", "All messages with their threads, as you may read them. Markdown for reading, JSON for other programs.")
          }
        >
          {!channel.encrypted && (
            <span className={BUTTONS}>
              <a className="button text-foreground" href={exportHref("md")} download>
                <FileText size={15} aria-hidden="true" />
                Markdown
              </a>
              <a className="button text-foreground" href={exportHref("json")} download>
                <FileText size={15} aria-hidden="true" />
                JSON
              </a>
            </span>
          )}
        </Row>
      </SettingsGroup>
    </Section>
  );
}

// ---- Webhooks ----

type WebhookCommand =
  | { action: "chat.webhook.create"; channelId: string; name: string }
  | { action: "chat.webhook.regenerate" | "chat.webhook.revoke"; webhookId: string };

// Incoming webhooks (#1234, modules/chat/chat-webhooks.ts): create one with a name,
// its address shown once to copy; regenerate (a new address, the old one
// stops) and revoke; the list with the last use. Channel admins only.
function WebhooksSection({ channel }: { channel: ChannelSummary }) {
  const t = useT();
  const id = useId();
  const [status, run] = useSaveState();
  const [webhooks, setWebhooks] = useState<ChatWebhookView[] | null>(null);
  const [name, setName] = useState("");
  // The address just made: shown once, for this webhook.
  const [fresh, setFresh] = useState<{ id: string; url: string } | null>(null);
  const [copied, setCopied] = useState<"ok" | "refused" | null>(null);
  // Never an older list over a newer one: the first load may end after the
  // reload of a change.
  const lists = useRef({ sent: 0, shown: 0 });
  const load = useCallback(async (signal?: AbortSignal) => {
    const request = ++lists.current.sent;
    const answer = await api<{ available: boolean; webhooks: ChatWebhookView[] }>(`/api/chat/webhooks?channel=${channel.id}`, undefined, {}, signal);
    if (signal?.aborted || request < lists.current.shown) return;
    lists.current.shown = request;
    setWebhooks(answer.webhooks);
  }, [channel.id]);
  useAbortableTask(load, { onError: (e) => reportError(e) });
  // The command's answer is the only copy of a new address: it is shown even
  // when the list's reload after it fails (that failure is reported on its own).
  // The list from before the change is dropped, and so is every answer to a
  // request sent before it: neither may show "no webhooks" or a revoked one.
  const command = async (body: WebhookCommand) => {
    const answer = await run(() => api<{ webhook?: ChatWebhookView; url?: string }>("/api/command", body));
    if (answer) {
      lists.current.shown = ++lists.current.sent;
      setWebhooks(null);
      load().catch(reportError);
    }
    return answer;
  };
  const create = async () => {
    const answer = await command({ action: "chat.webhook.create", channelId: channel.id, name: name.trim() });
    if (answer?.webhook && answer.url) {
      setFresh({ id: answer.webhook.id, url: answer.url });
      setCopied(null);
      setName("");
    }
  };
  const regenerate = async (w: ChatWebhookView) => {
    const ok = await confirmDanger(
      t(`Neue Adresse für „${w.name}“? Die bisherige funktioniert sofort nicht mehr.`, `New address for "${w.name}"? The current one stops working at once.`),
      t("Neu erzeugen", "Regenerate"),
    );
    if (!ok) return;
    const answer = await command({ action: "chat.webhook.regenerate", webhookId: w.id });
    if (answer?.url) {
      setFresh({ id: w.id, url: answer.url });
      setCopied(null);
    }
  };
  const revoke = async (w: ChatWebhookView) => {
    const ok = await confirmDanger(
      t(`„${w.name}“ widerrufen? Die Adresse funktioniert dann nicht mehr; was der Webhook gepostet hat, bleibt.`, `Revoke "${w.name}"? The address stops working; what the webhook posted stays.`),
      t("Widerrufen", "Revoke"),
    );
    if (!ok) return;
    if (await command({ action: "chat.webhook.revoke", webhookId: w.id })) setFresh((f) => (f?.id === w.id ? null : f));
  };
  const copy = async (url: string) => setCopied((await copyToClipboard(url)) ? "ok" : "refused");
  const when = (ms: number) => displayDateTime(ms);
  return (
    <Section
      title={t("Webhooks", "Webhooks")}
      hint={t(
        "Eingehende Webhooks posten Nachrichten anderer Programme in diesen Kanal – Monitoring, CI, Backups. Sie verstehen das Format von Slack.",
        "Incoming webhooks post messages from other programs to this channel – monitoring, CI, backups. They understand Slack's format.",
      )}
      status={status}
    >
      {channel.archived && <Note>{t("Der Kanal ist archiviert: Seine Webhooks posten nichts, bis er wieder aktiv ist.", "The channel is archived: its webhooks post nothing until it is active again.")}</Note>}
      <SettingsGroup
        title={t("Neuer Webhook", "New webhook")}
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) runSettingsAction(create());
        }}
      >
        <Row label={t("Name", "Name")} htmlFor={`${id}-name`} hint={t("So heißen seine Nachrichten im Kanal, solange das Programm keinen eigenen Namen schickt.", "The name its messages show in the channel, unless the program sends one of its own.")} wide>
          <div className="flex gap-2">
            <input id={`${id}-name`} className="input min-w-0 flex-1" value={name} maxLength={80} placeholder={t("z. B. Alertmanager", "e.g. Alertmanager")} onChange={(e) => setName(e.target.value)} disabled={channel.archived} />
            <button type="submit" className="button primary flex-none" disabled={!name.trim() || channel.archived}>
              {t("Erstellen", "Create")}
            </button>
          </div>
        </Row>
      </SettingsGroup>
      {fresh && (
        <SettingsGroup title={t("Adresse des Webhooks", "The webhook's address")}>
          <div className="display-grid gap-2 px-4 pt-2 pb-4">
            <small className="text-sm-plus text-muted-foreground">{t("Kopiere sie jetzt: Sie wird nur dieses eine Mal angezeigt. Wer sie kennt, kann in diesen Kanal posten.", "Copy it now: it is shown only this once. Anyone who knows it can post to this channel.")}</small>
            <span className="flex gap-2 at-sheet:flex-col">
              <input className="input min-w-0 flex-1 font-code text-sm" readOnly value={fresh.url} aria-label={t("Adresse des Webhooks", "The webhook's address")} onFocus={(e) => e.currentTarget.select()} />
              <button type="button" className="button" onClick={() => runSettingsAction(copy(fresh.url))}>
                <Copy size={15} aria-hidden="true" />
                {copied === "ok" ? t("Kopiert", "Copied") : t("Kopieren", "Copy")}
              </button>
            </span>
            {copied === "refused" && (
              <small role="alert" className="text-sm-plus text-muted-foreground">
                {copyRefusedText(t)}
              </small>
            )}
          </div>
        </SettingsGroup>
      )}
      <SettingsGroup title={t("Webhooks dieses Kanals", "This channel's webhooks")}>
        {webhooks === null ? null : webhooks.length === 0 ? (
          <p className={FOOT_NOTE}>{t("Noch keine Webhooks.", "No webhooks yet.")}</p>
        ) : (
          <ul className="m-0 list-none px-0 py-1">
            {webhooks.map((w, i) => (
              <li key={w.id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5", i > 0 && "border-t border-t-border")}>
                <span className="inline-flex text-secondary-text" aria-hidden="true">
                  <WebhooksLogo size={18} />
                </span>
                <span className="display-grid min-w-0 flex-[1_1_calc(100%-2.75rem)] gap-0.5">
                  <strong className="truncate font-medium">{w.name}</strong>
                  <small className="text-sm text-muted-foreground">
                    {`…${w.hint}`} · {w.lastUsedAt ? t(`Zuletzt benutzt ${when(w.lastUsedAt)}`, `Last used ${when(w.lastUsedAt)}`) : t("Noch nie benutzt", "Never used")}
                    {w.createdBy ? ` · ${t(`erstellt von ${w.createdBy.name}`, `created by ${w.createdBy.name}`)}` : ""}
                  </small>
                </span>
                <span className="no-select ml-7.5 flex flex-wrap gap-2">
                  <button type="button" className={PERSON_BUTTON} onClick={() => runSettingsAction(regenerate(w))} disabled={channel.archived}>
                    <ArrowsClockwise size={14} aria-hidden="true" />
                    {t("Neu erzeugen", "Regenerate")}
                  </button>
                  <button type="button" className={cn(PERSON_BUTTON, "danger")} onClick={() => runSettingsAction(revoke(w))}>
                    <Trash size={14} aria-hidden="true" />
                    {t("Widerrufen", "Revoke")}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className={FOOT_NOTE}>
          {t(
            "Das Programm schickt JSON wie an Slack (text, attachments, blocks). Erwähnungen werden nur als Text gezeigt und benachrichtigen niemanden. Wer „Alle Nachrichten“ eingestellt hat, wird wie bei jeder Nachricht benachrichtigt.",
            "The program sends JSON as to Slack (text, attachments, blocks). Mentions show only as text and notify nobody. People set to “All messages” are notified as for any message.",
          )}
        </p>
      </SettingsGroup>
    </Section>
  );
}
