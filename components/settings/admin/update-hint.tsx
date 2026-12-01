"use client";
// The hint "Flowplan X.Y.Z ist verfügbar" for instance administrators
// (lib/update-check.ts): which version, the running one, the release
// notes, the security lines of the release with a badge, the update command
// to copy and the docs page on updating. On the instance's overview
// (components/settings/start.tsx, loaded only when there is a hint) with
// "Später", which puts off this version for this administrator; in
// Instanz → Name & Version always.
import { useState } from "react";
import { ArrowCircleUp, Copy, ShieldWarning } from "@phosphor-icons/react";
import type { UpdateHint } from "@/lib/update-check";
import { useT } from "../../i18n";
import { StatusBadge } from "../../settings-ui";
import { copyRefusedText, copyToClipboard } from "../../clipboard-fallback";
import { useDocs } from "./parts";

export const UPDATE_COMMAND = "docker compose pull && docker compose up -d";

export default function UpdateHintCard({ hint, onLater }: { hint: UpdateHint; onLater?: () => void }) {
  const t = useT();
  const docs = useDocs();
  const [copied, setCopied] = useState(false);
  const [refused, setRefused] = useState(false);
  const security = hint.security.length > 0;
  return (
    <section className={`update-hint${security ? " security" : ""}`} aria-labelledby="update-hint-title" data-version={hint.latest}>
      <div className="update-hint-head">
        {security ? <ShieldWarning size={20} aria-hidden="true" /> : <ArrowCircleUp size={20} aria-hidden="true" />}
        <h3 id="update-hint-title">
          {hint.beta
            ? t(`Du nutzt eine Beta (Basis ${hint.current}); ${hint.latest} ist als stabile Version erschienen`, `You run a beta (based on ${hint.current}); ${hint.latest} is out as a stable version`)
            : t(`Flowplan ${hint.latest} ist verfügbar (du hast ${hint.current})`, `Flowplan ${hint.latest} is available (you have ${hint.current})`)}
        </h3>
        <span className="update-hint-badges">
          {security && <StatusBadge tone="warn">{t("Sicherheitsupdate", "Security update")}</StatusBadge>}
          {hint.beta && <StatusBadge tone="info">{t("Beta", "Beta")}</StatusBadge>}
        </span>
      </div>
      {security && (
        <ul className="update-hint-security" aria-label={t("Sicherheit", "Security")}>
          {hint.security.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      )}
      <label className="update-hint-command">
        <span>{t("Mit Docker Compose aktualisieren", "Update with Docker Compose")}</span>
        <span className="copy-field">
          <input readOnly value={UPDATE_COMMAND} onFocus={(e) => e.target.select()} spellCheck={false} />
          <button
            type="button"
            className="button compact"
            onClick={async (e) => {
              const field = e.currentTarget.previousElementSibling as HTMLInputElement | null;
              if (await copyToClipboard(UPDATE_COMMAND)) {
                setRefused(false);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              } else {
                field?.focus();
                setRefused(true);
              }
            }}
          >
            <Copy size={15} aria-hidden="true" /> {copied ? t("Kopiert", "Copied") : t("Kopieren", "Copy")}
          </button>
        </span>
        {refused && <small role="status">{copyRefusedText(t)}</small>}
      </label>
      <div className="update-hint-actions">
        {hint.url && (
          <a href={hint.url} target="_blank" rel="noreferrer">
            {t("Versionshinweise", "Release notes")}
          </a>
        )}
        <a href={docs("updates")} target="_blank" rel="noreferrer">
          {t("So aktualisierst du", "How to update")}
        </a>
        {onLater && (
          <button type="button" className="button compact" onClick={onLater}>
            {t("Später", "Later")}
          </button>
        )}
      </div>
    </section>
  );
}
