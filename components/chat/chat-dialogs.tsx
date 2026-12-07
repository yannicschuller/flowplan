"use client";
// The chat's dialogs (#951): a new channel, a new direct message, a
// conversation's settings (name, topic, members of a private channel,
// archive, delete, leave), making a task or page of a message where one
// click is not enough, and "Später erinnern".
import { useMemo, useState } from "react";
import { useT } from "../i18n";
import { Avatar, Modal, api, reportError } from "../ui";
import { showToast } from "../toast";
import { confirmDanger } from "../confirm-dialog";
import { loadChatList } from "./chat-store";
import { NAME_PART, useChatWords } from "./chat-names";
import { encryptChat } from "../e2ee-store";
import type { ChatContext } from "./chat-view";
import { chatHash, conversationTitle, matchPeople, type ChatMessage } from "@/lib/chat-client";
import { LOCALE_TAG } from "@/lib/locale-tag";
import type { ChannelSummary } from "@/lib/chat";

const DIRECT_OTHERS = 8;

function PeoplePicker({
  people,
  chosen,
  onChange,
  max,
  label,
}: {
  people: readonly { id: string; name: string }[];
  chosen: string[];
  onChange: (ids: string[]) => void;
  max: number;
  label: string;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const shown = matchPeople(people, query, 50);
  return (
    <fieldset className="chat-people">
      <legend>{label}</legend>
      <input type="search" className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Name suchen", "Search names")} aria-label={t("Name suchen", "Search names")} />
      <ul className="chat-people-list">
        {shown.map((p) => {
          const on = chosen.includes(p.id);
          return (
            <li key={p.id}>
              <label>
                <input type="checkbox" checked={on} disabled={!on && chosen.length >= max} onChange={() => onChange(on ? chosen.filter((x) => x !== p.id) : [...chosen, p.id])} />
                <Avatar name={p.name} userId={p.id} small />
                <span>{p.name}</span>
              </label>
            </li>
          );
        })}
        {!shown.length && <li className="muted">{t("Niemand gefunden.", "Nobody found.")}</li>}
      </ul>
    </fieldset>
  );
}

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
        {priv && <PeoplePicker people={fullMembers(ctx)} chosen={members} onChange={setMembers} max={200} label={t("Mitglieder", "Members")} />}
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
  const open = async () => {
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
      <p className="muted">{t(`An bis zu ${DIRECT_OTHERS} Mitglieder des Arbeitsbereichs.`, `To up to ${DIRECT_OTHERS} members of the workspace.`)}</p>
      <PeoplePicker people={fullMembers(ctx)} chosen={people} onChange={setPeople} max={DIRECT_OTHERS} label={t("An", "To")} />
      <div className="modal-actions">
        <button type="button" className="button" onClick={onClose}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button type="button" className="button primary" disabled={busy || !people.length} onClick={() => void open()}>
          {t("Unterhaltung öffnen", "Open conversation")}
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
              <PeoplePicker people={candidates} chosen={adding} onChange={setAdding} max={50} label={t("Hinzufügen", "Add")} />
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
