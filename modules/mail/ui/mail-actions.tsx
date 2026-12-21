"use client";
// A mail handed to Flowplan or to the AI (docs/specs/mail.md, part 3) –
// both only on a click, and each dialog says what goes to the server:
// "Als Aufgabe" (a task in My tasks with the subject), "Als Seite" (a page
// with the text quoted), "Zu Datensatz" (that page as a record of a
// database), "In Seite einfügen" (a mail card in a page, or copied to
// paste: docs/specs/mail.md "Mail cards"), and the AI's
// summary, task suggestions and reply drafts after the notice "Diese Mail
// wird an den KI-Dienst der Instanz geschickt".
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { useState } from "react";
import { CheckSquare, Database, FileText, Sparkle, ListChecks, ArrowBendUpLeft, Info, EnvelopeSimple } from "@phosphor-icons/react";
import type { ParsedMail } from "@/modules/mail/mime";
import { aiMailText, mailAsMarkdown, taskTextOf } from "@/modules/mail/mail-app/content";
import { mailCardDate, mailCardFor, mailCardHtml, mailExcerpt, type MailCardAttrs } from "@/modules/document-model/mail-card";
import { aiNoticeNeeded } from "@/modules/mail/mail-app/prefs";
import { envelopeKey, type ListedEnvelope } from "@/modules/mail/mail-app/inbox";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { api, Modal, showNotice } from "@/modules/ui/ui/ui";
import { Button } from "@/modules/ui/ui/ui-kit";
import { errorMessage } from "@/modules/platform/error-message";
import { mailErrorText, useMail, useMailContext } from "./use-mail";

export type MailLinkAction = "task" | "page" | "record" | "card";

