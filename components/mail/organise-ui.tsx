"use client";
// The dialogs of organising mail (docs/specs/mail.md "Organising"), loaded
// only when one opens: "Später senden", "Zurückstellen", "Geplant" (mails to
// send, snoozed mails, reminders) and the filter rules. Each says plainly
// that nothing happens while no device has Flowplan open with Mail
// unlocked – the rules and times are in the encrypted vault, the server
// cannot act on them.
import { useMemo, useState, useSyncExternalStore } from "react";
import { ArrowCounterClockwise, CaretDown, CaretUp, Info, PaperPlaneTilt, Plus, Trash, X } from "@phosphor-icons/react";
import { formatDateTime } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import {
  fromLocalInput,
  keywordOf,
  localInputValue,
  MAX_CONDITIONS,
  newEntryId,
  normalizeRule,
  timeChoices,
  type FilterRule,
  type RuleField,
} from "@/lib/mail-app/organise";
import { accountLabel } from "@/lib/mail-app/accounts";
import type { ListedEnvelope } from "@/lib/mail-app/inbox";
import { useT } from "../i18n";
import { Select } from "../select";
import { confirmAsk } from "../confirm-dialog";
import { showUndo } from "../toast";
import { Modal } from "../ui";
import { Button, EmptyState, IconButton } from "../ui-kit";
import { useChanged } from "../use-changed";
import { folderName } from "./folder-icon";
import { mailErrorText, useMail, useMailContext } from "./use-mail";
import type { Organiser } from "./organise";

