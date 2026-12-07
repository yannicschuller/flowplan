"use client";
// The chat's dialogs (#951): a new channel, a new direct message, a
// conversation's settings (name, topic, members of a private channel,
// archive, delete, leave), making a task or page of a message where one
// click is not enough, "Später erinnern" and one's own status.
import { useEffect, useMemo, useState } from "react";
import { useT } from "../i18n";
import { Avatar, Modal, api, reportError } from "../ui";
import { PeoplePicker } from "../people-picker";
import { showToast } from "../toast";
import { confirmDanger } from "../confirm-dialog";
import { loadChatList, patchChatList, useChatList } from "./chat-store";
import { NAME_PART, useChatWords } from "./chat-names";
import { encryptChat } from "../e2ee-store";
import type { ChatContext } from "./chat-view";
import { chatHash, conversationTitle, type ChatMessage } from "@/lib/chat-client";
import { LOCALE_TAG } from "@/lib/locale-tag";
import type { ChannelSummary } from "@/lib/chat";
import type { OwnStatus } from "@/lib/chat-presence";
import { refreshPresence } from "./presence";

const DIRECT_OTHERS = 8;
// How many people one request may invite to a new private channel or add
// to one (the server's limits for chat.channel.create / chat.channel.members).
const CHANNEL_INVITES = 200;
const MEMBERS_ADDED = 50;

const fullMembers = (ctx: ChatContext) => ctx.members.filter((m) => !m.guest && m.id !== ctx.me.id);

