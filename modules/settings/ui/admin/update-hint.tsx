"use client";
// The hint "Flowplan X.Y.Z ist verfügbar" for instance administrators
// (modules/admin/update-check.ts): which version, the running one, the release
// notes, the security lines of the release with a badge, the update command
// to copy for the way the instance is installed (modules/admin/update-howto.ts: Docker
// Compose, Helm; none for the others) and the docs page on updating. On the instance's overview
// (modules/settings/ui/start.tsx, loaded only when there is a hint) with
// "Später", which puts off this version for this administrator; in
// Instanz → Name & Version always.
import { useState } from "react";
import { ArrowCircleUp, Copy, ShieldWarning } from "@phosphor-icons/react";
import type { UpdateHint } from "@/modules/admin/update-check";
import { updateHowTo } from "@/modules/admin/update-howto";
import { useT } from "@/modules/i18n/ui/i18n";
import { StatusBadge } from "@/modules/ui/ui/form-primitives";
import { copyRefusedText, copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { useDocs } from "./parts";

export default function UpdateHintCard({ hint, onLater, installMethod }: { hint: UpdateHint; onLater?: () => void; installMethod?: string | null }) {
  const t = useT();
  const docs = useDocs();
  // Unknown (an older answer): Docker Compose, the usual way.
  const howTo = updateHowTo(installMethod ?? "docker");
  const command = howTo.command;
  const [copied, setCopied] = useState(false);
  const [refused, setRefused] = useState(false);
  const security = hint.security.length > 0;
  return (
    <section className={`update-hint${security ? " security" : ""}`} aria-labelledby="update-hint-title" data-version={hint.latest}>
      <div className="update-hint-head flex flex-wrap items-center gap-[theme(--spacing-fixed-6)_theme(--spacing-fixed-10)]">
        {security ? <ShieldWarning size={20} aria-hidden="true" /> : <ArrowCircleUp size={20} aria-hidden="true" />}
        <h3 id="update-hint-title">
          {hint.beta
            ? t(`Du nutzt eine Beta (Basis ${hint.current}); ${hint.latest} ist als stabile Version erschienen`, `You run a beta (based on ${hint.current}); ${hint.latest} is out as a stable version`)
            : t(`K-Note ${hint.latest} ist verfügbar (du hast ${hint.current})`, `K-Note ${hint.latest} is available (you have ${hint.current})`)}
        </h3>
        <span className="update-hint-badges flex flex-wrap gap-fixed-6">
          {security && <StatusBadge tone="warn">{t("Sicherheitsupdate", "Security update")}</StatusBadge>}
          {hint.beta && <StatusBadge tone="info">{t("Beta", "Beta")}</StatusBadge>}
        </span>
      </div>
      {security && (
        <ul className="update-hint-security display-grid gap-fixed-4 m-[0] pl-fixed-20 text-secondary-text" aria-label={t("Sicherheit", "Security")}>
          {hint.security.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      )}
      {howTo.kind === "coolify" && <p className="update-hint-howto m-[0] text-secondary-text [font-size:var(--text-sm-plus)]">{t("In Coolify: „Redeploy“ in der Ressource holt das neue Image.", "In Coolify: “Redeploy” in the resource pulls the new image.")}</p>}
      {command && (
        <label className="update-hint-command display-grid gap-fixed-4">
          <span>{howTo.kind === "helm" ? t("Mit Helm aktualisieren", "Update with Helm") : t("Mit Docker Compose aktualisieren", "Update with Docker Compose")}</span>
          <span className="copy-field flex gap-fixed-6">
            <input readOnly value={command} onFocus={(e) => e.target.select()} spellCheck={false} />
            <button
              type="button"
              className="button compact"
              onClick={async (e) => {
                const field = e.currentTarget.previousElementSibling;
                if (await copyToClipboard(command)) {
                  setRefused(false);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                } else {
                  if (field instanceof HTMLInputElement) field.focus();
                  setRefused(true);
                }
              }}
            >
              <Copy size={15} aria-hidden="true" /> {copied ? t("Kopiert", "Copied") : t("Kopieren", "Copy")}
            </button>
          </span>
          {refused && <small role="status">{copyRefusedText(t)}</small>}
        </label>
      )}
      <div className="update-hint-actions flex flex-wrap items-center gap-[theme(--spacing-fixed-6)_theme(--spacing-fixed-16)]">
        {hint.url && (
          <a href={hint.url} target="_blank" rel="noreferrer">
            {t("Versionshinweise", "Release notes")}
          </a>
        )}
        <a href={docs(howTo.page, howTo.anchorDe, howTo.anchorEn)} target="_blank" rel="noreferrer">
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
