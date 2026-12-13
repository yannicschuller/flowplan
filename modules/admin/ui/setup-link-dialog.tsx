"use client";
// A setup link opened in the app (#839, modules/feature-modules/feature-assistant/setup-link.ts):
// "#setup?config=v1.…". modules/app-shell/ui/workspace-app.tsx takes the code out of
// the address (so it is not bookmarked or shared by accident) and shows
// this, loaded on demand:
//
//   invalid        what is wrong with the link ("zu lang", "aus einer
//                  neueren Version", "beschädigt", "enthält ein Feld für ein
//                  Geheimnis") – nothing else happens;
//   administrator  the instance's feature assistant at the proposal,
//                  pre-filled from the link, under the banner "Vorschlag aus
//                  einem Link – prüfe ihn …" (modules/feature-modules/ui/feature-assistant.tsx).
//                  Nothing is applied before "Übernehmen" and the questions
//                  after it; protective settings only when ticked;
//   anyone else    "Dieser Link richtet eine Instanz ein und ist für Admins
//                  gedacht". A link that hides blocks for new accounts
//                  ("default-hidden") offers to hide them in the person's own
//                  account – only hiding, never showing, nothing for anyone
//                  else (profile.modules, as Settings → Funktionen).
// Signed out, the link waits for the sign-in (modules/ui/page-location.ts
// loginReturnPath).
import { useMemo, useState } from "react";
import { errorMessage } from "@/modules/platform/error-message";
import { EyeSlash } from "@phosphor-icons/react";
import { decodeSetupConfig, personPart, type SetupConfig, type SetupLinkError } from "@/modules/feature-modules/feature-assistant/setup-link";
import { featureBlock } from "@/modules/feature-modules/feature-blocks";
import { saveFeatureModules, useFeatureModules } from "@/modules/feature-modules/feature-modules-client";
import { aiUsable } from "@/modules/shared/ai-usable";
import type { AiStatus } from "@/modules/shared/features";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { showToast } from "@/modules/ui/ui/toast";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { FEATURE_ICONS, blockLabel, contentPhrase, contentWarning, useFeatureCounts } from "@/modules/feature-modules/ui/feature-cards";
import { FeatureAssistantDialog, setupSourceText } from "@/modules/feature-modules/ui/feature-assistant";

type T = (de: string, en: string) => string;
type Mutate = Parameters<typeof useFeatureCounts>[0];

export function setupErrorText(t: T, error: SetupLinkError): string {
  switch (error.code) {
    case "tooLarge":
      return t(`Dieser Einrichtungslink ist zu lang (höchstens ${error.max} Zeichen) und wurde nicht gelesen.`, `This setup link is too long (at most ${error.max} characters) and was not read.`);
    case "version":
      return t(
        `Dieser Einrichtungslink stammt aus einer neueren K-Note-Version (Format v${error.version}). Aktualisiere K-Note, um ihn zu öffnen.`,
        `This setup link comes from a newer K-Note version (format v${error.version}). Update K-Note to open it.`,
      );
    case "encoding":
      return t("Dieser Einrichtungslink ist beschädigt – vielleicht wurde er beim Kopieren abgeschnitten.", "This setup link is damaged – perhaps it was cut off when it was copied.");
    case "secret":
      return t(
        `Dieser Einrichtungslink enthält ein Feld für ein Geheimnis („${error.field}“). Einrichtungslinks tragen nie Passwörter oder Schlüssel – er wurde nicht gelesen.`,
        `This setup link holds a field for a secret (“${error.field}”). Setup links never carry passwords or keys – it was not read.`,
      );
    case "invalid":
      return error.field
        ? t(`Dieser Einrichtungslink ist ungültig (Feld „${error.field}“).`, `This setup link is invalid (field “${error.field}”).`)
        : t("Dieser Einrichtungslink ist ungültig.", "This setup link is invalid.");
  }
}

export default function SetupLinkDialog({
  code,
  isAdmin,
  demo,
  ai,
  mutate,
  workspaceId,
  onClose,
}: {
  code: string;
  isAdmin: boolean;
  demo: boolean;
  ai: AiStatus | null | undefined;
  mutate: Mutate;
  workspaceId: string;
  onClose: () => void;
}) {
  const t = useT();
  const decoded = useMemo(() => decodeSetupConfig(code), [code]);
  const modules = useFeatureModules();
  if (!decoded.ok)
    return (
      <Modal sheet open title={t("Einrichtungslink", "Setup link")} onClose={onClose}>
        <p role="alert" className="error">
          {setupErrorText(t, decoded.error)}
        </p>
        <div className="modal-actions">
          <button type="button" className="button primary" onClick={onClose}>
            {t("Schließen", "Close")}
          </button>
        </div>
      </Modal>
    );
  if (isAdmin && !demo)
    return (
      <FeatureAssistantDialog
        mode="instance"
        mutate={mutate}
        workspaceId={workspaceId}
        ai={aiUsable(ai, "assistant") && !modules.effective.includes("ai")}
        preset={{ config: decoded.config, notes: decoded.notes }}
        onClose={onClose}
      />
    );
  return <PersonNote config={decoded.config} mutate={mutate} onClose={onClose} />;
}

