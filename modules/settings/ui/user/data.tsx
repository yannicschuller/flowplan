"use client";
// Settings → Arbeitsbereich → Import & Export, in four groups:
// Import (the import assistant, modules/import-export/ui/import-wizard.tsx, for every
// source; the Slack export with its own flow; a marketplace template),
// Export (the workspace as ZIP or JSON, a space as Markdown, PDF or EPUB),
// Sicherungen (restoring a Flowplan archive; the instance's backups live in
// the administration) and Papierkorb & Aufbewahrung.
import { z } from "zod";
import { useState, type ReactNode } from "react";
import { ArrowRight, DownloadSimple, Storefront, UploadSimple } from "@phosphor-icons/react";
import { serverMessage } from "@/modules/i18n/server-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, ApiError, download, downloadBlob } from "@/modules/ui/ui/ui";
import { SpaceExportDialog } from "@/modules/import-export/ui/space-export";
import dynamic from "@/modules/ui/ui/lazy-view";
import { settingsHash } from "@/modules/settings-kit/settings-sections";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";
import { importLimitLine, importLimitOf } from "@/modules/import-export/ui/import-client";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { settingsError, settingsHandler, useUserSettings } from "../user-context";
import { MarketplaceLink, TemplateFileButton } from "@/modules/editor-kit/ui/marketplace";
import { SlackImportRow } from "./slack-import";
const ImportWizard = dynamic(() => import("@/modules/import-export/ui/import-wizard").then((m) => ({ default: m.ImportWizard })), { ssr: false });

const StudyAnkiImport = dynamic(() => import("@/modules/study/ui/anki-import").then((m) => ({ default: m.StudyAnkiImport })), { ssr: false });

// `link`: a page to open next to the text (the import report).
type Result = { tone: "ok" | "error"; text: string; link?: { href: string; label: string } } | null;

// What an import or export said, next to its button.
function Outcome({ result }: { result: Result }) {
  return (
    <p role="status" className={`ws-result${result?.tone === "error" ? " error" : ""}`} hidden={!result}>
      {result?.text}
      {result?.link && (
        <>
          {" "}
          <a href={result.link.href}>{result.link.label}</a>
        </>
      )}
    </p>
  );
}

function FileButton({ label, busyLabel, busy, disabled, accept, multiple, inputLabel, onFiles }: { label: string; busyLabel?: string; busy?: boolean; disabled?: boolean; accept: string; multiple?: boolean; inputLabel?: string; onFiles: (files: File[], input: HTMLInputElement) => void }) {
  return (
    <label className={`button file-label ws-file${disabled || busy ? " disabled" : ""}`}>
      <UploadSimple aria-hidden />
      {busy && busyLabel ? busyLabel : label}
      <input
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        aria-label={inputLabel}
        disabled={disabled || busy}
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files || []);
          if (files.length) onFiles(files, e.currentTarget);
        }}
      />
    </label>
  );
}

function Stack({ children }: { children: ReactNode }) {
  return <div className="ws-stack display-grid gap-fixed-6">{children}</div>;
}

const importReport = z.object({
  omittedSettings: z.object({ linkRules: z.number(), fonts: z.number(), theme: z.number(), printPresets: z.number() }).partial().nullish(),
}).nullish();

