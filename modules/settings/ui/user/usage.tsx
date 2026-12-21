"use client";
// Settings → Speicher & KI: everything about what a person has on this
// instance in one place – storage (used, limit, where it comes from), the
// largest upload, own workspaces, storage per workspace, the AI quota with
// its periods and what happens afterwards, the models, and the instance's
// "Mehr Speicher oder KI?" link. Texts and shares: modules/admin/limits-summary.ts.
import { displayDate } from "@/modules/shared/display-date";
import { ArrowRight, ArrowSquareOut, Gauge } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { explainStorage, storageSizeText } from "@/modules/admin/limit-explain";
import { USAGE_LINK, afterLine, aiState, aiSummary, instanceCeiling, personalPeriod, quotaPossible, storageSummary, type MyLimits, type T } from "@/modules/admin/limits-summary";
import { AI_REASON_TEXT, type AiStatus } from "@/modules/shared/features";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { QuotaBarList } from "@/modules/ai/ui/ai-quota-bars";
import { upToLabel } from "@/modules/ui/ui/ai-model-choice";
import { resetText, useAiQuota } from "@/modules/admin/ui/ai-quota";
import { useUserSettings } from "../user-context";
import type { UserLimitField } from "@/modules/admin/user-limits";
import { minutesShare, usedMinutesText, type TranscriptionQuotaInfo } from "@/modules/transcription/transcription-quota-text";
import { UsageOverview } from "../previews";
import { CALL_AUDIO_ONLY_FROM, CALL_MAX_PEOPLE } from "@/modules/shared/limits";
import { useModuleShown } from "@/modules/feature-modules/feature-modules-client";

export default function UsageSection() {
  const t = useT();
  const { boot } = useUserSettings();
  // The AI switched off in Funktionen (#1374): storage only.
  const aiShown = useModuleShown("ai");
  // The notice may have asked a while ago: this page shows the numbers of now.
  const quota = useAiQuota(aiShown && quotaPossible(boot.ai, !!boot.user.demo), true);
  return (
    <>
      <UsageOverview quota={quota} />
      {boot.myLimits && <StorageCard limits={boot.myLimits} />}
      {boot.myLimits?.transcription && <TranscriptionCard limits={boot.myLimits} quota={boot.myLimits.transcription} />}
      {boot.myLimits?.mediaServerConfigured && <CallsCard limits={boot.myLimits} />}
      {aiShown && <AiCard ai={boot.ai} quota={quota} />}
      {boot.myLimits?.moreUrl && (
        <div className="usage-more flex justify-start m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-18)]" id="more">
          <a className="button primary" href={boot.myLimits.moreUrl} target="_blank" rel="noopener noreferrer">
            {aiShown ? t("Mehr Speicher oder KI?", "More storage or AI?") : t("Mehr Speicher?", "More storage?")}
            <ArrowSquareOut size={14} aria-hidden />
          </a>
        </div>
      )}
    </>
  );
}

// "aus Gruppe Flowplan Plus", "25 GB aus Gruppe Flowplan Plus + 50 GB aus
// Gruppe Flowplan +50 GB", "für dich festgelegt" or null (the default).
function sourceText(limits: MyLimits, field: UserLimitField, t: T) {
  const source = limits.sources?.[field];
  const groupName = (group: string | null) => (group && limits.groupNames?.[group]) || t("einer deiner Gruppen", "one of your groups");
  const sum = explainStorage(source, t, groupName, LOCALE_TAG);
  if (sum) return sum;
  if (!source || source.from === "default") return null;
  if (source.from === "user") return t("für dich festgelegt", "set for you");
  const name = groupName(source.group);
  return t(`aus Gruppe ${name}`, `from group ${name}`);
}

const bytesText = (bytes: number) => {
  const mb = bytes / 1024 / 1024;
  return mb >= 1024
    ? `${(mb / 1024).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })} GB`
    : `${mb.toLocaleString(LOCALE_TAG, { maximumFractionDigits: mb < 10 ? 1 : 0 })} MB`;
};

function UsageBar({ label, text, share, note }: { label: string; text: string; share: number | null; note?: string | null }) {
  const tone = share === null ? "" : share >= 1 ? " full" : share >= 0.8 ? " high" : "";
  return (
    <div className={`usage-bar${tone}`}>
      <div className="usage-bar-text flex flex-wrap justify-between gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-12)] text-secondary-text [font-size:var(--text-md)]">
        <span>{label}</span>
        <strong>{text}</strong>
      </div>
      {share !== null && <progress max={1000} value={Math.round(share * 1000)} aria-label={label} />}
      {note && <small className="limit-source block text-secondary-text [font-size:var(--text-sm)]">{note}</small>}
    </div>
  );
}

