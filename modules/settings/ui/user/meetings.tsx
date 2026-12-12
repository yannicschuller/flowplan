"use client";
// Settings → Arbeitsbereich → Besprechungen (#199, modules/meetings/meetings.ts): the
// default instructions of new meeting blocks, what happens to the audio
// after the transcript, whether recording needs everyone's consent and the
// glossary the speech recognition gets (names, acronyms) and the languages
// the meetings are held in (#778).
// Members read, owners change.
import { useMemo, useReducer, useState } from "react";
import { Info } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup, SettingRow, SwitchRow } from "@/modules/settings-kit/ui/settings-ui";
import { Select } from "@/modules/ui/ui/select";
import { useUserSettings } from "../user-context";
import { MEETING_LANGUAGE_NAMES, MEETING_PRESETS, MEETING_PRESET_LABELS, type MeetingLanguage, type MeetingPreset } from "@/modules/meetings/meeting-core";
import { MEETING_LANGUAGES } from "@/modules/shared/meeting-languages";
import { useMeetingSettings } from "@/modules/meetings/ui/meeting-settings-query";
import type { MeetingSettingsAnswer } from "@/modules/meetings/meetings";

type Settings = MeetingSettingsAnswer;

export default function MeetingsSection() {
  const { boot } = useUserSettings();
  return <MeetingSettingsForm key={boot.workspace.id} workspaceId={boot.workspace.id} />;
}