export default function DataSection() {
  const t = useT();
  const { boot, mutate, onRefresh, onError, owner } = useUserSettings();
  const canWrite = boot.workspace.role !== "viewer";
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [spaceExport, setSpaceExport] = useState(false);
  const importLimit = importLimitOf(boot.myLimits);
  const chatOn = moduleShownIn(useHiddenModules(), "chat");
  // The import assistant and the Anki import it hands over to.
  const [wizard, setWizard] = useState(false);
  const [anki, setAnki] = useState<{ file: File | null; spaceId: string } | null>(null);
  // Imports go to plain spaces (not end-to-end encrypted).
  const importSpaces = boot.spaces.filter((s) => !("encrypted" in s && s.encrypted) && !("encrypt_titles" in s && s.encrypt_titles));
  const [results, setResults] = useState<Record<string, Result>>({});
  // Link rules, faces or a theme of a restored archive that did not pass
  // the settings' checks (modules/import-export/archive.ts omittedSettings).
  const omittedNote = (omitted?: { linkRules?: number; fonts?: number; theme?: number; printPresets?: number }) => {
    const n = (omitted?.linkRules || 0) + (omitted?.fonts || 0) + (omitted?.theme || 0) + (omitted?.printPresets || 0);
    if (!n) return "";
    return ` ${n === 1 ? t("Eine ungültige Einstellung des Arbeitsbereichs (Link-Regel, Schrift oder Aussehen) wurde nicht übernommen.", "One invalid workspace setting (link rule, font or appearance) was not taken over.") : t(`${n} ungültige Einstellungen des Arbeitsbereichs (Link-Regeln, Schriften oder Aussehen) wurden nicht übernommen.`, `${n} invalid workspace settings (link rules, fonts or appearance) were not taken over.`)}`;
  };
  const report = (key: string, result: Result) => setResults((all) => ({ ...all, [key]: result }));
  const fail = (key: string) => (text: string) => report(key, { tone: "error", text });
  return (
    <>
      <SettingGroup
        id="import"
        title={t("Import", "Import||section")}
        description={canWrite ? t("Inhalte aus Dateien und anderen Werkzeugen übernehmen.", "Bring in content from files and other tools.") : t("Importieren dürfen nur Mitglieder mit Bearbeitungsrechten.", "Only members who may edit can import.")}
      >
        <SettingRow
          anchor="import-tools"
          label={t("Importieren", "Import")}
          description={`${t(
            "Notion, Obsidian, AFFiNE, Confluence, Evernote, Google Docs, Word, GoodNotes, PDF, Markdown, CSV und Excel, Jira und Trello, Anki, BookStack und mehr: Ein Assistent führt dich durch Quelle, Datei oder Verbindung, Vorschau, Ziel und Optionen. Zieh eine Datei hinein – K-Note erkennt, woher sie kommt.",
            "Notion, Obsidian, AFFiNE, Confluence, Evernote, Google Docs, Word, GoodNotes, PDF, Markdown, CSV and Excel, Jira and Trello, Anki, BookStack and more: an assistant takes you through source, file or connection, preview, target and options. Drop a file into it – K-Note recognises where it comes from.",
          )} ${importLimitLine(t, importLimit)}`.trim()}
        >
          <button type="button" className="button primary" disabled={!canWrite} onClick={() => setWizard(true)}>
            <UploadSimple aria-hidden /> {t("Importieren …", "Import …")}
          </button>
        </SettingRow>
        <SlackImportRow />
        {boot.instance?.marketplace && !boot.workspace.guest && (
          <SettingRow
            anchor="marketplace-file"
            label={t("Vorlage aus dem Marketplace", "Template from the marketplace")}
            description={t("Eine heruntergeladene .flowplan-template-Datei: Vorlage, Workflow, Whiteboard-Vorlage, Erscheinungsbild oder automatische Links. Vor dem Import siehst du, was entsteht.", "A downloaded .flowplan-template file: template, workflow, whiteboard template, appearance or automatic links. Before the import you see what will be created.")}
          >
            <div className="ws-buttons flex flex-wrap gap-fixed-8">
              <TemplateFileButton config={boot.instance.marketplace} />
              <MarketplaceLink config={boot.instance.marketplace} className="button compact">
                <Storefront aria-hidden /> {t("Marketplace öffnen", "Open the marketplace")}
              </MarketplaceLink>
            </div>
          </SettingRow>
        )}
      </SettingGroup>

      {wizard && (
        <ImportWizard
          workspace={{ id: boot.workspace.id, name: boot.workspace.name }}
          spaces={importSpaces}
          pages={boot.pages}
          canWrite={canWrite}
          importLimit={importLimit}
          slack={owner && chatOn}
          mutate={mutate}
          onRefresh={onRefresh}
          onClose={() => setWizard(false)}
          onAnki={(file, spaceId) => {
            setWizard(false);
            setAnki({ file, spaceId });
          }}
          onSlack={() => {
            setWizard(false);
            location.hash = settingsHash({ area: "settings", section: "data", anchor: "slack" });
          }}
        />
      )}
      {anki && (
        <StudyAnkiImport
          open
          initialFile={anki.file}
          spaceId={anki.spaceId}
          workspaceId={boot.workspace.id}
          spaces={importSpaces}
          onClose={() => {
            setAnki(null);
            onRefresh().catch((cause) => onError(settingsError(cause)));
          }}
        />
      )}

      <SettingGroup id="export" title={t("Export", "Export||section")} description={t("Eine Kopie von allem, was du lesen darfst – zum Archivieren oder für einen Umzug.", "A copy of everything you may read – to archive or to move.")}>
        <SettingRow
          label={t("Arbeitsbereich als ZIP", "Workspace as ZIP")}
          description={t(
            "Das ZIP-Inhaltsarchiv enthält zugängliche Seiten einschließlich Papierkorb, Datenbanken, interne Verknüpfungen, Seiten- und Datensatzvorlagen, Kommentare, Versionen, Favoriten und hochgeladene Dateien.",
            "The ZIP content archive contains accessible pages including the trash, databases, internal links, page and record templates, comments, versions, favourites and uploaded files.",
          )}
        >
          <Stack>
            <button
              className="button primary"
              disabled={archiveBusy}
              onClick={settingsHandler(async () => {
                setArchiveBusy(true);
                report("archive", null);
                try {
                  const response = await fetch(`/api/backup?workspace=${boot.workspace.id}`);
                  if (!response.ok) throw new ApiError(serverMessage((await response.json()).error), response.status);
                  downloadBlob(`flowplan-${new Date().toISOString().slice(0, 10)}.zip`, await response.blob());
                } finally {
                  setArchiveBusy(false);
                }
              }, fail("archive"))}
            >
              <DownloadSimple aria-hidden />
              {archiveBusy ? t("Archiv wird verarbeitet …", "Processing archive …") : t("ZIP mit Dateien exportieren", "Export ZIP with files")}
            </button>
            <Outcome result={results.archive} />
          </Stack>
        </SettingRow>
        <SettingRow label={t("Arbeitsbereich als JSON", "Workspace as JSON")} description={t("Seiten und Datenbanken ohne Dateien, für Skripte und ältere Importe.", "Pages and databases without files, for scripts and older imports.")}>
          <Stack>
            <button
              className="button"
              onClick={settingsHandler(async () => {
                report("json", null);
                const data = await api(`/api/export?workspace=${boot.workspace.id}`);
                download("flowplan-export.json", JSON.stringify(data, null, 2), "application/json");
              }, fail("json"))}
            >
              <DownloadSimple aria-hidden />
              {t("JSON ohne Dateien exportieren", "Export JSON without files")}
            </button>
            <Outcome result={results.json} />
          </Stack>
        </SettingRow>
        <SettingRow
          label={t("Einen Bereich", "One space")}
          description={t(
            "Eine lesbare Kopie eines Bereichs als Markdown-ZIP, PDF oder E-Book – zum Archivieren, offline Lesen oder für ein eigenes Git-Repository.",
            "A readable copy of a space as a Markdown ZIP, PDF or e-book – to archive, read offline or put into your own Git repository.",
          )}
        >
          <button className="button" disabled={!boot.spaces.length} onClick={() => setSpaceExport(true)}>
            <DownloadSimple aria-hidden />
            {t("Bereich exportieren …", "Export space …")}
          </button>
        </SettingRow>
        {spaceExport && <SpaceExportDialog spaces={boot.spaces} onClose={() => setSpaceExport(false)} />}
      </SettingGroup>

      <SettingGroup id="backups" title={t("Sicherungen", "Backups")} description={t("Ein Archiv dieses Arbeitsbereichs zurückholen. Die Sicherung der ganzen Instanz ist Sache der Administration.", "Bring back an archive of this workspace. Backing up the whole instance is up to the administration.")}>
        <SettingRow
          label={t("K-Note-Archiv wiederherstellen", "Restore a K-Note archive")}
          description={t(
            "ZIP-Archive (aus „Arbeitsbereich als ZIP“) werden als Kopien in neuen privaten Bereichen wiederhergestellt. Alte Freigaben und Anmeldedaten werden nicht aktiviert. Maximal 2 GB ZIP / 4 GB entpackt. JSON-Dateien bleiben als älteres Importformat verfügbar.",
            "ZIP archives (from “Workspace as ZIP”) are restored as copies in new private spaces. Old shares and sign-in data are not activated. At most 2 GB ZIP / 4 GB unpacked. JSON files remain available as an older import format.",
          )}
        >
          <Stack>
            <span className="ws-buttons flex flex-wrap gap-fixed-8">
              <FileButton
                label={t("ZIP-Archiv auswählen", "Choose ZIP archive")}
                busyLabel={t("Archiv wird verarbeitet …", "Processing archive …")}
                busy={restoreBusy}
                disabled={!canWrite}
                accept=".zip"
                onFiles={settingsHandler(async ([file], input) => {
                  setRestoreBusy(true);
                  report("restore", null);
                  try {
                    if (file.size > 2 * 1024 * 1024 * 1024) {
                      report("restore", { tone: "error", text: t("ZIP darf maximal 2 GB groß sein.", "The ZIP may be at most 2 GB.") });
                      return;
                    }
                    const r = await fetch(`/api/backup?workspace=${boot.workspace.id}`, { method: "POST", headers: { "Content-Type": "application/zip" }, body: file });
                    const result = await r.json();
                    if (!r.ok) throw new ApiError(serverMessage(result.error), r.status);
                    await onRefresh();
                    report("restore", {
                      tone: "ok",
                      text:
                        t(`Importiert – Seiten: ${result.pages}, Dateien: ${result.files}.`, `Imported – pages: ${result.pages}, files: ${result.files}.`) +
                        (result.omittedRelations
                          ? " " + t(`Verknüpfungen zu nicht enthaltenen Einträgen, die nicht übernommen werden konnten: ${result.omittedRelations}.`, `Links to records not included that could not be kept: ${result.omittedRelations}.`)
                          : "") +
                        omittedNote(result.omittedSettings),
                    });
                  } finally {
                    setRestoreBusy(false);
                    input.value = "";
                  }
                }, fail("restore"))}
              />
              <FileButton
                label={t("JSON-Backup auswählen", "Choose JSON backup")}
                disabled={!canWrite}
                accept=".json"
                onFiles={settingsHandler(async ([file], input) => {
                  input.value = "";
                  report("restore", null);
                  const imported = importReport.parse(await mutate({ action: "workspace.import", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, backup: JSON.parse(await file.text()) }));
                  report("restore", { tone: "ok", text: t("Backup importiert.", "Backup imported.") + omittedNote(imported?.omittedSettings ?? undefined) });
                }, fail("restore"))}
              />
            </span>
            <Outcome result={results.restore} />
          </Stack>
        </SettingRow>
        <SettingRow
          label={t("Sicherung der Instanz", "Backup of the instance")}
          description={
            boot.user.isAdmin
              ? t("Geplante Sicherungen, S3 und die Wiederherstellung der ganzen Instanz findest du unter Einstellungen → Instanz → Speicher & Sicherung.", "Scheduled backups, S3 and restoring the whole instance are under Settings → Instance → Storage & backup.")
              : t("Regelmäßige Sicherungen der ganzen Instanz richtet die Administration ein; dafür ist hier nichts zu tun.", "Regular backups of the whole instance are set up by the administration; nothing to do here.")
          }
        >
          {boot.user.isAdmin ? (
            <a className="button" href="#settings/instance/storage">
              {t("Speicher & Sicherung", "Storage & backup")}
              <ArrowRight aria-hidden />
            </a>
          ) : null}
        </SettingRow>
      </SettingGroup>

      <SettingGroup id="trash" title={t("Papierkorb & Aufbewahrung", "Trash & retention")}>
        <SettingRow
          label={t("Papierkorb", "Trash")}
          description={t(
            "Gelöschte Seiten und Bereiche bleiben im Papierkorb, bis jemand sie endgültig löscht. Gelöschte Einträge aus Datenbanken bleiben 30 Tage.",
            "Deleted pages and spaces stay in the trash until someone deletes them permanently. Deleted database records stay for 30 days.",
          )}
        >
          <a className="button" href="#trash">
            {t("Papierkorb öffnen", "Open trash")}
          </a>
        </SettingRow>
        <SettingRow label={t("Frühere Versionen", "Earlier versions")} description={t("Wie lange frühere Versionen von Seiten aufbewahrt werden, legt die Administration der Instanz fest.", "How long earlier versions of pages are kept is set by the instance's administration.")}>
          {boot.user.isAdmin ? (
            <a className="button" href="#settings/instance/general">
              {t("Instanz", "Instance")}
              <ArrowRight aria-hidden />
            </a>
          ) : null}
        </SettingRow>
      </SettingGroup>
    </>
  );
}
