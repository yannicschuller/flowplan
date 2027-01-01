"use client";
// Settings → Arbeitsbereich → Besprechungen (#199, lib/meetings.ts): the
// default instructions of new meeting blocks, what happens to the audio
// after the transcript, whether recording needs everyone's consent and the
// glossary the speech recognition gets (names, acronyms) and the languages
// the meetings are held in (#778), and the results suggested from
// transcripts (#1317, lib/ai/results.ts).
// Members read, owners change.
import { useMemo, useState } from "react";
import { Info } from "@phosphor-icons/react";
import { useLocale, useT } from "../../i18n";
import { GroupLoading, SaveState, SettingGroup, SettingRow, SwitchRow, useSaveState } from "../../settings-ui";
import { Select } from "../../select";
import { api } from "../../ui";
import { useLoad } from "../../use-load";
import { useUserSettings } from "../user-context";
import { MEETING_LANGUAGES, MEETING_LANGUAGE_NAMES, MEETING_PRESETS, MEETING_PRESET_LABELS, type MeetingLanguage } from "@/lib/meeting-core";
import { RESULT_TYPES, type ResultSettings, type ResultType } from "@/lib/ai/results-core";

type Settings = {
  instructions: string;
  prompt: string;
  retention: "delete" | "keep" | "days";
  retentionDays: number;
  consentRequired: boolean;
  consentText: string;
  glossary: string;
  languages: MeetingLanguage[];
  results: ResultSettings;
  defaultConsentText: string;
  transcription: boolean;
  transcriptionLanguageFixed?: boolean;
};