const formatWhen = (ms: number) => formatDateTime(ms, LOCALE_TAG, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function DeviceNote({ text }: { text: string }) {
  return (
    <p className="mail-note">
      <Info size={16} aria-hidden="true" />
      {text}
    </p>
  );
}

// ---- Choosing a time ----

function TimeDialog({ title, kind, note, submitLabel, onPick, onClose }: { title: string; kind: "send" | "snooze"; note: string; submitLabel: string; onPick: (at: number) => Promise<unknown>; onClose: () => void }) {
  const t = useT();
  const choices = useMemo(() => timeChoices(new Date(), kind), [kind]);
  const [custom, setCustom] = useState(() => localInputValue(choices[0].at));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const label = (key: string) =>
    key === "later" ? t("Später heute", "Later today") : key === "tomorrow" ? t("Morgen früh", "Tomorrow morning") : key === "afternoon" ? t("Morgen Nachmittag", "Tomorrow afternoon") : t("Nächste Woche", "Next week");
  const pick = async (at: number | null) => {
    if (at === null) return setError(t("Bitte Datum und Uhrzeit angeben.", "Please enter a date and time."));
    if (at <= Date.now() + 30_000) return setError(t("Bitte einen Zeitpunkt in der Zukunft wählen.", "Please choose a time in the future."));
    setBusy(true);
    setError("");
    try {
      await onPick(at);
      onClose();
    } catch (e) {
      setError(mailErrorText(e, t));
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={title}>
      <div className="mail-form mail-time-dialog">
        <ul className="mail-time-choices">
          {choices.map((c) => (
            <li key={c.key}>
              <button type="button" className="mail-time-choice" disabled={busy} onClick={() => void pick(c.at)}>
                <span>{label(c.key)}</span>
                <span className="muted">{formatWhen(c.at)}</span>
              </button>
            </li>
          ))}
        </ul>
        <form
          className="mail-time-custom"
          onSubmit={(e) => {
            e.preventDefault();
            void pick(fromLocalInput(custom));
          }}
        >
          <label>
            {t("Datum und Uhrzeit", "Date and time")}
            <input type="datetime-local" value={custom} min={localInputValue(Date.now())} onChange={(e) => setCustom(e.target.value)} required />
          </label>
          <Button type="submit" variant="primary" loading={busy}>
            {submitLabel}
          </Button>
        </form>
        <DeviceNote text={note} />
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

export function SendLaterDialog({ onPick, onClose }: { onPick: (at: number) => Promise<unknown>; onClose: () => void }) {
  const t = useT();
  return (
    <TimeDialog
      title={t("Später senden", "Send later")}
      kind="send"
      submitLabel={t("Planen", "Schedule||mail")}
      note={t(
        "Die Mail wartet in deinen Entwürfen und geht zur gewählten Zeit raus, wenn dann ein Gerät Flowplan offen und Mail entsperrt hat. Sonst fragt Flowplan beim nächsten Öffnen, ob sie jetzt noch raus soll – der Server kann ohne dich keine Mails senden.",
        "The mail waits in your drafts and goes out at the chosen time if a device has Flowplan open and Mail unlocked then. Otherwise Flowplan asks the next time you open it whether to send it now – the server can't send mail without you.",
      )}
      onPick={onPick}
      onClose={onClose}
    />
  );
}

export function SnoozeDialog({ org, messages, onDone, onClose }: { org: Organiser; messages: ListedEnvelope[]; onDone: () => void; onClose: () => void }) {
  const t = useT();
  return (
    <TimeDialog
      title={t("Zurückstellen bis …", "Snooze until …")}
      kind="snooze"
      submitLabel={t("Zurückstellen", "Snooze")}
      note={t(
        "Die Mail liegt bis dahin im Ordner „Zurückgestellt“ und kommt ungelesen in ihren Ordner zurück, sobald ein Gerät Flowplan offen und Mail entsperrt hat.",
        "Until then the mail waits in the “Snoozed” folder and comes back to its folder, unread, as soon as a device has Flowplan open and Mail unlocked.",
      )}
      onPick={async (at) => {
        onDone();
        await org.snooze(messages, at);
      }}
      onClose={onClose}
    />
  );
}

// ---- "Geplant" ----

export function ScheduledDialog({ org, onClose }: { org: Organiser; onClose: () => void }) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const { scheduled, snoozed, followUps } = snapshot.organise;
  const [busy, setBusy] = useState("");
  const run = (id: string, work: () => Promise<unknown>) => {
    setBusy(id);
    void work()
      .catch((e) => ctx.notifyError(mailErrorText(e, t, ctx.boot)))
      .finally(() => setBusy(""));
  };
  const account = (id: string) => {
    const a = runtime.account(id);
    return a && snapshot.accounts.length > 1 ? ` · ${accountLabel(a)}` : "";
  };
  const empty = !scheduled.length && !snoozed.length && !followUps.length;
  return (
    <Modal open onClose={onClose} title={t("Geplant", "Scheduled")} wide>
      <div className="mail-form mail-scheduled">
        <DeviceNote
          text={t(
            "Geplante Mails, zurückgestellte Mails und Erinnerungen stehen verschlüsselt in deinem Mail-Tresor. Sie werden fällig, wenn ein Gerät Flowplan offen und Mail entsperrt hat – der Server sieht sie nicht und kann nichts davon allein tun.",
            "Scheduled mail, snoozed mail and reminders are encrypted in your mail vault. They fall due when a device has Flowplan open and Mail unlocked – the server doesn't see them and can't do any of it on its own.",
          )}
        />
        {empty && <EmptyState size="sm" title={t("Nichts geplant", "Nothing scheduled")} text={t("„Später senden“ im Editor, „Zurückstellen“ an einer Mail.", "“Send later” in the editor, “Snooze” on a mail.")} />}
        {scheduled.length > 0 && (
          <section aria-labelledby="mail-scheduled-send">
            <h3 id="mail-scheduled-send">{t("Später senden", "Send later")}</h3>
            <ul className="mail-scheduled-list">
              {[...scheduled]
                .sort((a, b) => a.due - b.due)
                .map((s) => (
                  <li key={s.id} className="mail-scheduled-item">
                    <div>
                      <strong>{s.subject || t("(ohne Betreff)", "(no subject)")}</strong>
                      <span className="muted">
                        {t("An", "To")} {s.recipients}
                        {account(s.accountId)}
                      </span>
                      <span className={s.error ? "form-error" : "muted"}>{s.error ? t(`Nicht gesendet: ${s.error}`, `Not sent: ${s.error}`) : formatWhen(s.due)}</span>
                      {s.remindDays > 0 && <span className="muted">{s.remindDays === 1 ? t("Erinnerung, wenn 1 Tag keine Antwort", "Reminder after 1 day without an answer") : t(`Erinnerung, wenn ${s.remindDays} Tage keine Antwort`, `Reminder after ${s.remindDays} days without an answer`)}</span>}
                    </div>
                    <div className="mail-actions-row">
                      <Button size="sm" icon={<PaperPlaneTilt size={14} />} loading={busy === `send:${s.id}`} onClick={() => run(`send:${s.id}`, () => org.sendNow(s.id))}>
                        {t("Jetzt senden", "Send now")}
                      </Button>
                      <Button size="sm" variant="ghost" icon={<X size={14} />} loading={busy === `drop:${s.id}`} onClick={() => run(`drop:${s.id}`, () => org.unschedule(s.id))}>
                        {t("Nicht senden", "Don't send")}
                      </Button>
                    </div>
                  </li>
                ))}
            </ul>
            <p className="muted">{t("„Nicht senden“ lässt die Mail in deinen Entwürfen.", "“Don't send” leaves the mail in your drafts.")}</p>
          </section>
        )}
        {snoozed.length > 0 && (
          <section aria-labelledby="mail-scheduled-snoozed">
            <h3 id="mail-scheduled-snoozed">{t("Zurückgestellt", "Snoozed")}</h3>
            <ul className="mail-scheduled-list">
              {[...snoozed]
                .sort((a, b) => a.due - b.due)
                .map((s) => (
                  <li key={s.id} className="mail-scheduled-item">
                    <div>
                      <strong>{s.subject || t("(ohne Betreff)", "(no subject)")}</strong>
                      <span className="muted">
                        {t(`Zurück am ${formatWhen(s.due)}`, `Back on ${formatWhen(s.due)}`)}
                        {account(s.accountId)}
                      </span>
                    </div>
                    <div className="mail-actions-row">
                      <Button size="sm" icon={<ArrowCounterClockwise size={14} />} loading={busy === `wake:${s.id}`} onClick={() => run(`wake:${s.id}`, () => org.wake(s))}>
                        {t("Jetzt zurückholen", "Bring back now")}
                      </Button>
                    </div>
                  </li>
                ))}
            </ul>
          </section>
        )}
        {followUps.length > 0 && (
          <section aria-labelledby="mail-scheduled-follow">
            <h3 id="mail-scheduled-follow">{t("Erinnern, wenn keine Antwort", "Remind if no answer")}</h3>
            <ul className="mail-scheduled-list">
              {[...followUps]
                .sort((a, b) => Number(b.fired) - Number(a.fired) || a.due - b.due)
                .map((f) => (
                  <li key={f.id} className="mail-scheduled-item" data-fired={f.fired ? "" : undefined}>
                    <div>
                      <strong>{f.subject || t("(ohne Betreff)", "(no subject)")}</strong>
                      <span className="muted">
                        {t("An", "To")} {f.recipients}
                        {account(f.accountId)}
                      </span>
                      <span className={f.fired ? "mail-scheduled-fired" : "muted"}>
                        {f.fired ? t(`Keine Antwort seit ${formatWhen(f.sentAt)}`, `No answer since ${formatWhen(f.sentAt)}`) : t(`Prüfen am ${formatWhen(f.due)}`, `Checking on ${formatWhen(f.due)}`)}
                      </span>
                    </div>
                    <div className="mail-actions-row">
                      <Button size="sm" variant="ghost" icon={<X size={14} />} loading={busy === `follow:${f.id}`} onClick={() => run(`follow:${f.id}`, () => org.dismissFollowUp(f.id))}>
                        {f.fired ? t("Erledigt", "Done||state") : t("Nicht erinnern", "Don't remind")}
                      </Button>
                    </div>
                  </li>
                ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  );
}

// ---- Overdue sends ----

export function OverdueBar({ org }: { org: Organiser }) {
  const t = useT();
  const view = useSyncExternalStore(org.subscribe, org.getView, org.getView);
  if (!view.overdue.length) return null;
  const n = view.overdue.length;
  return (
    <div className="mail-images-bar mail-overdue-bar" role="alert">
      <Info size={16} aria-hidden="true" />
      <span>
        {n === 1
          ? t(`„${view.overdue[0].subject || "(ohne Betreff)"}“ sollte schon ${formatWhen(view.overdue[0].due)} gesendet werden – kein Gerät hatte Mail offen.`, `“${view.overdue[0].subject || "(no subject)"}” was due ${formatWhen(view.overdue[0].due)} – no device had Mail open.`)
          : t(`${n} geplante Mails sind überfällig – kein Gerät hatte Mail offen.`, `${n} scheduled mails are overdue – no device had Mail open.`)}
      </span>
      <Button size="sm" variant="ghost" onClick={() => void org.answerOverdue(true)}>
        {t("Jetzt senden", "Send now")}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => void org.answerOverdue(false)}>
        {t("Nicht jetzt", "Not now")}
      </Button>
    </div>
  );
}

// ---- Filter rules ----

const blankRule = (accountId: string | null): FilterRule => ({
  id: newEntryId(),
  name: "",
  accountId,
  enabled: true,
  match: "all",
  conditions: [{ field: "from", value: "" }],
  actions: { move: null, markRead: false, flag: false, label: "" },
});

export function RulesDialog({ org, onClose }: { org: Organiser; onClose: () => void }) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime, snapshot } = useMail();
  const rules = snapshot.organise.rules;
  const [editing, setEditing] = useState<FilterRule | null>(null);
  const [busy, setBusy] = useState("");
  const [status, setStatus] = useState("");
  const save = (next: FilterRule[]) => runtime.update((c) => ({ ...c, organise: { ...c.organise, rules: next } }));
  const run = (id: string, work: () => Promise<unknown>) => {
    setBusy(id);
    void work()
      .catch((e) => ctx.notifyError(mailErrorText(e, t, ctx.boot)))
      .finally(() => setBusy(""));
  };
  const nameOf = (rule: FilterRule, index: number) => rule.name || t(`Regel ${index + 1}`, `Rule ${index + 1}`);
  // Written back into the rules as they are when undo is chosen.
  const remove = (rule: FilterRule, index: number) =>
    run(`del:${rule.id}`, async () => {
      await save(rules.filter((r) => r.id !== rule.id));
      showUndo(t(`Regel „${nameOf(rule, index)}“ gelöscht.`, `Rule “${nameOf(rule, index)}” deleted.`), () =>
        runtime
          .update((c) => ({ ...c, organise: { ...c.organise, rules: [...c.organise.rules.slice(0, index), rule, ...c.organise.rules.slice(index)] } }))
          .catch((e) => ctx.notifyError(mailErrorText(e, t, ctx.boot))),
      );
    });
  const apply = async (rule: FilterRule, index: number) => {
    const ask = t(
      `„${nameOf(rule, index)}“ auf alle passenden Mails im Posteingang anwenden? ${summary(rule)}. Das lässt sich nicht rückgängig machen.`,
      `Apply “${nameOf(rule, index)}” to all matching mail in the inbox? ${summary(rule)}. This cannot be undone.`,
    );
    if (!(await confirmAsk(ask, t("Anwenden", "Apply")))) return;
    run(`apply:${rule.id}`, async () => {
      setStatus("");
      const accounts = rule.accountId ? [rule.accountId] : snapshot.accounts.map((a) => a.id);
      let count = 0;
      for (const id of accounts) count += await org.applyToExisting(rule, id);
      setStatus(count === 1 ? t("Die Regel hat 1 Mail bearbeitet.", "The rule acted on 1 mail.") : t(`Die Regel hat ${count} Mails bearbeitet.`, `The rule acted on ${count} mails.`));
    });
  };
  const accountName = (id: string | null) => (id ? (runtime.account(id) ? accountLabel(runtime.account(id)!) : "?") : t("Alle Konten", "All accounts"));
  const summary = (r: FilterRule) => {
    const field = (f: RuleField) => fieldLabel(f, t);
    const when = r.conditions.map((c) => `${field(c.field)} „${c.value}“`).join(r.match === "all" ? t(" und ", " and ") : t(" oder ", " or "));
    const actions = [
      r.actions.markRead && t("als gelesen markieren", "mark as read"),
      r.actions.flag && t("markieren", "flag"),
      r.actions.label && t(`Label „${r.actions.label}“`, `label “${r.actions.label}”`),
      r.actions.move && t(`verschieben nach „${r.actions.move}“`, `move to “${r.actions.move}”`),
    ].filter(Boolean);
    return `${when} → ${actions.join(", ") || t("nichts", "nothing")}`;
  };
  if (editing)
    return (
      <RuleEditor
        initial={editing}
        onCancel={() => setEditing(null)}
        onSave={async (rule) => {
          const index = rules.findIndex((r) => r.id === rule.id);
          await save(index >= 0 ? rules.map((r) => (r.id === rule.id ? rule : r)) : [...rules, rule]);
          setEditing(null);
        }}
      />
    );
  const move = (index: number, by: number) => {
    const next = [...rules];
    const [rule] = next.splice(index, 1);
    next.splice(index + by, 0, rule);
    run(`move:${rule.id}`, () => save(next));
  };
  return (
    <Modal open onClose={onClose} title={t("Filterregeln", "Filter rules")} wide>
      <div className="mail-form mail-rules">
        <DeviceNote
          text={t(
            "Regeln laufen in deinem Browser auf neue Mails im Posteingang, solange ein Gerät Flowplan offen und Mail entsperrt hat; Mails, die währenddessen kamen, beim nächsten Entsperren. Gespeichert sind sie verschlüsselt in deinem Mail-Tresor. Die Suche nach Absender, Betreff oder Text übernimmt dein Mailserver.",
            "Rules run in your browser on new mail in the inbox while a device has Flowplan open and Mail unlocked; mail that came meanwhile at the next unlock. They're stored encrypted in your mail vault. Your mail server does the matching of sender, subject or text.",
          )}
        />
        {rules.length === 0 ? (
          <EmptyState size="sm" title={t("Noch keine Regeln", "No rules yet")} text={t("Zum Beispiel: Mails von einem Newsletter als gelesen markieren und in einen Ordner verschieben.", "For example: mark mail from a newsletter as read and move it into a folder.")} />
        ) : (
          <ol className="mail-rules-list">
            {rules.map((rule, index) => {
              const name = rule.name || t(`Regel ${index + 1}`, `Rule ${index + 1}`);
              return (
              <li key={rule.id} className="mail-rule" data-off={rule.enabled ? undefined : ""}>
                <label className="checkbox-label mail-check">
                  <input type="checkbox" checked={rule.enabled} onChange={(e) => run(`on:${rule.id}`, () => save(rules.map((r) => (r.id === rule.id ? { ...r, enabled: e.target.checked } : r))))} />
                  <span className="mail-rule-name">{name}</span>
                </label>
                <span className="muted mail-rule-summary">
                  {accountName(rule.accountId)} · {summary(rule)}
                </span>
                <div className="mail-actions-row">
                  <IconButton size="sm" label={`${t("Nach oben", "Move up")}: ${name}`} icon={<CaretUp size={14} />} disabled={index === 0} onClick={() => move(index, -1)} />
                  <IconButton size="sm" label={`${t("Nach unten", "Move down")}: ${name}`} icon={<CaretDown size={14} />} disabled={index === rules.length - 1} onClick={() => move(index, 1)} />
                  <Button size="sm" variant="ghost" aria-label={`${t("Bearbeiten", "Edit")}: ${name}`} onClick={() => setEditing(rule)}>
                    {t("Bearbeiten", "Edit")}
                  </Button>
                  <Button size="sm" variant="ghost" aria-label={`${t("Auf vorhandene Mails anwenden", "Apply to existing mail")}: ${name}`} loading={busy === `apply:${rule.id}`} onClick={() => void apply(rule, index)}>
                    {t("Auf vorhandene Mails anwenden", "Apply to existing mail")}
                  </Button>
                  <IconButton size="sm" label={`${t("Regel löschen", "Delete rule")}: ${name}`} icon={<Trash size={14} />} onClick={() => remove(rule, index)} />
                </div>
              </li>
              );
            })}
          </ol>
        )}
        {status && (
          <p className="muted" role="status">
            {status}
          </p>
        )}
        <div className="mail-actions-row">
          <Button icon={<Plus size={16} />} onClick={() => setEditing(blankRule(snapshot.accounts.length === 1 ? snapshot.accounts[0].id : null))}>
            {t("Neue Regel", "New rule")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

const fieldLabel = (f: RuleField, t: (de: string, en: string) => string) =>
  f === "from" ? t("Von", "From") : f === "to" ? t("An", "To") : f === "subject" ? t("Betreff", "Subject") : f === "contains" ? t("Enthält", "Contains") : t("List-Id", "List-Id");

function RuleEditor({ initial, onSave, onCancel }: { initial: FilterRule; onSave: (rule: FilterRule) => Promise<void>; onCancel: () => void }) {
  const t = useT();
  const { snapshot } = useMail();
  const [rule, setRule] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const folders = rule.accountId ? (snapshot.folders[rule.accountId] ?? []).filter((f) => f.selectable) : [];
  const patch = (p: Partial<FilterRule>) => setRule((r) => ({ ...r, ...p }));
  const actions = (p: Partial<FilterRule["actions"]>) => setRule((r) => ({ ...r, actions: { ...r.actions, ...p } }));
  const changed = useChanged(rule);
  // A folder of another account is no target.
  const setAccount = (accountId: string | null) =>
    setRule((r) => ({ ...r, accountId, actions: { ...r.actions, move: accountId && snapshot.folders[accountId]?.some((f) => f.selectable && f.path === r.actions.move) ? r.actions.move : null } }));
  const submit = async () => {
    const normalized = normalizeRule({ ...rule, actions: { ...rule.actions, label: keywordOf(rule.actions.label) } });
    if (!normalized) return setError(t("Bitte mindestens eine Bedingung mit Text angeben.", "Please add at least one condition with text."));
    if (!normalized.actions.move && !normalized.actions.markRead && !normalized.actions.flag && !normalized.actions.label) return setError(t("Bitte mindestens eine Aktion wählen.", "Please choose at least one action."));
    setBusy(true);
    try {
      await onSave(normalized);
    } catch (e) {
      setError(mailErrorText(e, t));
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onCancel} dirty={changed} title={initial.name ? t(`Regel „${initial.name}“`, `Rule “${initial.name}”`) : t("Neue Regel", "New rule")} wide>
      <form
        className="mail-form mail-rule-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label>
          {t("Name (optional)", "Name (optional)")}
          <input value={rule.name} maxLength={100} onChange={(e) => patch({ name: e.target.value })} />
        </label>
        {snapshot.accounts.length > 1 && (
          <label>
            {t("Konto", "Account")}
            <Select value={rule.accountId ?? ""} onChange={(e) => setAccount(e.target.value || null)}>
              <option value="">{t("Alle Konten", "All accounts")}</option>
              {snapshot.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {accountLabel(a)}
                </option>
              ))}
            </Select>
          </label>
        )}
        <fieldset className="mail-rule-conditions">
          <legend>{t("Wenn eine neue Mail im Posteingang …", "When a new mail in the inbox …")}</legend>
          <label>
            {t("Bedingungen", "Conditions")}
            <Select value={rule.match} onChange={(e) => patch({ match: e.target.value === "any" ? "any" : "all" })}>
              <option value="all">{t("alle zutreffen", "all match")}</option>
              <option value="any">{t("eine zutrifft", "any matches")}</option>
            </Select>
          </label>
          {rule.conditions.map((c, i) => (
            <div key={i} className="mail-rule-condition">
              <Select
                aria-label={t(`Feld der Bedingung ${i + 1}`, `Field of condition ${i + 1}`)}
                value={c.field}
                onChange={(e) => patch({ conditions: rule.conditions.map((x, j) => (j === i ? { ...x, field: e.target.value as RuleField } : x)) })}
              >
                {(["from", "to", "subject", "contains", "listId"] as RuleField[]).map((f) => (
                  <option key={f} value={f}>
                    {fieldLabel(f, t)}
                  </option>
                ))}
              </Select>
              <input
                aria-label={t(`Text der Bedingung ${i + 1}`, `Text of condition ${i + 1}`)}
                value={c.value}
                maxLength={200}
                placeholder={c.field === "from" ? "news@example.org" : c.field === "listId" ? "news.example.org" : ""}
                onChange={(e) => patch({ conditions: rule.conditions.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })}
              />
              <IconButton
                size="sm"
                label={t(`Bedingung ${i + 1} entfernen`, `Remove condition ${i + 1}`)}
                icon={<X size={14} />}
                disabled={rule.conditions.length === 1}
                onClick={() => patch({ conditions: rule.conditions.filter((_, j) => j !== i) })}
              />
            </div>
          ))}
          {rule.conditions.length < MAX_CONDITIONS && (
            <div>
              <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => patch({ conditions: [...rule.conditions, { field: "subject", value: "" }] })}>
                {t("Bedingung hinzufügen", "Add condition")}
              </Button>
            </div>
          )}
        </fieldset>
        <fieldset className="mail-rule-actions">
          <legend>{t("… dann", "… then")}</legend>
          <label className="checkbox-label mail-check">
            <input type="checkbox" checked={rule.actions.markRead} onChange={(e) => actions({ markRead: e.target.checked })} />
            {t("Als gelesen markieren", "Mark as read")}
          </label>
          <label className="checkbox-label mail-check">
            <input type="checkbox" checked={rule.actions.flag} onChange={(e) => actions({ flag: e.target.checked })} />
            {t("Markieren (Fahne)", "Flag||action")}
          </label>
          <label>
            {t("Label (optional)", "Label (optional)")}
            <input value={rule.actions.label} maxLength={60} placeholder={t("z. B. Rechnungen", "e.g. Invoices")} onChange={(e) => actions({ label: e.target.value })} />
          </label>
          {rule.actions.label && keywordOf(rule.actions.label) !== rule.actions.label && (
            <p className="muted">{t(`Gespeichert als „${keywordOf(rule.actions.label)}“ (Mailserver nehmen nur Buchstaben ohne Akzente, Ziffern und _-.).`, `Stored as “${keywordOf(rule.actions.label)}” (mail servers take only letters without accents, digits and _-.).`)}</p>
          )}
          {rule.accountId ? (
            <label>
              {t("Verschieben nach", "Move to")}
              <Select value={rule.actions.move ?? ""} onChange={(e) => actions({ move: e.target.value || null })}>
                <option value="">{t("Nicht verschieben", "Don't move")}</option>
                {/* The folders are not read yet, or this one is gone: the rule keeps it until another is chosen. */}
                {rule.actions.move && !folders.some((f) => f.path === rule.actions.move) && <option value={rule.actions.move}>{rule.actions.move}</option>}
                {folders.map((f) => (
                  <option key={f.path} value={f.path}>
                    {folderName(f, t)}
                  </option>
                ))}
              </Select>
            </label>
          ) : (
            <p className="muted">{t("Verschieben geht in einer Regel für ein Konto (jedes hat eigene Ordner).", "Moving needs a rule for one account (each has its own folders).")}</p>
          )}
        </fieldset>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <Button onClick={onCancel}>{t("Zurück", "Back")}</Button>
          <Button type="submit" variant="primary" loading={busy}>
            {t("Regel speichern", "Save rule")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