export function NewChannelDialog({ ctx, onClose }: { ctx: ChatContext; onClose: () => void }) {
  const t = useT();
  const spaces = ctx.spaces.filter((s) => !s.deleted_at && (!ctx.writableSpaces || ctx.writableSpaces.has(s.id)));
  const [spaceId, setSpaceId] = useState(spaces[0]?.id ?? "");
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [priv, setPriv] = useState(false);
  const [members, setMembers] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!name.trim() || !spaceId) return;
    setBusy(true);
    try {
      const encrypted = !!ctx.spaces.find((s) => s.id === spaceId)?.encrypted;
      const channelId = crypto.randomUUID();
      const { id } = await api<{ id: string }>("/api/command", {
        action: "chat.channel.create",
        id: channelId,
        spaceId,
        ...(encrypted ? { nameCipher: await encryptChat(spaceId, channelId, NAME_PART, name.trim()) } : { name: name.trim(), topic: topic.trim() || undefined }),
        private: priv,
        ...(priv ? { members } : {}),
      });
      await loadChatList(ctx.workspaceId);
      onClose();
      ctx.navigate(chatHash(id));
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={t("Neuer Kanal", "New channel")} sheet className="chat-dialog">
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label>
          <span>{t("Bereich", "Space")}</span>
          <select className="input" value={spaceId} onChange={(e) => setSpaceId(e.target.value)}>
            {spaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{t("Name", "Name")}</span>
          <input className="input" value={name} maxLength={80} required autoFocus onChange={(e) => setName(e.target.value)} placeholder={t("z. B. projekt-alpha", "e.g. project-alpha")} />
        </label>
        <label>
          <span>{t("Thema (optional)", "Topic (optional)")}</span>
          <input className="input" value={topic} maxLength={250} onChange={(e) => setTopic(e.target.value)} />
        </label>
        <label className="chat-check">
          <input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} />
          <span>
            {t("Privat", "Private")}
            <small className="muted">{t("Nur eingeladene Mitglieder sehen den Kanal.", "Only invited members see the channel.")}</small>
          </span>
        </label>
        {priv && (
          <PeoplePicker
            people={fullMembers(ctx)}
            chosen={members}
            onChange={setMembers}
            max={CHANNEL_INVITES}
            label={t("Mitglieder", "Members")}
            hint={t("Du kannst auch später noch Leute hinzufügen.", "You can add people later too.")}
            full={t(`Höchstens ${CHANNEL_INVITES} auf einmal – weitere fügst du danach in den Einstellungen hinzu.`, `At most ${CHANNEL_INVITES} at once – add more in the settings afterwards.`)}
            workspaceId={ctx.workspaceId}
          />
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="submit" className="button primary" disabled={busy || !name.trim() || !spaceId}>
            {t("Kanal anlegen", "Create channel")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function NewDirectDialog({ ctx, onClose }: { ctx: ChatContext; onClose: () => void }) {
  const t = useT();
  const [people, setPeople] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const { list } = useChatList(ctx.workspaceId);
  // A conversation with exactly these people already: opened, not started.
  const existing = useMemo(() => {
    if (!people.length) return undefined;
    const wanted = new Set(people);
    return list?.direct.find((c) => {
      const others = (c.members ?? []).filter((m) => m.id !== ctx.me.id);
      return others.length === wanted.size && others.every((m) => wanted.has(m.id));
    });
  }, [list, people, ctx.me.id]);
  const open = async () => {
    if (!people.length) return;
    setBusy(true);
    try {
      const { id } = await api<{ id: string }>("/api/command", { action: "chat.dm.open", workspaceId: ctx.workspaceId, userIds: people });
      await loadChatList(ctx.workspaceId);
      onClose();
      ctx.navigate(chatHash(id));
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={t("Neue Direktnachricht", "New direct message")} sheet className="chat-dialog">
      <PeoplePicker
        people={fullMembers(ctx)}
        chosen={people}
        onChange={setPeople}
        max={DIRECT_OTHERS}
        label={t("An", "To")}
        hint={t(`Eine Person oder eine Gruppe von bis zu ${DIRECT_OTHERS}.`, `One person or a group of up to ${DIRECT_OTHERS}.`)}
        full={t(`${DIRECT_OTHERS} Personen gewählt – mehr passen nicht in eine Direktnachricht. Für mehr leg einen privaten Kanal an.`, `${DIRECT_OTHERS} people chosen – a direct message holds no more. For more, create a private channel.`)}
        workspaceId={ctx.workspaceId}
        autoFocus
      />
      <div className="modal-actions">
        <button type="button" className="button" onClick={onClose}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button type="button" className="button primary" disabled={busy || !people.length} onClick={() => void open()}>
          {existing ? t("Unterhaltung öffnen", "Open conversation") : t("Unterhaltung starten", "Start conversation")}
        </button>
      </div>
    </Modal>
  );
}

export function ChannelSettingsDialog({
  ctx,
  channel,
  onClose,
  onChanged,
  onLeft,
}: {
  ctx: ChatContext;
  channel: ChannelSummary;
  onClose: () => void;
  onChanged: () => void;
  onLeft: () => void;
}) {
  const t = useT();
  const [name, setName] = useState(channel.nameCipher ? "" : (channel.name ?? ""));
  const [topic, setTopic] = useState(channel.topic ?? "");
  const [members, setMembers] = useState(channel.members ?? []);
  const [adding, setAdding] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const showTyping = useChatList(ctx.workspaceId).list?.showTyping !== false;
  const run = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const result = await api<Record<string, unknown>>("/api/command", body);
      onChanged();
      return result;
    } catch (e) {
      reportError(e);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const words = useChatWords([channel]);
  const title = conversationTitle(channel, ctx.me.id, words);
  const manage = channel.mayManage && channel.kind === "channel";
  const candidates = useMemo(() => ctx.members.filter((m) => !m.guest && !members.some((x) => x.id === m.id)), [ctx.members, members]);
  return (
    <Modal open onClose={onClose} title={t(`Einstellungen: ${title}`, `Settings: ${title}`)} sheet className="chat-dialog">
      {manage && !channel.general && (
        <form
          className="chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            void (async () =>
              run(
                channel.encrypted && channel.spaceId
                  ? { action: "chat.channel.update", channelId: channel.id, nameCipher: await encryptChat(channel.spaceId, channel.id, NAME_PART, name.trim()) }
                  : { action: "chat.channel.update", channelId: channel.id, name: name.trim(), topic: topic.trim() || null },
              ).catch(reportError))();
          }}
        >
          <label>
            <span>{t("Name", "Name")}</span>
            <input className="input" value={name} maxLength={80} required onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            <span>{t("Thema", "Topic")}</span>
            <input className="input" value={topic} maxLength={250} onChange={(e) => setTopic(e.target.value)} />
          </label>
          <div className="modal-actions">
            <button type="submit" className="button primary" disabled={busy || !name.trim()}>
              {t("Speichern", "Save")}
            </button>
          </div>
        </form>
      )}
      {manage && channel.general && (
        <form
          className="chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run({ action: "chat.channel.update", channelId: channel.id, topic: topic.trim() || null });
          }}
        >
          <label>
            <span>{t("Thema", "Topic")}</span>
            <input className="input" value={topic} maxLength={250} onChange={(e) => setTopic(e.target.value)} />
          </label>
          <div className="modal-actions">
            <button type="submit" className="button primary" disabled={busy}>
              {t("Speichern", "Save")}
            </button>
          </div>
        </form>
      )}
      {(channel.private || channel.kind === "direct") && (
        <section className="chat-settings-members">
          <h3>{t("Mitglieder", "Members")}</h3>
          <ul>
            {members.map((m) => (
              <li key={m.id}>
                <Avatar name={m.name} userId={m.id} small /> <span>{m.name}</span>
                {manage && channel.private && m.id !== ctx.me.id && (
                  <button
                    type="button"
                    className="button compact"
                    disabled={busy}
                    onClick={() => void run({ action: "chat.channel.members", channelId: channel.id, remove: [m.id] }).then((r) => r && setMembers(r.members as typeof members))}
                  >
                    {t("Entfernen", "Remove")}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {channel.private && channel.mayPost && (
            <>
              <PeoplePicker
                people={candidates}
                chosen={adding}
                onChange={setAdding}
                max={MEMBERS_ADDED}
                label={t("Mitglieder hinzufügen", "Add members")}
                full={t(`Höchstens ${MEMBERS_ADDED} auf einmal.`, `At most ${MEMBERS_ADDED} at once.`)}
                workspaceId={ctx.workspaceId}
              />
              <div className="chat-picker-actions">
                <button
                  type="button"
                  className="button"
                  disabled={busy || !adding.length}
                  onClick={() =>
                    void run({ action: "chat.channel.members", channelId: channel.id, add: adding }).then((r) => {
                      if (!r) return;
                      setMembers(r.members as typeof members);
                      setAdding([]);
                    })
                  }
                >
                  {t("Hinzufügen", "Add")}
                </button>
              </div>
            </>
          )}
        </section>
      )}
      {channel.kind === "direct" && (
        <label className="chat-check">
          <input
            type="checkbox"
            checked={channel.receipts !== undefined}
            disabled={busy}
            onChange={(e) => void run({ action: "chat.receipts", on: e.target.checked }).then((r) => r && onClose())}
          />
          <span>
            {t("Lesebestätigungen", "Read receipts")}
            <small className="muted">
              {t("Gilt für alle deine Direktnachrichten: Aus, siehst du auch nicht, was die anderen gelesen haben.", "Applies to all your direct messages: off, you also don't see what the others have read.")}
            </small>
          </span>
        </label>
      )}
      <label className="chat-check">
        <input
          type="checkbox"
          checked={showTyping}
          disabled={busy}
          onChange={(e) => {
            const on = e.target.checked;
            void run({ action: "chat.showTyping", on }).then((r) => r && patchChatList(ctx.workspaceId, { showTyping: on }));
          }}
        />
        <span>
          {t("Anzeigen, wenn ich schreibe", "Show when I'm typing")}
          <small className="muted">
            {t("Gilt für alle deine Unterhaltungen: Aus, sehen die anderen nicht, dass du gerade schreibst.", "Applies to all your conversations: off, the others don't see that you're typing.")}
          </small>
        </span>
      </label>
      <div className="modal-actions chat-settings-danger">
        {manage && !channel.general && (
          <button type="button" className="button" disabled={busy} onClick={() => void run({ action: "chat.channel.update", channelId: channel.id, archived: !channel.archived }).then((r) => r && onClose())}>
            {channel.archived ? t("Wiederherstellen", "Restore") : t("Archivieren", "Archive")}
          </button>
        )}
        {(channel.private || channel.kind === "direct") && (
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() =>
              void confirmDanger(t("Diese Unterhaltung verlassen?", "Leave this conversation?"), t("Verlassen", "Leave")).then(async (ok) => {
                if (ok && (await run({ action: "chat.channel.leave", channelId: channel.id }))) onLeft();
              })
            }
          >
            {t("Verlassen", "Leave")}
          </button>
        )}
        {channel.mayDelete && (
          <button
            type="button"
            className="button danger"
            disabled={busy}
            onClick={() =>
              void confirmDanger(t("Diesen Kanal mit allen Nachrichten löschen?", "Delete this channel with all its messages?"), t("Löschen", "Delete")).then(async (ok) => {
                if (ok && (await run({ action: "chat.channel.delete", channelId: channel.id }))) onLeft();
              })
            }
          >
            {t("Kanal löschen", "Delete channel")}
          </button>
        )}
      </div>
    </Modal>
  );
}

// "Als Aufgabe" without a capture database, "Als Seite" of a direct message:
// where it goes.
export function MessageToDialog({ ctx, message, kind, spaceId, onClose }: { ctx: ChatContext; message: ChatMessage; kind: "task" | "page"; spaceId: string | null; onClose: () => void }) {
  const t = useT();
  const databases = ctx.pages.filter((p) => p.kind === "database" && (!ctx.writableSpaces || ctx.writableSpaces.has(p.space_id)));
  const spaces = ctx.spaces.filter((s) => !s.deleted_at && (!ctx.writableSpaces || ctx.writableSpaces.has(s.id)));
  const [target, setTarget] = useState(kind === "task" ? (databases[0]?.id ?? "") : (spaceId ?? spaces[0]?.id ?? ""));
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    try {
      const made = await api<{ pageId: string; rowId?: string }>(
        "/api/command",
        kind === "task" ? { action: "chat.toTask", messageId: message.id, databaseId: target } : { action: "chat.toPage", messageId: message.id, spaceId: target },
      );
      onClose();
      showToast({
        text: kind === "task" ? t("Aufgabe angelegt.", "Task created.") : t("Seite angelegt.", "Page created."),
        action: { label: t("Öffnen", "Open"), run: () => ctx.onOpenPage(made.pageId, made.rowId ?? null) },
      });
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  const options = kind === "task" ? databases.map((d) => ({ id: d.id, name: d.title || t("Ohne Titel", "Untitled") })) : spaces;
  return (
    <Modal open onClose={onClose} title={kind === "task" ? t("Als Aufgabe anlegen", "Create as a task") : t("Als Seite anlegen", "Create as a page")} sheet className="chat-dialog">
      <label className="chat-form">
        <span>{kind === "task" ? t("Datenbank", "Database") : t("Bereich", "Space")}</span>
        <select className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      {!options.length && <p className="muted">{kind === "task" ? t("Du kannst in keiner Datenbank Einträge anlegen.", "You can't add records to any database.") : t("Du kannst in keinem Bereich Seiten anlegen.", "You can't create pages in any space.")}</p>}
      <div className="modal-actions">
        <button type="button" className="button" onClick={onClose}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button type="button" className="button primary" disabled={busy || !target} onClick={() => void make()}>
          {t("Anlegen", "Create")}
        </button>
      </div>
    </Modal>
  );
}

// "Später erinnern": a notification about the message at a chosen time.
export function RemindDialog({ message, onClose }: { message: ChatMessage; onClose: () => void }) {
  const t = useT();
  const choices = useMemo(() => {
    const now = new Date();
    const at = (d: Date) => d.getTime();
    const inHours = (h: number) => at(new Date(now.getTime() + h * 3_600_000));
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    tomorrow.setHours(9, 0, 0, 0);
    const monday = new Date(now);
    monday.setDate(now.getDate() + ((8 - now.getDay()) % 7 || 7));
    monday.setHours(9, 0, 0, 0);
    return [
      { label: t("In 1 Stunde", "In 1 hour"), at: inHours(1) },
      { label: t("In 3 Stunden", "In 3 hours"), at: inHours(3) },
      { label: t("Morgen um 9 Uhr", "Tomorrow at 9:00"), at: at(tomorrow) },
      { label: t("Nächsten Montag um 9 Uhr", "Next Monday at 9:00"), at: at(monday) },
    ];
  }, [t]);
  const [busy, setBusy] = useState(false);
  const remind = async (at: number) => {
    setBusy(true);
    try {
      await api("/api/command", { action: "chat.remind", messageId: message.id, at });
      onClose();
      showToast({ text: t(`Erinnerung am ${new Date(at).toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" })}.`, `Reminder on ${new Date(at).toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" })}.`) });
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={t("Später erinnern", "Remind me later")} sheet className="chat-dialog">
      <div className="chat-remind">
        {choices.map((c) => (
          <button key={c.label} type="button" className="button" disabled={busy} onClick={() => void remind(c.at)}>
            {c.label}
          </button>
        ))}
      </div>
    </Modal>
  );
}

// "Neuer Kanal" and "Neue Direktnachricht" from the sidebar.
export function NewChatDialogs({ ctx, kind, onClose }: { ctx: ChatContext; kind: "channel" | "direct"; onClose: () => void }) {
  return kind === "channel" ? <NewChannelDialog ctx={ctx} onClose={onClose} /> : <NewDirectDialog ctx={ctx} onClose={onClose} />;
}

// "Status" (#951, lib/chat-presence.ts): one's own status with emoji and an
// end, do not disturb for a while and the daily quiet hours. Do not
// disturb silences push notifications and the ringing of calls; the inbox
// still collects everything.
const STATUS_PRESETS = [
  { emoji: "📅", de: "Im Meeting", en: "In a meeting" },
  { emoji: "🏠", de: "Im Homeoffice", en: "Working from home" },
  { emoji: "🚌", de: "Unterwegs", en: "On the go" },
  { emoji: "🤒", de: "Krank", en: "Out sick" },
  { emoji: "🌴", de: "Im Urlaub", en: "On holiday" },
] as const;
const two = (n: number) => String(n).padStart(2, "0");
const clock = (minutes: number) => `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
const minutesOf = (value: string) => {
  const [h, m] = value.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};
export function StatusDialog({ workspaceId, onClose }: { workspaceId: string; onClose: () => void }) {
  const t = useT();
  const [own, setOwn] = useState<OwnStatus | null>(null);
  const [emoji, setEmoji] = useState("");
  const [text, setText] = useState("");
  const [ends, setEnds] = useState("keep");
  const [dnd, setDnd] = useState("keep");
  const [quietOn, setQuietOn] = useState(false);
  const [quietFrom, setQuietFrom] = useState("22:00");
  const [quietTo, setQuietTo] = useState("07:00");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api<OwnStatus>("/api/chat/status")
      .then((s) => {
        setOwn(s);
        setEmoji(s.emoji ?? "");
        setText(s.text ?? "");
        setEnds(s.expiresAt ? "keep" : "never");
        setDnd(s.dndUntil ? "keep" : "off");
        setQuietOn(!!s.quiet);
        if (s.quiet) {
          setQuietFrom(clock(s.quiet.from));
          setQuietTo(clock(s.quiet.to));
        }
      })
      .catch(reportError);
  }, []);
  const until = (choice: string): number | null => {
    const now = new Date();
    if (choice === "30m") return now.getTime() + 30 * 60_000;
    if (choice === "1h") return now.getTime() + 3_600_000;
    if (choice === "4h") return now.getTime() + 4 * 3_600_000;
    if (choice === "today") {
      const end = new Date(now);
      end.setHours(23, 59, 0, 0);
      return end.getTime() > now.getTime() + 60_000 ? end.getTime() : now.getTime() + 3_600_000;
    }
    if (choice === "tomorrow") {
      const end = new Date(now);
      end.setDate(now.getDate() + 1);
      end.setHours(8, 0, 0, 0);
      return end.getTime();
    }
    if (choice === "week") {
      const end = new Date(now);
      end.setDate(now.getDate() + ((7 - now.getDay()) % 7 || 7));
      end.setHours(23, 59, 0, 0);
      return end.getTime();
    }
    return null;
  };
  const save = async () => {
    setBusy(true);
    try {
      const cleared = !emoji.trim() && !text.trim();
      await api("/api/command", {
        action: "chat.status",
        emoji: emoji.trim() || null,
        text: text.trim() || null,
        ...(cleared ? {} : ends === "keep" ? (own?.expiresAt ? { expiresAt: own.expiresAt } : {}) : { expiresAt: until(ends) }),
      });
      if (dnd !== "keep") await api("/api/command", { action: "chat.dnd", until: dnd === "off" ? null : until(dnd) });
      const from = minutesOf(quietFrom),
        to = minutesOf(quietTo);
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      await api("/api/command", { action: "chat.quiet", quiet: quietOn && from !== null && to !== null && from !== to ? { from, to, timeZone } : null });
      refreshPresence(workspaceId);
      onClose();
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  const endChoices = [
    { value: "never", label: t("Nicht löschen", "Don't clear") },
    { value: "30m", label: t("In 30 Minuten", "In 30 minutes") },
    { value: "1h", label: t("In 1 Stunde", "In 1 hour") },
    { value: "4h", label: t("In 4 Stunden", "In 4 hours") },
    { value: "today", label: t("Heute", "Today") },
    { value: "week", label: t("Diese Woche", "This week") },
  ];
  const dndChoices = [
    { value: "off", label: t("Aus", "Off") },
    { value: "30m", label: t("30 Minuten", "30 minutes") },
    { value: "1h", label: t("1 Stunde", "1 hour") },
    { value: "4h", label: t("4 Stunden", "4 hours") },
    { value: "tomorrow", label: t("Bis morgen 8 Uhr", "Until 8:00 tomorrow") },
  ];
  const when = (ms: number) => new Date(ms).toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" });
  return (
    <Modal open onClose={onClose} title={t("Status", "Status")} sheet className="chat-dialog chat-status-dialog">
      <div className="chat-status-form">
        <p className="muted">{t("Sehen alle Mitglieder deiner Arbeitsbereiche neben deinem Namen.", "Everyone in your workspaces sees it next to your name.")}</p>
        <div className="chat-status-row">
          <input className="input chat-status-emoji-input" value={emoji} maxLength={16} placeholder="🙂" aria-label={t("Emoji", "Emoji")} onChange={(e) => setEmoji(e.target.value)} />
          <input className="input" value={text} maxLength={100} placeholder={t("Was machst du gerade?", "What are you up to?")} aria-label={t("Status", "Status")} onChange={(e) => setText(e.target.value)} />
        </div>
        <div className="chat-status-presets" role="group" aria-label={t("Vorschläge", "Suggestions")}>
          {STATUS_PRESETS.map((p) => (
            <button
              key={p.emoji}
              type="button"
              className="chip"
              onClick={() => {
                setEmoji(p.emoji);
                setText(t(p.de, p.en));
              }}
            >
              {p.emoji} {t(p.de, p.en)}
            </button>
          ))}
        </div>
        <label className="chat-status-field">
          <span>{t("Löschen", "Clear after")}</span>
          <select className="input" value={ends} onChange={(e) => setEnds(e.target.value)}>
            {own?.expiresAt && <option value="keep">{t(`Am ${when(own.expiresAt)}`, `On ${when(own.expiresAt)}`)}</option>}
            {endChoices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="chat-status-dnd">
          <legend>{t("Bitte nicht stören", "Do not disturb")}</legend>
          <p className="muted">
            {t(
              "Keine Push-Benachrichtigungen, Anrufe klingeln ohne Ton. Der Posteingang sammelt weiter.",
              "No push notifications, calls ring without a sound. Your inbox still collects everything.",
            )}
          </p>
          <label className="chat-status-field">
            <span>{t("Pausieren", "Pause")}</span>
            <select className="input" value={dnd} onChange={(e) => setDnd(e.target.value)}>
              {own?.dndUntil && <option value="keep">{t(`Bis ${when(own.dndUntil)}`, `Until ${when(own.dndUntil)}`)}</option>}
              {dndChoices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="chat-status-check">
            <input type="checkbox" checked={quietOn} onChange={(e) => setQuietOn(e.target.checked)} />
            {t("Ruhezeit jeden Tag", "Quiet hours every day")}
          </label>
          {quietOn && (
            <div className="chat-status-row">
              <label className="chat-status-field">
                <span>{t("Von", "From")}</span>
                <input type="time" className="input" value={quietFrom} onChange={(e) => setQuietFrom(e.target.value)} />
              </label>
              <label className="chat-status-field">
                <span>{t("Bis", "To")}</span>
                <input type="time" className="input" value={quietTo} onChange={(e) => setQuietTo(e.target.value)} />
              </label>
            </div>
          )}
          {own?.silenced && <p className="chat-status-now">{t("Gerade aktiv.", "Active right now.")}</p>}
        </fieldset>
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button primary" disabled={busy || !own} onClick={() => void save()}>
            {t("Speichern", "Save")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