export function MailLinkMenuItems({ onSelect }: { onSelect: (action: MailLinkAction) => void }) {
  const t = useT();
  return (
    <>
      <Dropdown.Separator className="dropdown-separator" />
      <Dropdown.Item className="dropdown-item" onSelect={() => onSelect("task")}>
        <CheckSquare />
        {t("Als Aufgabe …", "As a task …")}
      </Dropdown.Item>
      <Dropdown.Item className="dropdown-item" onSelect={() => onSelect("page")}>
        <FileText />
        {t("Als Seite …", "As a page …")}
      </Dropdown.Item>
      <Dropdown.Item className="dropdown-item" onSelect={() => onSelect("record")}>
        <Database />
        {t("Zu Datensatz …", "To a record …")}
      </Dropdown.Item>
      <Dropdown.Item className="dropdown-item" onSelect={() => onSelect("card")}>
        <EnvelopeSimple />
        {t("In Seite einfügen …", "Insert into a page …")}
      </Dropdown.Item>
    </>
  );
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const fromText = (mail: ParsedMail) => (mail.from ? (mail.from.name ? `${mail.from.name} <${mail.from.address}>` : mail.from.address) : "");

// The mail's text for a page or the AI: the plain text, else the HTML's text.
export function mailPlainText(mail: ParsedMail): string {
  if (mail.text) return mail.text;
  if (!mail.html) return "";
  const doc = new DOMParser().parseFromString(mail.html, "text/html");
  doc.querySelectorAll("style,script,head").forEach((n) => n.remove());
  return (doc.body.innerText || doc.body.textContent || "").replace(/\n{3,}/g, "\n\n").trim();
}

// "In Seite einfügen …": a mail card (modules/document-model/mail-card.ts) appended to a
// document, or copied to paste anywhere in a page. Subject, sender and date
// always; the excerpt only when the person ticks it (off by default).
export function MailCardDialog({ envelope, mail, onClose }: { envelope: ListedEnvelope; mail: ParsedMail; onClose: () => void }) {
  const t = useT();
  const ctx = useMailContext();
  const [pages] = useState(() => ctx.pages());
  const [withExcerpt, setWithExcerpt] = useState(false);
  const [page, setPage] = useState(pages[0]?.id ?? "");
  const [busy, setBusy] = useState<"" | "insert" | "copy">("");
  const [error, setError] = useState("");
  const excerpt = mailExcerpt(mailPlainText(mail));
  const card = (): Promise<MailCardAttrs> =>
    mailCardFor({
      account: envelope.account,
      folder: envelope.folder,
      uid: envelope.uid,
      messageId: mail.messageId ?? envelope.messageId ?? null,
      subject: mail.subject || envelope.subject || "",
      from: fromText(mail),
      date: mail.date ?? new Date(envelope.date),
      excerpt: withExcerpt ? excerpt : null,
    });
  const spaces = new Map(ctx.spaces.map((s) => [s.id, s.name]));
  const insert = async () => {
    setBusy("insert");
    setError("");
    try {
      await api("/api/mail/card", { pageId: page, card: await card() });
      onClose();
      ctx.openPage(page);
    } catch (e) {
      setError(errorMessage(e) || mailErrorText(e, t));
      setBusy("");
    }
  };
  const copy = async () => {
    setBusy("copy");
    setError("");
    try {
      const attrs = await card();
      const html = mailCardHtml(attrs, { noSubject: t("(ohne Betreff)", "(no subject)") });
      const text = [attrs.subject || t("(ohne Betreff)", "(no subject)"), [attrs.from, mailCardDate(attrs.date)].filter(Boolean).join(" · "), attrs.excerpt].filter(Boolean).join("\n");
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write)
        await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
      else await navigator.clipboard.writeText(text);
      showNotice(t("Mail-Karte kopiert. Füge sie in eine Seite ein.", "Mail card copied. Paste it into a page."));
      onClose();
    } catch (e) {
      setError(mailErrorText(e, t));
      setBusy("");
    }
  };
  return (
    <Modal open onClose={onClose} title={t("In Seite einfügen", "Insert into a page")}>
      <form
        className="mail-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (page)
            insert().catch((cause) => {
              console.warn("Mail: insert into page failed", cause);
            });
        }}
      >
        <p className="mail-note">
          <Info size={16} aria-hidden="true" />
          {t(
            "Was die Karte zeigt – Betreff, Absender, Datum und, wenn du es wählst, ein Auszug – wird wie normaler Seiteninhalt gespeichert, sichtbar für alle mit Zugriff auf die Seite. Die ganze Mail öffnet nur, wer dieses Postfach hat.",
            "What the card shows – subject, sender, date and, if you choose, an excerpt – is stored like ordinary page content, visible to everyone with access to the page. Only people who have this mailbox open the whole mail.",
          )}
        </p>
        <div className="mail-card mail-card-preview" aria-label={t("Vorschau", "Preview")}>
          <strong>{mail.subject || t("(ohne Betreff)", "(no subject)")}</strong>
          <span>{[fromText(mail), (mail.date ?? new Date(envelope.date)).toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" })].filter(Boolean).join(" · ")}</span>
          {withExcerpt && excerpt && <p>{excerpt}</p>}
        </div>
        <label className="checkbox-label mail-check">
          <input type="checkbox" checked={withExcerpt} disabled={!excerpt} onChange={(e) => setWithExcerpt(e.target.checked)} />
          {t("Kurzen Auszug des Textes zeigen", "Show a short excerpt of the text")}
        </label>
        {pages.length > 0 ? (
          <label>
            {t("Seite", "Page")}
            <Select value={page} onChange={(e) => setPage(e.target.value)}>
              {pages.map((p) => (
                <option key={p.id} value={p.id}>
                  {(p.title || t("Ohne Titel", "Untitled")) + (spaces.size > 1 && spaces.get(p.spaceId) ? ` · ${spaces.get(p.spaceId)}` : "")}
                </option>
              ))}
            </Select>
          </label>
        ) : (
          <p className="muted">{t("Es gibt kein Dokument, in das du schreiben darfst. Kopiere die Karte und füge sie selbst ein.", "There is no document you may write to. Copy the card and paste it yourself.")}</p>
        )}
        {error && (
          <p className="form-error text-danger text-md wrap-anywhere" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <Button onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
          <Button loading={busy === "copy"} disabled={!!busy} onClick={() => {
              copy().catch((cause) => {
                console.warn("Mail: copy failed", cause);
              });
            }}>
            {t("Kopieren", "Copy")}
          </Button>
          <Button type="submit" variant="primary" loading={busy === "insert"} disabled={!page || !!busy}>
            {t("Einfügen", "Insert")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function MailLinkDialog({ action, envelope, mail, onClose }: { action: Exclude<MailLinkAction, "card">; envelope: ListedEnvelope; mail: ParsedMail; onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const ctx = useMailContext();
  const [title, setTitle] = useState(taskTextOf(mail.subject || t("(ohne Betreff)", "(no subject)")));
  const [due, setDue] = useState("");
  const [space, setSpace] = useState(ctx.spaces[0]?.id ?? "");
  const [database, setDatabase] = useState(ctx.databases[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const date = (mail.date ?? new Date(envelope.date)).toLocaleString(LOCALE_TAG, { dateStyle: "medium", timeStyle: "short" });
  const heading = action === "task" ? t("Als Aufgabe", "As a task") : action === "page" ? t("Als Seite", "As a page") : t("Zu Datensatz", "To a record");
  const markdown = () => mailAsMarkdown({ subject: mail.subject, from: fromText(mail), date, text: mailPlainText(mail) }, { from: t("Von", "From"), date: t("Datum", "Date") });
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      if (action === "task") {
        const command = { action: "task.add", workspaceId: ctx.workspaceId, text: title.trim(), today: today(), zone: zone(), due: due || null };
        await api("/api/command", ["de", "en", "fr"].includes(locale) ? { ...command, locale } : command);
        showNotice(t("Aufgabe erstellt.", "Task created."));
        onClose();
        return;
      }
      const page = await api<{ id: string }>("/api/command", { action: "page.import", workspaceId: ctx.workspaceId, spaceId: space, title: title.trim() || t("Mail", "Mail"), format: "markdown", content: markdown() });
      if (action === "page") {
        onClose();
        ctx.openPage(page.id);
        return;
      }
      const record = await api<{ id: string; rowId: string }>("/api/command", { action: "page.toRecord", pageId: page.id, databaseId: database });
      onClose();
      ctx.openPage(record.id, record.rowId);
    } catch (e) {
      setError(errorMessage(e) || mailErrorText(e, t));
      setBusy(false);
    }
  };
  const noDatabase = action === "record" && !ctx.databases.length;
  return (
    <Modal open onClose={onClose} title={heading}>
      <form
        className="mail-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit().catch((cause) => {
            console.warn("Mail: link action failed", cause);
          });
        }}
      >
        <p className="mail-note">
          <Info size={16} aria-hidden="true" />
          {action === "task"
            ? t("Nur der Titel wird als Aufgabe in „Meine Aufgaben“ gespeichert – nicht der Text der Mail.", "Only the title is saved as a task in “My tasks” – not the mail's text.")
            : t(
                "Der Inhalt wird als normale Seite gespeichert: Absender, Datum und Text der Mail, sichtbar für alle mit Zugriff auf den Ort. Anhänge kommen nicht mit.",
                "The content is saved as an ordinary page: the mail's sender, date and text, visible to everyone with access to the place. Attachments don't come along.",
              )}
        </p>
        <label>
          {t("Titel", "Title")}
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={500} required autoFocus />
        </label>
        {action === "task" && (
          <label>
            {t("Fällig (optional)", "Due (optional)")}
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
        )}
        {action !== "task" && ctx.spaces.length > 1 && (
          <label>
            {t("Bereich", "Space")}
            <Select value={space} onChange={(e) => setSpace(e.target.value)}>
              {ctx.spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </label>
        )}
        {action === "record" &&
          (noDatabase ? (
            <p className="muted">{t("Es gibt keine Datenbank, in die du schreiben darfst.", "There is no database you may write to.")}</p>
          ) : (
            <label>
              {t("Datenbank", "Database")}
              <Select value={database} onChange={(e) => setDatabase(e.target.value)}>
                {ctx.databases.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </Select>
            </label>
          ))}
        {error && (
          <p className="form-error text-danger text-md wrap-anywhere" role="alert">
            {error}
          </p>
        )}
        <div className="mail-actions-row">
          <Button onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={noDatabase || (action !== "task" && !space)}>
            {action === "task" ? t("Aufgabe erstellen", "Create task") : action === "page" ? t("Seite erstellen", "Create page") : t("Eintrag erstellen", "Create record")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// ---- AI ----

export type MailAiRequest =
  | { action: "summarize" | "tasks"; text: string }
  | { action: "reply"; text: string; tone: Tone; instructions?: string }
  | { action: "compose"; instructions: string; text?: string; tone: Tone }
  | { action: "improve"; text: string; tone: Tone };
const TONES = ["friendly", "short", "formal"] as const;
export type Tone = (typeof TONES)[number];
// The tone a <select> picked (only its options come back).
export const toneOf = (value: string) => TONES.find((tone) => tone === value);

export async function mailAi(request: MailAiRequest, locale: string): Promise<{ text?: string; tasks?: string[] }> {
  return api<{ text?: string; tasks?: string[] }>("/api/mail/ai", { ...request, locale });
}

// The notice before a mail goes to the instance's AI: once per mail (per
// unlock), unless "Nicht mehr fragen".
export function AiNotice({ onConfirm, onClose }: { onConfirm: () => void; onClose: () => void }) {
  const t = useT();
  const ctx = useMailContext();
  const { runtime } = useMail();
  const [skip, setSkip] = useState(false);
  return (
    <Modal open onClose={onClose} title={t("KI für Mail", "AI for mail")}>
      <div className="mail-form">
        <p className="mail-note">
          <Sparkle size={16} aria-hidden="true" />
          <strong>{t("Diese Mail wird an den KI-Dienst der Instanz geschickt. Flowplan speichert sie nicht.", "This mail is sent to the instance's AI service. Flowplan does not store it.")}</strong>
        </p>
        <p className="muted">
          {t(
            "Der Text geht über den Server von Flowplan an den KI-Anbieter, den die Administration eingestellt hat. Gezählt werden nur die Tokens. Alles andere bleibt verschlüsselt in deinem Browser.",
            "The text goes through Flowplan's server to the AI provider the administrators set up. Only the tokens are counted. Everything else stays encrypted in your browser.",
          )}
        </p>
        <label className="checkbox-label mail-check">
          <input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} />
          {t("Nicht mehr fragen", "Don't ask again")}
        </label>
        <div className="mail-actions-row">
          <Button onClick={onClose}>{t("Abbrechen", "Cancel")}</Button>
          <Button
            variant="primary"
            onClick={() => {
              if (skip) runtime.updateSettings({ aiNoticeSkip: true }).catch((e) => ctx.notifyError(mailErrorText(e, t)));
              onConfirm();
            }}
          >
            {t("Senden", "Send")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// Mails whose AI notice was confirmed since the vault was unlocked.
const confirmedMails = new Set<string>();
export function useAiGate(mailKey: string) {
  const { snapshot } = useMail();
  const [waiting, setWaiting] = useState<(() => void) | null>(null);
  const run = (work: () => void) => {
    if (!aiNoticeNeeded(snapshot.settings, confirmedMails, mailKey)) return work();
    setWaiting(() => work);
  };
  const notice = waiting ? (
    <AiNotice
      onClose={() => setWaiting(null)}
      onConfirm={() => {
        confirmedMails.add(mailKey);
        const work = waiting;
        setWaiting(null);
        work();
      }}
    />
  ) : null;
  return { run, notice };
}

export function MailAiBar({ envelope, mail, onDraftReply }: { envelope: ListedEnvelope; mail: ParsedMail; onDraftReply: (text: string) => void }) {
  const t = useT();
  const locale = useLocale();
  const ctx = useMailContext();
  const gate = useAiGate(envelopeKey(envelope));
  const [busy, setBusy] = useState<"" | "summarize" | "tasks" | "reply">("");
  const [summary, setSummary] = useState("");
  const [tasks, setTasks] = useState<{ text: string; on: boolean }[] | null>(null);
  const [tone, setTone] = useState<Tone>("friendly");
  const [error, setError] = useState("");
  const text = () => aiMailText({ subject: mail.subject, from: fromText(mail), date: (mail.date ?? new Date(envelope.date)).toISOString(), text: mailPlainText(mail) });
  const go = (action: "summarize" | "tasks" | "reply") =>
    gate.run(() => {
      setBusy(action);
      setError("");
      mailAi(action === "reply" ? { action, text: text(), tone } : { action, text: text() }, locale)
        .then((answer) => {
          if (action === "summarize") setSummary(answer.text ?? "");
          else if (action === "tasks") setTasks((answer.tasks ?? []).map((task) => ({ text: task, on: true })));
          else onDraftReply(answer.text ?? "");
        })
        .catch((e) => setError(errorMessage(e) ?? ""))
        .finally(() => setBusy(""))
        .catch((cause) => {
          console.warn("Mail: AI answer failed", cause);
        });
    });
  const createTasks = async () => {
    const chosen = (tasks ?? []).filter((task) => task.on && task.text.trim());
    setBusy("tasks");
    try {
      for (const task of chosen) await api("/api/command", { action: "task.add", workspaceId: ctx.workspaceId, text: taskTextOf(task.text), today: today(), zone: zone() });
      showNotice(chosen.length === 1 ? t("1 Aufgabe erstellt.", "1 task created.") : t(`${chosen.length} Aufgaben erstellt.`, `${chosen.length} tasks created.`));
      setTasks(null);
    } catch (e) {
      setError(errorMessage(e) ?? "");
    } finally {
      setBusy("");
    }
  };
  return (
    <section className="mail-ai" aria-label={t("KI für diese Mail", "AI for this mail")}>
      <div className="mail-ai-buttons">
        <Button size="sm" variant="ghost" icon={<Sparkle size={16} />} loading={busy === "summarize"} onClick={() => go("summarize")}>
          {t("Zusammenfassen", "Summarize")}
        </Button>
        <Button size="sm" variant="ghost" icon={<ListChecks size={16} />} loading={busy === "tasks"} onClick={() => go("tasks")}>
          {t("Aufgaben vorschlagen", "Suggest tasks")}
        </Button>
        <span className="mail-ai-reply">
          <Button size="sm" variant="ghost" icon={<ArrowBendUpLeft size={16} />} loading={busy === "reply"} onClick={() => go("reply")}>
            {t("Antwort entwerfen", "Draft a reply")}
          </Button>
          <Select className="control-sm" aria-label={t("Ton der Antwort", "Tone of the reply")} value={tone} onChange={(e) => setTone(toneOf(e.target.value) ?? tone)}>
            <option value="friendly">{t("Freundlich", "Friendly")}</option>
            <option value="short">{t("Kurz", "Short")}</option>
            <option value="formal">{t("Förmlich", "Formal")}</option>
          </Select>
        </span>
      </div>
      {error && (
        <p className="form-error text-danger text-md wrap-anywhere" role="alert">
          {error}
        </p>
      )}
      {summary && (
        <div className="mail-ai-result" role="status">
          <strong>{t("Zusammenfassung", "Summary")}</strong>
          <p>{summary}</p>
        </div>
      )}
      {tasks && (
        <div className="mail-ai-result">
          <strong>{t("Vorgeschlagene Aufgaben", "Suggested tasks")}</strong>
          {tasks.length === 0 ? (
            <p className="muted">{t("Keine Aufgaben gefunden.", "No tasks found.")}</p>
          ) : (
            <ul className="mail-ai-tasks">
              {tasks.map((task, i) => (
                <li key={i}>
                  <label className="checkbox-label mail-check">
                    <input type="checkbox" checked={task.on} onChange={(e) => setTasks(tasks.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />
                    {task.text}
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className="mail-actions-row">
            <Button size="sm" onClick={() => setTasks(null)}>
              {t("Verwerfen", "Discard")}
            </Button>
            {tasks.some((x) => x.on) && (
              <Button size="sm" variant="primary" loading={busy === "tasks"} onClick={() => {
                  createTasks().catch((cause) => {
                    console.warn("Mail: creating tasks failed", cause);
                  });
                }}>
                {t("Ausgewählte erstellen", "Create selected")}
              </Button>
            )}
          </div>
        </div>
      )}
      {gate.notice}
    </section>
  );
}
