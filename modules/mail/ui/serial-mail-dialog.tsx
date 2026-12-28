"use client";
// "An diese Ansicht senden …" on a database view (#1441, docs/specs/mail.md
// "Serial mail"): one mail per record of the view – never with the others
// in To or Cc – from one of the person's mail accounts, sent by this
// browser over its SMTP while the tab stays open. The server lists the
// recipients (modules/mail/serial-mail.ts) and hands out one unsubscribe link per
// mail; the text, the placeholders' values and the mails stay here.
// Limits: at most 200 recipients, a pause between mails, a required
// unsubscribe line; unsubscribed records are skipped. Each mail sent is
// noted on its record (subject and time) for the record's timeline.
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CaretLeft, CaretRight, EnvelopeSimple, Fingerprint, PaperPlaneTilt, Stop, Warning } from "@phosphor-icons/react";
import { senderAddress, senderOptions } from "@/modules/mail/mail-app/accounts";
import type { PlaceholderContext } from "@/modules/mail/mail-app/placeholders";
import { FAILURES_STOP, PAUSE_DEFAULT, PAUSE_MAX, PAUSE_MIN, SERIAL_MAX, clampPause, serialMail, serialProblems, type SerialProblem, type SerialRecord } from "@/modules/mail/mail-app/serial";
import { mailClient } from "@/modules/mail/mail-known";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { api, Modal } from "@/modules/ui/ui/ui";
import { PasswordInput } from "@/modules/ui/ui/password-input";
import { DialogFooter } from "@/modules/settings-kit/ui/settings-dialog";
import { Button, IconButton } from "@/modules/ui/ui/ui-kit";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { installMailBackground } from "./background";
import { mailRuntime, passkeysPossible, warnFailure, type MailRuntime, type MailSnapshot } from "./runtime";
import { mailErrorText } from "./use-mail";
import "@/modules/mail/ui/serial-mail.css";

type T = (de: string, en: string) => string;
type Field = { id: string; name: string; type: string; noTime?: boolean; decimals?: number; format?: string; unit?: string };
type List = {
  fields: Field[];
  emailFields: { id: string; name: string }[];
  checkboxFields: { id: string; name: string }[];
  emailField: string;
  unsubscribeField: string | null;
  people: Record<string, string>;
  recipients: SerialRecord[];
  skipped: { unsubscribed: number; noAddress: number; duplicate: number };
  max: number;
};
type Started = { runId: string; unsubscribeField: string; sends: { rowId: string; sendId: string; address: string; unsubscribeUrl: string; oneClickUrl: string }[] };
type Progress = { total: number; sent: number; failed: { address: string; error: string }[]; current: string; state: "sending" | "waiting" | "stopped" | "done" };

const NEW_FIELD = "\u0000new";