function StorageCard({ limits }: { limits: MyLimits }) {
  const t = useT();
  const storage = storageSummary(limits, t, LOCALE_TAG);
  const source = limits.admin ? t("Als Administrator hast du keine Grenzen.", "As an administrator you have no limits.") : sourceText(limits, "storageMb", t) || t("Standard dieser Instanz", "This instance's default");
  const perWorkspace = limits.byWorkspace || [];
  const workspacesSource = sourceText(limits, "workspaces", t);
  return (
    <SettingGroup
      id="storage"
      title={t("Speicher", "Storage")}
      description={
        limits.admin || limits.moreUrl
          ? t("So viel steht dir auf dieser Instanz zur Verfügung.", "This is what you have on this instance.")
          : t("So viel steht dir auf dieser Instanz zur Verfügung. Mehr gibt es bei den Admins.", "This is what you have on this instance. Admins can give you more.")
      }
    >
      <div className="setting-row wide">
        <UsageBar label={t("Deine Dateien und Bilder", "Your files and images")} text={storage.text} share={storage.share} note={source} />
        {storage.level === 100 && <p className="usage-warn m-[theme(--spacing-fixed-8)_0_0] text-danger [font-size:var(--text-sm-plus)]">{t("Dein Speicher ist voll: Neue Dateien passen erst wieder, wenn du Platz schaffst.", "Your storage is full: new files only fit once you make room.")}</p>}
      </div>
      {perWorkspace.length > 0 && (
        <SettingRow anchor="per-workspace" label={t("Nach Arbeitsbereich", "By workspace")} description={t("Deine Dateien in den Arbeitsbereichen, in denen du Mitglied bist.", "Your files in the workspaces you are a member of.")} wide>
          <ul className="usage-workspaces display-grid gap-fixed-4 m-[0] p-[0] [list-style:none] [font-size:var(--text-md)]">
            {perWorkspace.map((w) => (
              <li key={w.id}>
                <span>{w.name}</span>
                <strong>{bytesText(w.bytes)}</strong>
              </li>
            ))}
          </ul>
        </SettingRow>
      )}
      <SettingRow anchor="upload" label={t("Größte Datei beim Hochladen", "Largest upload")} description={sourceText(limits, "uploadMb", t) ?? undefined}>
        <strong className="setting-value [font-size:var(--text-md-plus)] [font-variant-numeric:tabular-nums]">{storageSizeText(limits.uploadMb, LOCALE_TAG)}</strong>
      </SettingRow>
      <SettingRow anchor="workspaces" label={t("Eigene Arbeitsbereiche", "Own workspaces")} description={workspacesSource ?? undefined}>
        <strong className="setting-value [font-size:var(--text-md-plus)] [font-variant-numeric:tabular-nums]">
          {limits.workspaces ? t(`${limits.ownedWorkspaces} von ${limits.workspaces}`, `${limits.ownedWorkspaces} of ${limits.workspaces}`) : t(`${limits.ownedWorkspaces} · unbegrenzt`, `${limits.ownedWorkspaces} · unlimited`)}
        </strong>
      </SettingRow>
    </SettingGroup>
  );
}

// Transcription minutes this month (#817, modules/transcription/transcription-quota.ts).
function TranscriptionCard({ limits, quota }: { limits: MyLimits; quota: TranscriptionQuotaInfo }) {
  const t = useT();
  const share = minutesShare(quota);
  const reset = displayDate(quota.resetAt, "UTC");
  const source = limits.admin ? t("Als Administrator hast du keine Grenzen.", "As an administrator you have no limits.") : sourceText(limits, "transcriptionMinutes", t) || t("Standard dieser Instanz", "This instance's default");
  return (
    <SettingGroup
      id="transcription"
      title={t("Transkription", "Transcription")}
      description={t(
        `Sprachnotizen und Besprechungen zählen nach Länge der Aufnahme, je Kalendermonat (UTC). Neu ab ${reset}.`,
        `Voice notes and meetings count by the length of the recording, per calendar month (UTC). Resets on ${reset}.`,
      )}
    >
      <div className="setting-row wide">
        <UsageBar label={t("Transkriptionsminuten", "Transcription minutes")} text={usedMinutesText(quota, t)} share={share} note={source} />
        {share !== null && share >= 1 && (
          <p className="usage-warn m-[theme(--spacing-fixed-8)_0_0] text-danger [font-size:var(--text-sm-plus)]">{t("Deine Transkriptionsminuten für diesen Monat sind aufgebraucht.", "Your transcription minutes for this month are used up.")}</p>
        )}
      </div>
      <SettingRow anchor="recording-length" label={t("Längste Aufnahme", "Longest recording")} description={sourceText(limits, "recordingMaxMinutes", t) ?? undefined}>
        <strong className="setting-value [font-size:var(--text-md-plus)] [font-variant-numeric:tabular-nums]">{t(`${Math.round(quota.recordingMaxSeconds / 60)} Minuten`, `${Math.round(quota.recordingMaxSeconds / 60)} minutes`)}</strong>
      </SettingRow>
      <SettingRow anchor="live-transcription" label={t("Live-Transkription", "Live transcription")} description={sourceText(limits, "liveTranscription", t) ?? undefined}>
        <strong className="setting-value [font-size:var(--text-md-plus)] [font-variant-numeric:tabular-nums]">{quota.live ? t("an", "on||switch") : t("aus", "off")}</strong>
      </SettingRow>
    </SettingGroup>
  );
}