function PersonNote({ config, mutate, onClose }: { config: SetupConfig; mutate: Mutate; onClose: () => void }) {
  const t = useT();
  const modules = useFeatureModules();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const part = personPart(config, { hidden: modules.hidden, instanceOff: modules.off, workspaceOff: modules.workspaceOff });
  const counts = useFeatureCounts(mutate, part.newlyHidden.length ? { scope: "me" } : null);
  const source = setupSourceText(t, config.source);
  const apply = async () => {
    const lines: string[] = [];
    for (const m of part.newlyHidden) {
      const n = counts?.[m] ?? 0;
      const have = n > 0 ? contentPhrase(t, featureBlock(m), n) : null;
      if (have) lines.push(contentWarning(t, "person", have, blockLabel(t, m)));
    }
    if (lines.length && !(await confirmDanger(lines.join(" "), t("Ausblenden", "Hide")))) return;
    setBusy(true);
    setError("");
    try {
      await saveFeatureModules(mutate, part.hidden);
      const n = part.newlyHidden.length;
      showToast({ text: n === 1 ? t("1 Funktion für dich ausgeblendet.", "1 feature hidden for you.") : t(`${n} Funktionen für dich ausgeblendet.`, `${n} features hidden for you.`) });
      onClose();
    } catch (e) {
      setError(errorMessage(e) ?? "");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal sheet open title={t("Einrichtungslink", "Setup link")} onClose={onClose}>
      <div className="display-grid gap-2.5 leading-[1.5] [&_p]:m-0">
        <p>
          <strong>{t("Dieser Link richtet eine Instanz ein und ist für Admins gedacht.", "This link sets up an instance and is meant for administrators.")}</strong>
        </p>
        {source && <p className="assistant-hint text-secondary-text text-sm-plus leading-body">{source}</p>}
        <p>{t("Für die Instanz ändert sich dadurch nichts. Wenn du ihn bekommen hast, gib ihn an die Administration deiner Instanz weiter.", "Nothing changes for the instance through it. If someone sent it to you, pass it on to your instance’s administrators.")}</p>
        {part.newlyHidden.length > 0 ? (
          <>
            <p>
              {t(
                "Du kannst den Vorschlag für dich selbst übernehmen: Diese Funktionen werden nur in deinem Konto ausgeblendet. Was du davon schon hast, bleibt erhalten, und unter Einstellungen → Funktionen ist alles einen Klick entfernt.",
                "You can take the proposal for yourself: these features are hidden in your own account only. What you have of them is kept, and everything is one click away under Settings → Features.",
              )}
            </p>
            <ul className="flex flex-wrap gap-1.5 m-0 p-0 list-none" aria-label={t("Für dich ausblenden", "Hide for you")}>
              {part.newlyHidden.map((m) => {
                const Icon = FEATURE_ICONS[featureBlock(m).icon] ?? EyeSlash;
                return (
                  <li key={m} className="inline-flex items-center gap-1.25 py-0.75 px-2.5 border border-border rounded-control bg-surface text-sm-plus">
                    <Icon size={14} aria-hidden /> {blockLabel(t, m)}
                  </li>
                );
              })}
            </ul>
          </>
        ) : config.level === "default-hidden" && config.off.length > 0 ? (
          <p className="assistant-hint text-secondary-text text-sm-plus leading-body">{t("Was der Link für neue Konten ausblendet, ist für dich schon ausgeblendet.", "What the link hides for new accounts is hidden for you already.")}</p>
        ) : null}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
      <div className="modal-actions">
        <button type="button" className={part.newlyHidden.length ? "button" : "button primary"} onClick={onClose}>
          {t("Schließen", "Close")}
        </button>
        {part.newlyHidden.length > 0 && (
          <button type="button" className="button primary" disabled={busy} onClick={apply}>
            <EyeSlash size={15} aria-hidden /> {t("Für mich ausblenden", "Hide for me")}
          </button>
        )}
      </div>
    </Modal>
  );
}

