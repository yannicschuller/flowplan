"use client";
// Administration → Überwachung → Fehler im Detail: "GitHub-Issue öffnen"
// shows exactly what goes to GitHub – the title and the fields of the bug
// report template, from the public report (modules/platform/error-report.ts publicReport:
// no request ids, instance or host names, roles, addresses) – and opens the
// new issue in a new tab. The address is built here in the browser; the
// server never talks to GitHub. "Als gemeldet markieren" stores the fact
// (and the issue's address, if pasted) for the weekly digest.
import { useAdminAction } from "./parts";
import { detailSubhead } from "./monitoring-subhead";
import { useCallback, useRef, useState } from "react";
import { ArrowSquareOut, Copy } from "@phosphor-icons/react";
import { githubIssue, publicReportText, type PublicErrorReport } from "@/modules/platform/error-report";
import { issuePreviewStack } from "./monitoring-disclosure";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";

export function ErrorIssueDialog({ report, onClose }: { report: PublicErrorReport; onClose: () => void }) {
  const t = useT();
  const issue = githubIssue(report);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [copying, setCopying] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const copyButton = useCallback(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    clearTimeout(timer.current);
    setCopied(false);
    setCopyFailed(false);
    setCopying(true);
    try {
      await navigator.clipboard.writeText(publicReportText(report));
      setCopied(true);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyFailed(true);
    } finally {
      setCopying(false);
    }
  };
  const fields: [string, string][] = [
    [t("Was ist passiert?", "What happened?"), issue.fields.what],
    [t("Schritte zum Nachstellen", "Steps to reproduce"), issue.fields.steps],
    [t("Was hast du erwartet?", "What did you expect?"), issue.fields.expected],
    [t("Installationsdetails", "Installation details"), issue.fields.diagnostics],
    [t("Protokoll", "Logs"), issue.fields.logs],
  ];
  return (
    <Modal open onClose={onClose} title={t("GitHub-Issue: Vorschau", "GitHub issue: preview")} wide sheet>
      <div className="display-grid min-w-0 grid-cols-1 gap-2">
        <p className="muted">
          {t(
            "Genau das steht im neuen Issue, das GitHub in einem neuen Tab öffnet – erst dein Klick dort auf „Create“ schickt es ab. Keine Fehler-IDs, keine Instanz- oder Hostnamen, keine Rollen.",
            "Exactly this goes into the new issue that GitHub opens in a new tab – only your click on “Create” there sends it. No error IDs, no instance or host names, no roles.",
          )}
        </p>
        <h3 className={detailSubhead}>{t("Titel", "Title")}</h3>
        <pre className={issuePreviewStack} role="region" aria-label={t("Titel", "Title")} tabIndex={0}>
          {issue.title}
        </pre>
        {fields.map(([label, text]) => (
          <section key={label} aria-label={label}>
            <h3 className={detailSubhead}>{label}</h3>
            <pre className={issuePreviewStack} role="region" aria-label={label} tabIndex={0}>
              {text}
            </pre>
          </section>
        ))}
        {copyFailed && <p role="alert">{t("Kopieren fehlgeschlagen.", "Copying failed.")}</p>}
        <div className="modal-actions">
          <button type="button" className="button" ref={copyButton} disabled={copying} onClick={copy}>
            <Copy size={15} aria-hidden /> {copied ? t("Kopiert", "Copied") : t("Bericht kopieren", "Copy report")}
          </button>
          <a className="button primary" href={issue.url} target="_blank" rel="noopener noreferrer">
            <ArrowSquareOut size={15} aria-hidden /> {t("Auf GitHub öffnen", "Open on GitHub")}
          </a>
        </div>
      </div>
    </Modal>
  );
}

// "Als gemeldet markieren": the issue's address is optional.
export function MarkReportedDialog({ onClose, onSave }: { onClose: () => void; onSave: (issueUrl: string) => Promise<void> }) {
  const t = useT();
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState("");
  const [busy, run] = useAdminAction(setFailed);
  return (
    <Modal sheet open onClose={() => !busy && onClose()} title={t("Als gemeldet markieren", "Mark as reported")}>
      <form
        className="ws-form display-grid gap-fixed-14"
        onSubmit={(e) => {
          e.preventDefault();
          return run(async () => {
            setFailed("");
            await onSave(url.trim());
            onClose();
          });
        }}
      >
        <p className="muted">
          {t(
            "Die wöchentliche Fehlerübersicht nennt diese Fehlerart dann nicht mehr – erst wieder, wenn sie nach vier ruhigen Wochen zurückkommt.",
            "The weekly error summary then no longer names this kind of error – only again if it comes back after four quiet weeks.",
          )}
        </p>
        {failed && (
          <p role="alert" className="error">
            {failed}
          </p>
        )}
        <div className="ws-field display-grid gap-fixed-6 min-w-0">
          <label htmlFor="error-issue-url">{t("Adresse des Issues (optional)", "Address of the issue (optional)")}</label>
          <input id="error-issue-url" type="url" inputMode="url" autoComplete="off" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/anhdd-kuro/knote/issues/…" maxLength={300} disabled={busy} />
        </div>
        <div className="modal-actions ws-form-actions">
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="submit" className="button primary" disabled={busy}>
            {t("Als gemeldet markieren", "Mark as reported")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
