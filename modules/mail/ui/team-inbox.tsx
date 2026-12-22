"use client";
// The team inbox of an open conversation in a shared mailbox (#1442,
// docs/specs/mail.md "Team inbox"): to whom it is assigned, its status
// (open, waiting, done) and the internal notes – never sent, the sender
// never sees them. Saved encrypted with the mailbox key (runtime.changeTeam);
// the server only sees that something changed. Loaded with the first
// conversation of a shared mailbox (modules/mail/ui/mail-view.tsx).
import { useState } from "react";
import { ChatCircleText, Trash } from "@phosphor-icons/react";
import type { ThreadRow } from "@/modules/mail/mail-app/inbox";
import { reopened, TEAM_NOTE_MAX, TEAM_STATUSES, type TeamOp, type TeamStatus } from "@/modules/mail/mail-app/team-inbox";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { Button, Chip, IconButton } from "@/modules/ui/ui/ui-kit";
import { errorStatus, warnFailure } from "./runtime";
import { mailErrorText, useMail, useMailContext } from "./use-mail";
import { personName, viewName } from "./team-views";

export default function TeamPanel({ accountId, row, convKey }: { accountId: string; row: ThreadRow; convKey: string | null }) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const [notesOpen, setNotesOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const share = snapshot.shares[accountId];
  const team = snapshot.teams[accountId];
  if (!share) return null;
  const me = ctx.userId;
  const item = convKey ? team?.inbox.items[convKey] : undefined;
  const status: TeamStatus = item?.status ?? "open";
  const notes = item?.notes ?? [];
  const latest = row.latest.date;
  const off = !convKey || !team;

  const change = async (op: TeamOp) => {
    setBusy(true);
    try {
      await runtime.changeTeam(accountId, op);
      return true;
    } catch (error) {
      ctx.notifyError(
        errorStatus(error) === 413
          ? t("Zu viele Notizen in diesem Postfach. Lösche alte Notizen erledigter Unterhaltungen.", "Too many notes in this mailbox. Delete old notes of done conversations.")
          : mailErrorText(error, t, ctx.boot),
      );
      return false;
    } finally {
      setBusy(false);
    }
  };
  const apply = (op: TeamOp) => {
    change(op).catch(warnFailure("Mail: team inbox not changed"));
  };
  const addNote = async () => {
    const note = text.trim();
    if (!note || !convKey) return;
    if (await change({ kind: "note", key: convKey, note: { id: crypto.randomUUID(), author: me, text: note, at: Date.now() } })) setText("");
  };

  const submitNote = () => {
    addNote().catch(warnFailure("Mail: note not saved"));
  };

  return (
    <section className="mail-team" aria-label={t("Team", "Team")}>
      <div className="mail-team-bar">
        <label className="mail-team-field">
          <span>{t("Zugewiesen an", "Assigned to")}</span>
          <Select
            className="control-sm"
            value={item?.assignee ?? ""}
            disabled={off || busy}
            onChange={(e) => convKey && apply({ kind: "assign", key: convKey, userId: e.target.value || null, at: Date.now() })}
          >
            <option value="">{t("Niemand", "Nobody")}</option>
            {share.members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.userId === me ? t(`${m.name} (du)`, `${m.name} (you)`) : m.name}
              </option>
            ))}
            {item?.assignee && !share.members.some((m) => m.userId === item.assignee) && <option value={item.assignee}>{t("Ehemaliges Mitglied", "Former member")}</option>}
          </Select>
        </label>
        <div className="mail-team-status" role="group" aria-label={t("Status", "Status")}>
          {TEAM_STATUSES.map((s) => (
            <Chip key={s} pressed={status === s} disabled={off || busy} onClick={() => convKey && status !== s && apply({ kind: "status", key: convKey, status: s, at: Date.now() })}>
              {viewName(s, t)}
            </Chip>
          ))}
        </div>
        <Button size="sm" variant="ghost" icon={<ChatCircleText size={16} />} aria-expanded={notesOpen} disabled={off} onClick={() => setNotesOpen((o) => !o)}>
          {notes.length ? t(`Interne Notizen (${notes.length})`, `Internal notes (${notes.length})`) : t("Interne Notiz", "Internal note")}
        </Button>
      </div>
      {reopened(item, latest) && (
        <p className="mail-team-hint muted" role="status">
          {t(`Neue Mail, seit „${viewName(status, t)}“ gesetzt wurde – wieder offen.`, `New mail since it was set to “${viewName(status, t)}” – open again.`)}
        </p>
      )}
      {!convKey && <p className="mail-team-hint muted">{t("Diese Mail hat keine Message-ID; sie lässt sich nicht zuweisen.", "This mail has no Message-ID; it can't be assigned.")}</p>}
      {team?.error ? <p className="mail-team-hint form-error text-danger [font-size:var(--text-md)] wrap-anywhere">{mailErrorText(team.error, t, ctx.boot)}</p> : null}
      {notesOpen && convKey && (
        <div className="mail-team-notes">
          {notes.length > 0 && (
            <ol aria-label={t("Interne Notizen", "Internal notes")}>
              {notes.map((n) => (
                <li key={n.id}>
                  <div className="mail-team-note-head">
                    <strong>{personName(share.members, n.author, me, t)}</strong>
                    <time className="muted" dateTime={new Date(n.at).toISOString()}>
                      {new Date(n.at).toLocaleString(LOCALE_TAG, { dateStyle: "short", timeStyle: "short" })}
                    </time>
                    {n.author === me && (
                      <IconButton size="sm" label={t("Notiz löschen", "Delete note")} icon={<Trash size={14} />} disabled={busy} onClick={() => apply({ kind: "note.remove", key: convKey, noteId: n.id, by: me })} />
                    )}
                  </div>
                  <p>{n.text}</p>
                </li>
              ))}
            </ol>
          )}
          <form
            className="mail-team-note-form"
            onSubmit={(e) => {
              e.preventDefault();
              submitNote();
            }}
          >
            <textarea
              rows={2}
              value={text}
              maxLength={TEAM_NOTE_MAX}
              aria-label={t("Interne Notiz", "Internal note")}
              placeholder={t("Nur für das Team – der Absender sieht sie nie", "For the team only – the sender never sees it")}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  submitNote();
                }
              }}
            />
            <Button size="sm" type="submit" loading={busy} disabled={!text.trim()}>
              {t("Notiz speichern", "Save note")}
            </Button>
          </form>
        </div>
      )}
    </section>
  );
}