// Calls you start: over the instance's media server, or peer to peer
// (modules/calls/route.ts) – only where the instance has a media server.
function CallsCard({ limits }: { limits: MyLimits }) {
  const t = useT();
  const on = limits.mediaServer !== false;
  const source = limits.admin ? t("Als Administrator hast du keine Grenzen.", "As an administrator you have no limits.") : sourceText(limits, "mediaServer", t) || t("Standard dieser Instanz", "This instance's default");
  return (
    <SettingGroup
      id="calls"
      title={t("Anrufe", "Calls")}
      description={
        on
          ? t("Anrufe, die du startest, laufen über den Medienserver: große Anrufe, Aufzeichnungen und Webinare.", "Calls you start run over the media server: large calls, recordings and webinars.")
          : t(
              `Anrufe, die du startest, laufen direkt zwischen den Teilnehmenden – mit bis zu ${CALL_MAX_PEOPLE} Personen, ab ${CALL_AUDIO_ONLY_FROM} nur Audio. Große Anrufe, Aufzeichnungen und Webinare gibt es im Abo mit Medienserver.`,
              `Calls you start run directly between the participants – up to ${CALL_MAX_PEOPLE} people, audio only from ${CALL_AUDIO_ONLY_FROM}. Large calls, recordings and webinars come with a plan that includes the media server.`,
            )
      }
    >
      <SettingRow anchor="media-server" label={t("Medienserver für Anrufe", "Media server for calls")} description={source}>
        <strong className="setting-value [font-size:var(--text-md-plus)] [font-variant-numeric:tabular-nums]">{on ? t("an", "on||switch") : t("aus", "off")}</strong>
      </SettingRow>
    </SettingGroup>
  );
}