export default function MeetingsSection() {
  const t = useT();
  const { boot, owner } = useUserSettings();
  const workspaceId = boot.workspace.id;
  const { data: settings, error, reload, set: setSettings } = useLoad(() => api<Settings>(`/api/meetings/settings?workspaceId=${workspaceId}`), { key: workspaceId });
  // One save at a time is shown, in the heading of the group it belongs to.
  const [status, runSave] = useSaveState();
  const [savedIn, setSavedIn] = useState("");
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
  const save = async (group: string, change: Partial<Settings>) => {
    if (!settings) return;
    // Optimistic; a failed save puts back what the server still has (#746).
    const before = Object.fromEntries(Object.keys(change).map((key) => [key, settings[key as keyof Settings]])) as Partial<Settings>;
    setSettings((s) => ({ ...s, ...change }));
    setSavedIn(group);
    await runSave(async () => {
      try {
        setSettings(await api<Settings>("/api/meetings/settings", { workspaceId, settings: change }));
      } catch (e) {
        setSettings((s) => ({ ...s, ...before }));
        throw e;
      }
    });
  };
  const saveState = (group: string) => savedIn === group && status.state !== "idle" && <SaveState status={status} />;
  const typeLabel = (type: ResultType) =>
    ({
      task: t("Aufgaben", "Tasks"),
      decision: t("Entscheidungen", "Decisions"),
      record: t("Einträge in Datenbanken", "Records in databases"),
      followup: t("Folgetermine", "Follow-ups"),
      page: t("Seiten", "Pages"),
      database: t("Neue Datenbanken", "New databases"),
    })[type];
  const databases = boot.pages.filter((p) => p.kind === "database" && !p.deleted_at);
  if (!settings) return <GroupLoading error={error} onRetry={reload} />;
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
        actions={saveState("instructions")}
        title={t("Anweisungen", "Instructions")}
        description={t("Womit neue Besprechungsblöcke zusammengefasst werden; jeder Block kann sie ändern.", "How new meeting blocks are summarised; each block can change it.")}
      >
        <SettingRow label={t("Standard", "Default")} id="meeting-instructions">
          <Select id="meeting-instructions" value={settings.instructions} disabled={!owner} onChange={(e) => void save("instructions", { instructions: e.target.value })}>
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
              defaultValue={settings.prompt}
              onBlur={(e) => e.target.value !== settings.prompt && void save("instructions", { prompt: e.target.value })}
            />
          </SettingRow>
        )}
      </SettingGroup>
      <SettingGroup
        id="languages"
        actions={saveState("languages")}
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
                        void save("languages", { languages: MEETING_LANGUAGES.filter((l) => (l === code ? e.target.checked : settings.languages.includes(l))) })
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
        id="results"
        actions={saveState("results")}
        title={t("Ergebnisse", "Results")}
        description={t(
          "Aufgaben, Entscheidungen, Einträge und Folgetermine aus Besprechungen und Aufzeichnungen vorschlagen. Geschrieben wird nur, was jemand prüft und annimmt – mit den eigenen Rechten.",
          "Suggest tasks, decisions, records and follow-ups from meetings and recordings. Only what someone reviews and accepts is written – with their own permissions.",
        )}
      >
        <SettingRow label={t("Ergebnisse aus Transkripten vorschlagen", "Suggest results from transcripts")} id="meeting-results">
          <Select id="meeting-results" value={settings.results.mode} disabled={!owner} onChange={(e) => void save("results", { results: { ...settings.results, mode: e.target.value as ResultSettings["mode"] } })}>
            <option value="off">{t("Aus", "Off")}</option>
            <option value="button">{t("Auf Knopfdruck", "On a button")}</option>
            <option value="auto">{t("Automatisch nach der Verarbeitung", "Automatically after processing")}</option>
          </Select>
        </SettingRow>
        {settings.results.mode !== "off" && (
          <>
            <SettingRow
              label={t("Arten von Ergebnissen", "Kinds of results")}
              wide
              description={settings.results.mode === "auto" ? t("Automatisch heißt: vorbereiten und im Eingang Bescheid geben – nie selbst schreiben.", "Automatically means: prepare them and say so in the inbox – never write anything.") : undefined}
            >
              <ul className="meeting-languages" aria-label={t("Arten von Ergebnissen", "Kinds of results")}>
                {RESULT_TYPES.map((type) => (
                  <li key={type}>
                    <label>
                      <input
                        type="checkbox"
                        checked={settings.results.types.includes(type)}
                        disabled={!owner}
                        onChange={(e) => void save("results", { results: { ...settings.results, types: RESULT_TYPES.filter((x) => (x === type ? e.target.checked : settings.results.types.includes(x))) } })}
                      />
                      <span>{typeLabel(type)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </SettingRow>
            <SettingRow label={t("Aufgaben standardmäßig in", "Tasks go to by default")} id="meeting-results-tasks">
              <Select
                id="meeting-results-tasks"
                value={settings.results.taskDatabaseId || ""}
                disabled={!owner}
                onChange={(e) => void save("results", { results: { ...settings.results, taskDatabaseId: e.target.value || null } })}
              >
                <option value="">{t("Die Besprechung oder Seite", "The meeting or page")}</option>
                {databases.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title || t("Ohne Titel", "Untitled")}
                  </option>
                ))}
              </Select>
            </SettingRow>
          </>
        )}
      </SettingGroup>
      <SettingGroup
        id="glossary"
        actions={saveState("glossary")}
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
            placeholder={t("z. B. Flowplan, OKR, Ada Lovelace", "e.g. Flowplan, OKR, Ada Lovelace")}
            defaultValue={settings.glossary}
            onBlur={(e) => e.target.value !== settings.glossary && void save("glossary", { glossary: e.target.value })}
          />
        </SettingRow>
      </SettingGroup>
      <SettingGroup
        id="audio"
        actions={saveState("audio")}
        title={t("Audio aufbewahren", "Keep audio")}
        description={t(
          "Nach einem erfolgreichen Transkript. Aufbewahrtes Audio zählt zum Speicher und spielt beim Klick auf eine Quelle ab.",
          "After a successful transcript. Kept audio counts against the storage and plays when a source is clicked.",
        )}
      >
        <SettingRow label={t("Audio", "Audio")} id="meeting-retention">
          <Select id="meeting-retention" value={settings.retention} disabled={!owner} onChange={(e) => void save("audio", { retention: e.target.value as Settings["retention"] })}>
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
              defaultValue={settings.retentionDays}
              onBlur={(e) => {
                const days = Math.max(1, Math.min(3650, Math.round(Number(e.target.value) || 30)));
                if (days !== settings.retentionDays) void save("audio", { retentionDays: days });
              }}
            />
          </SettingRow>
        )}
      </SettingGroup>
      <SettingGroup id="consent" actions={saveState("consent")} title={t("Einwilligung", "Consent")} description={t("Vor jeder Aufnahme erscheint der Hinweis; er lässt sich vorlesen.", "The notice appears before every recording and can be read aloud.")}>
        <SwitchRow
          label={t("Einwilligung erforderlich", "Consent required")}
          description={t("Aufnehmen erst, nachdem bestätigt wurde, dass alle Transkribierten zugestimmt haben.", "Recording only after confirming that everyone transcribed has agreed.")}
          checked={settings.consentRequired}
          disabled={!owner}
          onChange={(consentRequired) => void save("consent", { consentRequired })}
        />
        <SettingRow label={t("Hinweistext", "Notice text")} id="meeting-consent" wide>
          <textarea
            id="meeting-consent"
            rows={3}
            maxLength={2000}
            disabled={!owner}
            placeholder={settings.defaultConsentText}
            defaultValue={settings.consentText}
            onBlur={(e) => e.target.value !== settings.consentText && void save("consent", { consentText: e.target.value })}
          />
        </SettingRow>
      </SettingGroup>
    </>
  );
}