function problemText(problem: SerialProblem, t: T) {
  switch (problem) {
    case "no-recipients":
      return t("Keine Empfänger in dieser Ansicht.", "No recipients in this view.");
    case "too-many":
      return t(`Höchstens ${SERIAL_MAX} Empfänger je Lauf. Filtere die Ansicht.`, `At most ${SERIAL_MAX} recipients per run. Filter the view.`);
    case "no-subject":
      return t("Bitte einen Betreff eingeben.", "Please enter a subject.");
    case "no-text":
      return t("Bitte einen Text eingeben.", "Please enter a text.");
    case "no-footer":
      return t("Die Abmeldezeile ist Pflicht.", "The unsubscribe line is required.");
    case "unknown-placeholders":
      return t("Ein Platzhalter nennt keine lesbare Eigenschaft der Datenbank.", "A placeholder names no readable property of the database.");
  }
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

function useRuntime() {
  const info = mailClient();
  const runtime = info ? mailRuntime(info.boot, info.userId) : null;
  const subscribe = (listener: () => void) => (runtime ? runtime.subscribe(listener) : () => undefined);
  const get = () => (runtime ? runtime.getSnapshot() : null);
  const snapshot = useSyncExternalStore(subscribe, get, get);
  return { runtime, snapshot };
}

// Starting and stopping a run; one still going when the dialog goes is stopped.
function useSerialRun() {
  const abort = useRef<AbortController | null>(null);
  useSubscription(() => () => abort.current?.abort(), []);
  const begin = () => {
    const controller = new AbortController();
    abort.current = controller;
    return controller;
  };
  return { begin, stop: () => abort.current?.abort() };
}

const messageOf = (cause: unknown, t: T) => (cause instanceof Error ? cause.message : mailErrorText(cause, t));

// Unlocking mail inside the dialog: the passphrase or a passkey.
function Unlock({ runtime, snapshot }: { runtime: MailRuntime; snapshot: MailSnapshot }) {
  const t = useT();
  const [passphrase, setPassphrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(mailErrorText(e, t));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      method="post"
      action="/api/auth/no-script"
      className="serial-mail-unlock"
      onSubmit={(e) => {
        e.preventDefault();
        go(() => runtime.unlock(passphrase)).catch(warnFailure("Mail: vault not unlocked"));
      }}
    >
      <p>{t("Gesendet wird über dein Mailkonto. Entsperre dafür Mail.", "Mails go out through your mail account. Unlock mail for it.")}</p>
      <label>
        {t("Mail-Passphrase", "Mail passphrase")}
        <PasswordInput autoFocus value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="current-password" />
      </label>
      {error && (
        <p className="form-error text-danger [font-size:var(--text-md)] wrap-anywhere" role="alert">
          {error}
        </p>
      )}
      <div className="serial-mail-row">
        <Button variant="primary" type="submit" loading={busy} disabled={!passphrase}>
          {t("Entsperren", "Unlock")}
        </Button>
        {snapshot.passkeys.length > 0 && passkeysPossible() && (
          <Button icon={<Fingerprint size={16} />} disabled={busy} onClick={() => {
            go(() => runtime.unlockWithPasskey()).catch(warnFailure("Mail: vault not unlocked"));
          }}>
            {t("Mit Passkey", "With a passkey")}
          </Button>
        )}
      </div>
    </form>
  );
}

export default function SerialMailDialog({
  pageId,
  viewId,
  viewName,
  query,
  onClose,
  onChanged,
}: {
  pageId: string;
  viewId: string;
  viewName: string;
  query: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const t = useT();
  const { runtime, snapshot } = useRuntime();
  if (runtime) installMailBackground(runtime);
  const [list, setList] = useState<List | null>(null);
  const [loadError, setLoadError] = useState("");
  const [emailField, setEmailField] = useState<string | null>(null);
  const [unsubscribeField, setUnsubscribeField] = useState<string | null>(null);
  const [accountId, setAccountId] = useState("");
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const [footer, setFooter] = useState(() => t("Du möchtest keine solchen Mails mehr? Hier abmelden:", "Don't want mails like this any more? Unsubscribe here:"));
  const [pause, setPause] = useState(PAUSE_DEFAULT);
  const [at, setAt] = useState(0);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState("");
  const run = useSerialRun();
  const textRef = useRef<HTMLTextAreaElement>(null);

  // The recipients (again when the e-mail property changes).
  const loadList = useCallback(() => api<List>("/api/mail/serial", { action: "list", pageId, viewId, query, emailField }), [pageId, viewId, query, emailField]);
  useAbortableTask(loadList, {
    onStart: () => setLoadError(""),
    onSuccess: (answer) => {
      setList(answer);
      setUnsubscribeField((current) => current ?? answer.unsubscribeField ?? NEW_FIELD);
      setAt(0);
    },
    onError: (e) => setLoadError(e.message),
  });

  const accounts = snapshot?.accounts ?? [];
  const account = accounts.find((a) => a.id === accountId) ?? accounts[0] ?? null;
  const [from, setFrom] = useState("");
  const senders = senderOptions(accounts);
  const sender = account ? senderAddress(account, from) : "";
  const ctx: PlaceholderContext = useMemo(() => ({ locale: LOCALE_TAG, people: list?.people ?? {}, yes: t("ja", "yes"), no: t("nein", "no") }), [list, t]);
  const template = { subject, text, footer, signature: account?.signature ?? "" };
  const recipients = list?.recipients ?? [];
  const problems = list ? serialProblems(template, list.fields, recipients.length) : [];
  const shown = recipients[Math.min(at, Math.max(0, recipients.length - 1))];
  const preview = shown && list ? serialMail(template, list.fields, shown, ctx, t("(dein persönlicher Abmeldelink)", "(their own unsubscribe link)")) : null;
  const emptyCount = useMemo(() => {
    if (!list) return 0;
    let n = 0;
    for (const r of recipients) if (serialMail(template, list.fields, r, ctx, "").empty.length) n++;
    return n;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, subject, text, ctx]);
  const templates = (snapshot?.snippets ?? []).filter((s) => s.subject);
  const running = progress?.state === "sending" || progress?.state === "waiting";

  // Leaving the page while it sends: the browser asks first.
  useSubscription(() => {
    if (!running) return () => {};
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  const insertPlaceholder = (name: string) => {
    const area = textRef.current;
    const token = `{${name}}`;
    const start = area ? area.selectionStart : text.length;
    const end = area ? area.selectionEnd : text.length;
    setText(text.slice(0, start) + token + text.slice(end));
    requestAnimationFrame(() => {
      area?.focus();
      area?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  // One run per press: a second click before the server answered would mail
  // everyone twice.
  const starting = useRef(false);
  const send = async () => {
    if (!runtime || !account || !list || problems.length || starting.current) return;
    starting.current = true;
    setError("");
    // Before the request: a dialog closed meanwhile stops the run.
    const controller = run.begin();
    let started: Started;
    try {
      started = await api<Started>("/api/mail/serial", {
        action: "start",
        pageId,
        viewId,
        query,
        emailField: list.emailField,
        unsubscribeField: unsubscribeField === NEW_FIELD ? null : unsubscribeField,
        rowIds: recipients.map((r) => r.rowId),
      });
    } catch (e) {
      setError(messageOf(e, t));
      return;
    } finally {
      starting.current = false;
    }
    if (controller.signal.aborted) return;
    if (unsubscribeField === NEW_FIELD) onChanged();
    const byRow = new Map(recipients.map((r) => [r.rowId, r]));
    // An address changed since the preview: the text was made for someone else.
    if (started.sends.some((s) => byRow.get(s.rowId)?.address !== s.address)) {
      setError(t("Die Ansicht hat sich geändert. Bitte die Empfänger neu laden.", "The view has changed. Please load the recipients again."));
      return;
    }
    const release = runtime.hold();
    const state: Progress = { total: started.sends.length, sent: 0, failed: [], current: "", state: "sending" };
    const show = () => setProgress({ ...state, failed: [...state.failed] });
    let failuresInRow = 0;
    try {
      for (let i = 0; i < started.sends.length; i++) {
        if (controller.signal.aborted) break;
        const send = started.sends[i];
        const record = byRow.get(send.rowId);
        if (!record) continue;
        const mail = serialMail(template, list.fields, record, ctx, send.unsubscribeUrl);
        state.current = send.address;
        state.state = "sending";
        show();
        try {
          await runtime.sendSerial({
            accountId: account.id,
            message: {
              from: { name: account.name, address: sender },
              to: [{ name: record.title, address: send.address }],
              subject: mail.subject,
              text: mail.text,
              listUnsubscribe: send.oneClickUrl,
            },
            draft: null,
            answered: null,
          });
          state.sent++;
          failuresInRow = 0;
          await api("/api/mail/serial", { action: "sent", sendId: send.sendId, subject: mail.subject }).catch(warnFailure("Mail: sent serial mail not noted"));
        } catch (e) {
          failuresInRow++;
          state.failed.push({ address: send.address, error: mailErrorText(e, t) });
          if (failuresInRow >= FAILURES_STOP) {
            setError(t("Mehrmals nacheinander fehlgeschlagen – der Lauf ist angehalten.", "Failed several times in a row – the run stopped."));
            controller.abort();
          }
        }
        if (i < started.sends.length - 1 && !controller.signal.aborted) {
          state.state = "waiting";
          show();
          await sleep(clampPause(pause) * 1000, controller.signal);
        }
      }
    } finally {
      release();
      state.state = controller.signal.aborted && state.sent + state.failed.length < state.total ? "stopped" : "done";
      state.current = "";
      show();
    }
  };

  const phase = snapshot?.phase;
  const body = () => {
    if (!runtime || !snapshot) return <p>{t("Mail ist auf dieser Instanz nicht verfügbar.", "Mail is not available on this instance.")}</p>;
    if (phase === "loading") return <p className="muted">{t("Mail wird geladen …", "Loading mail …")}</p>;
    if (phase === "locked") return <Unlock runtime={runtime} snapshot={snapshot} />;
    if (phase !== "unlocked" || !accounts.length)
      return (
        <p>
          {t("Verbinde zuerst ein Mailkonto im Tab „Mail“.", "Connect a mail account in the “Mail” tab first.")}{" "}
          <a href="#mail" onClick={onClose}>
            {t("Zu Mail", "Go to mail")}
          </a>
        </p>
      );
    if (loadError)
      return (
        <p className="form-error text-danger [font-size:var(--text-md)] wrap-anywhere" role="alert">
          {loadError}
        </p>
      );
    if (!list) return <p className="muted">{t("Empfänger werden geladen …", "Loading recipients …")}</p>;
    if (progress) return <ProgressView progress={progress} t={t} />;
    const skipped = list.skipped;
    return (
      <div className="serial-mail">
        <p className="serial-mail-count" data-testid="serial-mail-count">
          <strong>{recipients.length === 1 ? t("1 Empfänger", "1 recipient") : t(`${recipients.length} Empfänger`, `${recipients.length} recipients`)}</strong>
          {skipped.unsubscribed + skipped.noAddress + skipped.duplicate > 0 && (
            <span className="muted">
              {" · "}
              {t(
                `übersprungen: ${skipped.unsubscribed} abgemeldet, ${skipped.noAddress} ohne Adresse, ${skipped.duplicate} doppelt`,
                `skipped: ${skipped.unsubscribed} unsubscribed, ${skipped.noAddress} without an address, ${skipped.duplicate} duplicate`,
              )}
            </span>
          )}
        </p>
        <div className="serial-mail-grid">
          <label>
            {t("Von", "From")}
            <Select
              value={account ? `${account.id} ${sender}` : ""}
              onChange={(e) => {
                const next = senders.find((s) => s.value === e.target.value);
                setAccountId(next?.accountId ?? "");
                setFrom(next?.address ?? "");
              }}
            >
              {senders.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.text}
                </option>
              ))}
            </Select>
          </label>
          {list.emailFields.length > 1 && (
            <label>
              {t("Adresse aus", "Address from")}
              <Select value={list.emailField} onChange={(e) => setEmailField(e.target.value)}>
                {list.emailFields.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <label>
            {t("Abmeldungen ankreuzen in", "Tick unsubscribes in")}
            <Select value={unsubscribeField ?? NEW_FIELD} onChange={(e) => setUnsubscribeField(e.target.value)}>
              {list.checkboxFields.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
              <option value={NEW_FIELD}>{t("Neue Eigenschaft „Abgemeldet“", "New property “Unsubscribed”")}</option>
            </Select>
          </label>
          {templates.length > 0 && (
            <label>
              {t("Vorlage", "Template")}
              <Select
                value=""
                onChange={(e) => {
                  const chosen = templates.find((s) => s.id === e.target.value);
                  if (!chosen) return;
                  setSubject(chosen.subject ?? "");
                  setText(chosen.text);
                }}
              >
                <option value="">{t("Vorlage wählen …", "Choose a template …")}</option>
                {templates.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </label>
          )}
        </div>
        <label>
          {t("Betreff", "Subject")}
          <input value={subject} maxLength={300} onChange={(e) => setSubject(e.target.value)} placeholder={t("z. B. Neuigkeiten für {Firma|dich}", "e.g. News for {Company|you}")} />
        </label>
        <label>
          {t("Text", "Text")}
          <textarea ref={textRef} data-testid="serial-mail-text" rows={8} value={text} maxLength={20_000} onChange={(e) => setText(e.target.value)} placeholder={t("Hallo {Vorname|zusammen},", "Hello {First name|there},")} />
        </label>
        <div className="serial-mail-chips" role="group" aria-label={t("Platzhalter einfügen", "Insert a placeholder")}>
          {list.fields.slice(0, 24).map((f) => (
            <button key={f.id} type="button" className="serial-mail-chip" onClick={() => insertPlaceholder(f.name)}>
              {`{${f.name}}`}
            </button>
          ))}
        </div>
        <p className="muted serial-mail-note">
          {t(
            "Platzhalter: {Eigenschaft} oder mit Ersatz {Eigenschaft|Text}, wenn der Wert fehlt. Unter dem Text stehen deine Signatur und die Abmeldezeile mit dem persönlichen Link.",
            "Placeholders: {Property}, or with a fallback {Property|text} for when the value is missing. Below the text come your signature and the unsubscribe line with the personal link.",
          )}
        </p>
        <div className="serial-mail-grid">
          <label>
            {t("Abmeldezeile (Pflicht)", "Unsubscribe line (required)")}
            <input value={footer} maxLength={300} onChange={(e) => setFooter(e.target.value)} required />
          </label>
          <label>
            {t("Pause zwischen Mails (Sekunden)", "Pause between mails (seconds)")}
            <input type="number" min={PAUSE_MIN} max={PAUSE_MAX} value={pause} onChange={(e) => setPause(Number(e.target.value))} onBlur={() => setPause(clampPause(pause))} />
          </label>
        </div>
        {preview && shown && (
          <section className="serial-mail-preview" aria-label={t("Vorschau", "Preview")}>
            <header>
              <IconButton size="sm" label={t("Vorherige Person", "Previous recipient")} icon={<CaretLeft size={14} />} disabled={at <= 0} onClick={() => setAt(Math.max(0, at - 1))} />
              <span data-testid="serial-mail-position">
                {t(`Vorschau ${at + 1} von ${recipients.length}`, `Preview ${at + 1} of ${recipients.length}`)}
              </span>
              <IconButton size="sm" label={t("Nächste Person", "Next recipient")} icon={<CaretRight size={14} />} disabled={at >= recipients.length - 1} onClick={() => setAt(Math.min(recipients.length - 1, at + 1))} />
            </header>
            <dl>
              <dt>{t("An", "To")}</dt>
              <dd>{shown.title ? `${shown.title} <${shown.address}>` : shown.address}</dd>
              <dt>{t("Betreff", "Subject")}</dt>
              <dd data-testid="serial-mail-preview-subject">{preview.subject}</dd>
            </dl>
            <pre className="serial-mail-preview-text" data-testid="serial-mail-preview-text">
              {preview.text}
            </pre>
          </section>
        )}
        {problems.includes("unknown-placeholders") && preview && preview.unknown.length > 0 && (
          <p className="form-error text-danger [font-size:var(--text-md)] wrap-anywhere" role="alert">
            <Warning size={14} aria-hidden="true" /> {t(`Unbekannt: ${preview.unknown.map((n) => `{${n}}`).join(", ")}`, `Unknown: ${preview.unknown.map((n) => `{${n}}`).join(", ")}`)}
          </p>
        )}
        {emptyCount > 0 && (
          <p className="muted serial-mail-note">
            {t(
              `Bei ${emptyCount} Empfängern bleibt ein Platzhalter ohne Ersatz leer.`,
              `For ${emptyCount} recipients a placeholder without a fallback stays empty.`,
            )}
          </p>
        )}
        <p className="muted serial-mail-note">
          {t(
            "Jede Person bekommt ihre eigene Mail, niemand sieht die anderen. Gesendet wird von diesem Browser über dein Mailkonto – lass den Tab offen, bis alles draußen ist. Betreff und Zeitpunkt stehen danach beim Datensatz.",
            "Everyone gets their own mail, nobody sees the others. This browser sends through your mail account – keep the tab open until everything is out. Subject and time are noted on the record afterwards.",
          )}
        </p>
        {error && (
          <p className="form-error text-danger [font-size:var(--text-md)] wrap-anywhere" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  };
  const ready = phase === "unlocked" && !!account && !!list && !progress;
  const firstProblem = problems.find((p) => p !== "unknown-placeholders") ?? problems[0];
  return (
    <Modal open onClose={running ? () => undefined : onClose} wide title={t("An diese Ansicht senden", "Send to this view")} subtitle={viewName} className="serial-mail-dialog">
      {body()}
      <DialogFooter text={ready && firstProblem ? problemText(firstProblem, t) : undefined}>
        {running ? (
          <Button variant="danger" icon={<Stop size={16} />} onClick={run.stop}>
            {t("Anhalten", "Stop")}
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>{progress ? t("Schließen", "Close") : t("Abbrechen", "Cancel")}</Button>
            {ready && (
              <Button variant="primary" icon={<PaperPlaneTilt size={16} />} disabled={problems.length > 0} onClick={() => {
                send().catch(warnFailure("Mail: serial mail failed"));
              }}>
                {recipients.length === 1 ? t("An 1 Person senden", "Send to 1 person") : t(`An ${recipients.length} Personen senden`, `Send to ${recipients.length} people`)}
              </Button>
            )}
          </>
        )}
      </DialogFooter>
    </Modal>
  );
}

function ProgressView({ progress, t }: { progress: Progress; t: T }) {
  const done = progress.sent + progress.failed.length;
  return (
    <div className="serial-mail-progress" aria-live="polite">
      <p>
        <EnvelopeSimple size={16} aria-hidden="true" />{" "}
        <strong data-testid="serial-mail-progress">{t(`${progress.sent} von ${progress.total} gesendet`, `${progress.sent} of ${progress.total} sent`)}</strong>
        {progress.failed.length > 0 && <span className="muted">{t(` · ${progress.failed.length} fehlgeschlagen`, ` · ${progress.failed.length} failed`)}</span>}
      </p>
      <progress max={progress.total} value={done} aria-label={t("Fortschritt", "Progress")} />
      <p className="muted">
        {progress.state === "sending"
          ? t(`Sende an ${progress.current} …`, `Sending to ${progress.current} …`)
          : progress.state === "waiting"
            ? t("Pause bis zur nächsten Mail …", "Pausing before the next mail …")
            : progress.state === "stopped"
              ? t("Angehalten. Die übrigen Personen haben keine Mail bekommen.", "Stopped. The remaining people got no mail.")
              : t("Fertig.", "Done.")}
      </p>
      {progress.failed.length > 0 && (
        <ul className="serial-mail-failed">
          {progress.failed.map((f, i) => (
            <li key={`${f.address}-${i}`}>
              {f.address}: <span className="muted">{f.error}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
