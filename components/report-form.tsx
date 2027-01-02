"use client";
// The form of "Inhalt melden" (app/report/page.tsx, lib/content-reports.ts).
// It works without JavaScript as a plain form (POST /api/report, then the
// confirmation); with it, it sends JSON, keeps what was typed on a refusal
// and makes name and e-mail optional only for the CSAM reason.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useT } from "./i18n";
import { Select } from "./select";
import { serverMessage } from "@/lib/server-message";
import { anonymousReason, isReportReason, REPORT_LIMITS, REPORT_REASON_TEXTS, REPORT_REASONS } from "@/lib/content-report-reasons";

type Target = { share?: string; page?: string; row?: string; form?: string; collect?: string };

export function ReportForm({ target, url, error: initialError = "" }: { target: Target; url: string; error?: string }) {
  const t = useT();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const [done, setDone] = useState<{ reference: string; mailed: boolean } | null>(null);
  const optional = isReportReason(reason) && anonymousReason(reason);
  // The form also works without scripts: until they run, the reason is the
  // browser's own list (app/globals.css), then the one of the app, with what
  // was chosen meanwhile.
  const plain = useRef<HTMLSelectElement>(null);
  const [scripted, setScripted] = useState(false);
  useEffect(() => {
    setReason(plain.current?.value ?? "");
    setScripted(true);
  }, []);
  const reasons = (
    <>
      <option value="" disabled>
        {t("Bitte wählen", "Please choose")}
      </option>
      {REPORT_REASONS.map((r) => (
        <option key={r} value={r}>
          {t(REPORT_REASON_TEXTS[r].de, REPORT_REASON_TEXTS[r].en)}
        </option>
      ))}
    </>
  );
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key) ?? "");
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...target,
          reason: text("reason"),
          explanation: text("explanation"),
          name: text("name"),
          email: text("email"),
          goodFaith: data.get("goodFaith") === "on",
          website: text("website"),
        }),
      });
      const answer = (await response.json().catch(() => ({}))) as { reference?: string; mailed?: boolean; error?: string; details?: string[] };
      if (!response.ok || !answer.reference) {
        setError(serverMessage(answer.details?.[0] || answer.error) || t("Die Meldung konnte nicht gesendet werden. Versuche es noch einmal.", "The report could not be sent. Try again."));
        return;
      }
      setDone({ reference: answer.reference, mailed: !!answer.mailed });
      requestAnimationFrame(() => document.getElementById("report-done")?.focus());
    } catch {
      setError(t("Keine Verbindung. Bitte versuche es noch einmal.", "No connection. Please try again."));
    } finally {
      setBusy(false);
    }
  };
  if (done) return <ReportDone reference={done.reference} mailed={done.mailed} back={url} />;
  return (
    <form className="report-form" action="/api/report" method="post" onSubmit={submit} aria-busy={busy}>
      {Object.entries(target).map(([key, value]) => value && <input key={key} type="hidden" name={key} value={value} />)}
      <label>
        {t("Grund", "Reason")}
        {scripted ? (
          <Select name="reason" required value={reason} onChange={(e) => setReason(e.target.value)}>
            {reasons}
          </Select>
        ) : (
          <select ref={plain} name="reason" required defaultValue="">
            {reasons}
          </select>
        )}
      </label>
      <label>
        {t("Was ist an dem Inhalt nicht in Ordnung?", "What is wrong with the content?")}
        <small className="muted">
          {t(
            "Beschreibe möglichst genau, welcher Teil der Seite betroffen ist und warum er rechtswidrig ist oder gegen die Regeln verstößt.",
            "Describe as precisely as you can which part of the page is affected and why it is illegal or breaks the rules.",
          )}
        </small>
        <textarea name="explanation" required maxLength={REPORT_LIMITS.explanation} rows={6} />
      </label>
      <div className="report-person">
        <label>
          {optional ? t("Name (freiwillig)", "Name (optional)||person") : t("Name", "Name")}
          <input name="name" autoComplete="name" maxLength={REPORT_LIMITS.name} required={!!reason && !optional} />
        </label>
        <label>
          {optional ? t("E-Mail-Adresse (freiwillig)", "E-mail address (optional)") : t("E-Mail-Adresse", "E-mail address")}
          <input name="email" type="email" autoComplete="email" maxLength={REPORT_LIMITS.email} required={!!reason && !optional} />
        </label>
      </div>
      <p className="muted small report-hint">
        {optional
          ? t(
              "Für diesen Grund kannst du ohne Namen und E-Mail-Adresse melden. Mit E-Mail-Adresse bekommst du eine Eingangsbestätigung und die Entscheidung.",
              "For this reason you can report without a name and e-mail address. With an e-mail address you get a receipt and the decision.",
            )
          : t(
              "Deine E-Mail-Adresse wird nur für die Eingangsbestätigung und die Entscheidung verwendet. Wer den Inhalt veröffentlicht hat, erfährt nicht, wer gemeldet hat.",
              "Your e-mail address is used only for the receipt and the decision. Whoever published the content does not learn who reported it.",
            )}
      </p>
      {/* Left empty by people: a script fills in every field. */}
      <label className="report-website" aria-hidden="true">
        Website
        <input name="website" tabIndex={-1} autoComplete="off" />
      </label>
      <label className="report-check">
        <input type="checkbox" name="goodFaith" required />
        <span>
          {t(
            "Ich bin in gutem Glauben überzeugt, dass die Angaben richtig und vollständig sind.",
            "I am convinced in good faith that the information is correct and complete.",
          )}
        </span>
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button className="button primary" disabled={busy}>
        {busy ? t("Wird gesendet …", "Sending …") : t("Meldung senden", "Send report")}
      </button>
    </form>
  );
}

export function ReportDone({ reference, mailed, back }: { reference: string; mailed: boolean; back?: string }) {
  const t = useT();
  return (
    <section className="report-done" id="report-done" tabIndex={-1} role="status">
      <h2>{t("Danke – deine Meldung ist eingegangen", "Thank you – your report was received")}</h2>
      <p>
        {t("Nummer der Meldung", "Report number")}: <strong className="report-reference">{reference}</strong>
      </p>
      <p className="muted">
        {mailed
          ? t("Wir haben dir eine Bestätigung per E-Mail geschickt. Sobald entschieden ist, bekommst du eine Nachricht.", "We sent you a confirmation by e-mail. Once a decision is made, you get a message.")
          : t("Die Administration prüft deine Meldung. Notiere dir die Nummer, wenn du später nachfragen möchtest.", "The administration will review your report. Note the number if you want to ask about it later.")}
      </p>
      {back && (
        <a className="button" href={back}>
          {t("Zurück zur Seite", "Back to the page")}
        </a>
      )}
    </section>
  );
}