function AiCard({ ai, quota }: { ai: AiStatus | null | undefined; quota: ReturnType<typeof useAiQuota> }) {
  const t = useT();
  const state = aiState(ai, quota);
  if (state === "none") return null;
  const summary = aiSummary(ai, quota, t, LOCALE_TAG);
  const personal = personalPeriod(quota);
  const ceiling = instanceCeiling(quota);
  const periods = quota ? quota.periods.filter((p) => p.level === "person" || p === ceiling) : [];
  const offReason = Object.values(ai?.features || {}).find((f) => f.reason)?.reason;
  return (
    <SettingGroup
      id="ai"
      title={t("KI-Kontingent", "AI quota")}
      description={t(
        "Wie viel KI über den Anbieter der Instanz dir bleibt. Ein eigener KI-Anbieter und die KI auf dem Gerät zählen nicht dazu.",
        "How much AI through the instance's provider you have left. Your own AI provider and on-device AI do not count.",
      )}
    >
      {state === "quota" && quota ? (
        <div className="setting-row wide">
          <QuotaBarList status={quota} periods={periods} />
          {personal &&
            (quota.after ? (
              <p className="muted ai-quota-free">
                {afterLine(quota, t, LOCALE_TAG)!.spent && quota.after.resetAt
                  ? t(
                      `Danach ging es mit ${quota.after.model} weiter – auch das ist aufgebraucht. KI ist aus bis ${resetText({ ...personal, resetAt: Math.min(quota.after.resetAt, personal.resetAt) }, quota.timeZone)}.`,
                      `After that, AI went on with ${quota.after.model} – that is used up as well. AI is off until ${resetText({ ...personal, resetAt: Math.min(quota.after.resetAt, personal.resetAt) }, quota.timeZone)}.`,
                    )
                  : afterLine(quota, t, LOCALE_TAG)!.left
                    ? t(`Danach geht es mit ${quota.after.model} weiter – ${afterLine(quota, t, LOCALE_TAG)!.left}.`, `After that, AI goes on with ${quota.after.model} – ${afterLine(quota, t, LOCALE_TAG)!.left}.`)
                    : t(`Danach geht es mit ${quota.after.model} weiter.`, `After that, AI goes on with ${quota.after.model}.`)}
              </p>
            ) : (
              <p className="muted ai-quota-free">
                {t(`Danach ist KI aus – bis ${resetText(personal, quota.timeZone)}.`, `After that, AI is off – until ${resetText(personal, quota.timeZone)}.`)}
              </p>
            ))}
          {ceiling && (
            <p className="muted ai-quota-free">
              {t("Das Kontingent der ganzen Instanz ist bald erreicht – dann ist KI für alle bis zum Neubeginn aus.", "The whole instance's quota is nearly reached – then AI is off for everyone until it resets.")}
            </p>
          )}
          <p className="muted ai-quota-unit">{quota.unit === "cost" ? t("Geschätzte Kosten aus den Preisen je Modell.", "Estimated cost from the prices per model.") : t("Tokens: Eingabe und Ausgabe zusammen.", "Tokens: input and output together.")}</p>
        </div>
      ) : (
        <div className="setting-row wide">
          <UsageBar label={t("KI", "AI")} text={summary.text} share={null} />
          <small className="muted">
            {state === "off"
              ? offReason
                ? t(AI_REASON_TEXT[offReason][0], AI_REASON_TEXT[offReason][1])
                : t("KI ist für dich ausgeschaltet.", "AI is switched off for you.")
              : state === "own"
                ? t("Du nutzt deinen eigenen KI-Anbieter – dafür gilt kein Kontingent.", "You use your own AI provider – no quota applies to it.")
                : t("Für dich gilt kein persönliches Limit.", "No personal limit applies to you.")}
          </small>
        </div>
      )}
      {ai?.provider && (
        <SettingRow
          anchor="models"
          label={t("Deine KI-Modelle", "Your AI models")}
          description={
            ai.provider.source === "user"
              ? t("Von deinem eigenen Anbieter.", "From your own provider.")
              : ai.provider.choice
                ? t(
                    `${upToLabel(ai.provider.choice.models[0].model, t)}: ${ai.provider.choice.models.map((m) => m.model).join(", ")} (Standard: ${ai.provider.choice.default}) – unter KI-Einstellungen oder im KI-Fenster.`,
                    `${upToLabel(ai.provider.choice.models[0].model, t)}: ${ai.provider.choice.models.map((m) => m.model).join(", ")} (default: ${ai.provider.choice.default}) – in the AI settings or the AI panel.`,
                  )
                : ai.provider.assigned
                ? t("Für dich festgelegt von der Administration.", "Set for you by the administration.")
                : t("Das Modell der Instanz.", "The instance's model.")
          }
        >
          <span className="usage-models display-grid gap-fixed-2 min-w-[0]">
            <code>{ai.provider.model}</code>
            {quota?.after && state === "quota" && <small className="muted">{afterLine(quota, t, LOCALE_TAG)!.text}</small>}
          </span>
        </SettingRow>
      )}
      <SettingRow label={t("KI-Einstellungen", "AI settings")} description={t("Funktionen, eigener Anbieter und worauf die KI zugreifen darf.", "Features, own provider and what the AI may access.")}>
        <a className="button" href={settingsHash({ area: "settings", section: "ai" })}>
          {t("Öffnen", "Open")}
        </a>
      </SettingRow>
    </SettingGroup>
  );
}

// The short line in Konto & Sicherheit and KI: where storage and the AI
// quota went (no bars of their own there).
export function UsageMovedNote({ summary }: { summary?: string }) {
  const t = useT();
  return (
    <p className="usage-moved flex items-start gap-fixed-8 m-[0_0_theme(--spacing-fixed-18)] p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-14)] text-secondary-text [font-size:var(--text-md)] [line-height:1.45]">
      <Gauge size={16} aria-hidden />
      <span>
        {summary ? `${summary} · ` : ""}
        {t("Speicher, Upload-Grenze und KI-Kontingent findest du unter", "Storage, upload limit and AI quota are under")}{" "}
        <a href={USAGE_LINK}>
          {t("Speicher & KI", "Storage & AI")}
          <ArrowRight size={13} aria-hidden />
        </a>
      </span>
    </p>
  );
}