function MeetingSettingsForm({ workspaceId }: { workspaceId: string }) {
  const t = useT();
  const { owner, onError } = useUserSettings();
  const { settings, read, mutation } = useMeetingSettings(workspaceId, onError);
  const [draft, setDraft] = useState<{ field: keyof Settings; value: string } | null>(null);
  const locale = useLocale();
  // A language's name in the interface language, next to its own name.
  const languageName = useMemo(() => {
    let names: Intl.DisplayNames | null = null;
    try {
      names = new Intl.DisplayNames([locale], { type: "language" });
    } catch {}
    return (code: MeetingLanguage) => {
      const name = names?.of(code === "zh" ? "zh-Hans" : code) || "";
      return name && name !== code ? name.charAt(0).toLocaleUpperCase(locale) + name.slice(1) : "";
    };
  }, [locale]);
  // Query batches mutation notifications. A controlled checkbox needs the
  // pending patch in the same React event, before the browser restores it.
  const [, renderPending] = useReducer((revision: number) => revision + 1, 0);
  const save = (change: Partial<Settings>) => {
    mutation.mutate(change);
    renderPending();
  };
  if (read.isError && !settings) {
    return (
      <p role="alert">
        {read.error.message}{" "}
        <button type="button" className="text-button" onClick={() => read.refetch()}>
          {t("Erneut versuchen", "Try again")}
        </button>
      </p>
    );
  }
  if (!settings)
    return (
      <p className="settings-loading" role="status">
        {t("Wird geladen …", "Loading …")}
      </p>
    );
  return (
    <>
      {!settings.transcription && (
        <p className="callout meetings-note" role="note">
          <Info size={18} aria-hidden />
          <span>
            {t(
              "Transkription ist auf diesem Server nicht eingerichtet (WHISPER_URL). Besprechungsblöcke funktionieren dann nur mit eigener Agenda.",
              "Transcription is not set up on this server (WHISPER_URL). Meeting blocks then only work with your own agenda.",
            )}
          </span>
        </p>
      )}
      <SettingGroup
        id="instructions"
        title={t("Anweisungen", "Instructions")}
        description={t("Womit neue Besprechungsblöcke zusammengefasst werden; jeder Block kann sie ändern.", "How new meeting blocks are summarised; each block can change it.")}
      >
        <SettingRow label={t("Standard", "Default")} id="meeting-instructions">
          <Select id="meeting-instructions" value={settings.instructions} disabled={!owner} onChange={(e) => void save({ instructions: e.target.value as MeetingPreset })}>
            {MEETING_PRESETS.map((p) => (
              <option key={p} value={p}>
                {t(MEETING_PRESET_LABELS[p][0], MEETING_PRESET_LABELS[p][1])}
              </option>
            ))}
          </Select>
        </SettingRow>
        {settings.instructions === "custom" && (
          <SettingRow label={t("Eigene Anweisung", "Custom instructions")} id="meeting-prompt" wide>
            <textarea
              id="meeting-prompt"
              rows={3}
              maxLength={4000}
              disabled={!owner}
              value={draft?.field === "prompt" ? draft.value : settings.prompt}
              onChange={(e) => setDraft({ field: "prompt", value: e.target.value })}
              onBlur={(e) => {
                setDraft(null);
                if (e.target.value !== settings.prompt) save({ prompt: e.target.value });
              }}
            />
          </SettingRow>
        )}
      </SettingGroup>
      <SettingGroup
        id="languages"
        title={t("Sprachen der Besprechungen", "Meeting languages")}
        description={t(
          "In welchen Sprachen eure Besprechungen stattfinden. Keine Auswahl: Die Sprache wird unter allen erkannt. Eine: Zusammenfassungen sind immer in dieser Sprache. Mehrere: Die Sprache wird nur unter diesen erkannt.",
          "The languages your meetings are held in. None selected: the language is detected among all of them. One: summaries are always in that language. Several: the language is detected among those only.",
        )}
      >
        <SettingRow
          label={t("Sprachen", "Languages")}
          wide
          description={
            settings.languages.length === 1 && settings.transcription
              ? settings.transcriptionLanguageFixed
                ? t(
                    "Die Spracherkennung nutzt die Sprache, die der Server festlegt (WHISPER_LANGUAGE); die Auswahl gilt für die Zusammenfassung.",
                    "The speech recognition uses the language the server sets (WHISPER_LANGUAGE); the choice applies to the summary.",
                  )
                : t("Die Spracherkennung bekommt diese Sprache ebenfalls vorgegeben.", "The speech recognition is told this language as well.")
              : undefined
          }
        >
          <ul className="meeting-languages" aria-label={t("Sprachen der Besprechungen", "Meeting languages")}>
            {MEETING_LANGUAGES.map((code) => {
              const local = languageName(code);
              return (
                <li key={code}>
                  <label>
                    <input
                      type="checkbox"
                      checked={settings.languages.includes(code)}
                      disabled={!owner}
                      onChange={(e) =>
                        void save({ languages: MEETING_LANGUAGES.filter((l) => (l === code ? e.target.checked : settings.languages.includes(l))) })
                      }
                    />
                    <span lang={code}>{MEETING_LANGUAGE_NAMES[code]}</span>
                    {local && local !== MEETING_LANGUAGE_NAMES[code] && <span className="meeting-languages-code">{local}</span>}
                  </label>
                </li>
              );
            })}
          </ul>
        </SettingRow>
      </SettingGroup>
      <SettingGroup
        id="glossary"
        title={t("Vokabular", "Vocabulary")}
        description={t(
          "Namen, Abkürzungen und Fachbegriffe, die die Spracherkennung richtig schreiben soll – einer pro Zeile oder durch Kommas getrennt. Nur die ersten rund 550 Zeichen werden verwendet.",
          "Names, acronyms and terms the speech recognition should spell right – one per line or separated by commas. Only the first 550 or so characters are used.",
        )}
      >
        <SettingRow label={t("Glossar", "Glossary")} id="meeting-glossary" wide>
          <textarea
            id="meeting-glossary"
            rows={3}
            maxLength={2000}
            disabled={!owner || !settings.transcription}
            placeholder={t("z. B. K-Note, OKR, Ada Lovelace", "e.g. K-Note, OKR, Ada Lovelace")}
            value={draft?.field === "glossary" ? draft.value : settings.glossary}
            onChange={(e) => setDraft({ field: "glossary", value: e.target.value })}
            onBlur={(e) => {
              setDraft(null);
              if (e.target.value !== settings.glossary) save({ glossary: e.target.value });
            }}
          />
        </SettingRow>
      </SettingGroup>
      <SettingGroup
        id="audio"
        title={t("Audio aufbewahren", "Keep audio")}
        description={t(
          "Nach einem erfolgreichen Transkript. Aufbewahrtes Audio zählt zum Speicher und spielt beim Klick auf eine Quelle ab.",
          "After a successful transcript. Kept audio counts against the storage and plays when a source is clicked.",
        )}
      >
        <SettingRow label={t("Audio", "Audio")} id="meeting-retention">
          <Select id="meeting-retention" value={settings.retention} disabled={!owner} onChange={(e) => void save({ retention: e.target.value as Settings["retention"] })}>
            <option value="delete">{t("Nach dem Transkript löschen", "Delete after the transcript")}</option>
            <option value="days">{t("Nach einigen Tagen löschen", "Delete after some days")}</option>
            <option value="keep">{t("Behalten", "Keep")}</option>
          </Select>
        </SettingRow>
        {settings.retention === "days" && (
          <SettingRow label={t("Tage", "Days")} id="meeting-days">
            <input
              id="meeting-days"
              type="number"
              min={1}
              max={3650}
              disabled={!owner}
              value={draft?.field === "retentionDays" ? draft.value : settings.retentionDays}
              onChange={(e) => setDraft({ field: "retentionDays", value: e.target.value })}
              onBlur={(e) => {
                setDraft(null);
                const days = Math.max(1, Math.min(3650, Math.round(Number(e.target.value) || 30)));
                if (days !== settings.retentionDays) void save({ retentionDays: days });
              }}
            />
          </SettingRow>
        )}
      </SettingGroup>
      <SettingGroup id="consent" title={t("Einwilligung", "Consent")} description={t("Vor jeder Aufnahme erscheint der Hinweis; er lässt sich vorlesen.", "The notice appears before every recording and can be read aloud.")}>
        <SwitchRow
          label={t("Einwilligung erforderlich", "Consent required")}
          description={t("Aufnehmen erst, nachdem bestätigt wurde, dass alle Transkribierten zugestimmt haben.", "Recording only after confirming that everyone transcribed has agreed.")}
          checked={settings.consentRequired}
          disabled={!owner}
          onChange={(consentRequired) => void save({ consentRequired })}
        />
        <SettingRow label={t("Hinweistext", "Notice text")} id="meeting-consent" wide>
          <textarea
            id="meeting-consent"
            rows={3}
            maxLength={2000}
            disabled={!owner}
            placeholder={settings.defaultConsentText}
            value={draft?.field === "consentText" ? draft.value : settings.consentText}
            onChange={(e) => setDraft({ field: "consentText", value: e.target.value })}
            onBlur={(e) => {
              setDraft(null);
              if (e.target.value !== settings.consentText) save({ consentText: e.target.value });
            }}
          />
        </SettingRow>
      </SettingGroup>
    </>
  );
}
