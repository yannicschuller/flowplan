"use client";
// The introduction's move from another tool (modules/onboarding/ui/onboarding.tsx):
// "Woher kommst du?" with where to find the export in that tool, a file
// picker and the import into the person's first space (the existing
// imports, modules/import-export/ui/import-client.ts), and "So heißt das hier" – the
// tool's terms and Flowplan's (modules/import-export/migration-glossary.ts).
import { useRef, useState } from "react";
import { ArrowRight, CheckCircle, Equals, Minus, Sparkle, UploadSimple, WarningCircle } from "@phosphor-icons/react";
import { MIGRATION_SOURCES, migrationSource, type MigrationSource } from "@/modules/import-export/migration-sources";
import { MIGRATION_GLOSSARY, SHARED_HABITS, type GlossaryEntry } from "@/modules/import-export/migration-glossary";
import type { OnboardingSource } from "@/modules/settings-kit/getting-started-items";
import { importErrorText, importSourceFile, importTooLargeText, importZipFile, waitForJob, type ImportLimit, type ImportOutcome, type ImportProgress } from "@/modules/import-export/ui/import-client";
import { ImportBookStack } from "@/modules/import-export/ui/import-bookstack";
import { useT } from "@/modules/i18n/ui/i18n";

export function SourcePicker({ value, disabled, onChange }: { value: OnboardingSource | null; disabled?: boolean; onChange: (source: OnboardingSource) => void }) {
  const t = useT();
  const options: { id: OnboardingSource; name: string }[] = [...MIGRATION_SOURCES.map((s) => ({ id: s.id, name: s.name })), { id: "fresh", name: t("Neu anfangen", "Start fresh") }];
  return (
    <div className="onboarding-sources display-grid gap-fixed-8 mt-fixed-14" role="radiogroup" aria-label={t("Woher kommst du?", "Where are you coming from?")}>
      {options.map((o) => (
        <label key={o.id} className="onboarding-source" data-active={value === o.id || undefined} data-fresh={o.id === "fresh" || undefined}>
          <input type="radio" name="onboarding-source" value={o.id} checked={value === o.id} disabled={disabled} onChange={() => onChange(o.id)} />
          {o.id === "fresh" && <Sparkle size={16} aria-hidden />}
          <span>{o.name}</span>
        </label>
      ))}
    </div>
  );
}

type Imported = ImportOutcome & { source: OnboardingSource };

// Where the export is, the file and the import with its progress.
export function ImportPanel({
  source,
  workspaceId,
  space,
  canWrite,
  imported,
  importLimit = null,
  onBusy,
  onImported,
}: {
  source: MigrationSource;
  workspaceId: string;
  space: { id: string; name: string } | undefined;
  canWrite: boolean;
  imported: Imported | null;
  // The largest file an import takes (modules/import-export/ui/import-client.ts).
  importLimit?: ImportLimit | null;
  onBusy: (busy: boolean) => void;
  onImported: (result: Imported) => Promise<void> | void;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [error, setError] = useState("");
  const run = async (file: File) => {
    if (!space) return;
    // Too large: said at once, not after uploading it all (#855).
    const tooLarge = importTooLargeText(t, file, importLimit);
    if (tooLarge) return setError(tooLarge);
    setError("");
    onBusy(true);
    try {
      let result: ImportOutcome;
      // One branch per kind of route (modules/import-export/migration-sources.ts). A source
      // without a file – the Notion API import with a token – adds its kind
      // there and renders its own panel instead of the file picker below.
      switch (source.route.kind) {
        case "zip":
          result = await importZipFile({ workspaceId, spaceId: space.id, file }, setProgress);
          break;
        case "source":
          result = await importSourceFile({ workspaceId, spaceId: space.id, source: source.route.source, file }, setProgress);
          break;
        // No file: its own panel below.
        case "bookstack":
          return;
      }
      await onImported({ ...result, source: source.id });
    } catch (e) {
      setError(importErrorText(t, e, importLimit));
    } finally {
      setProgress(null);
      onBusy(false);
    }
  };
  // BookStack (no file, modules/import-export/ui/import-bookstack.tsx): its preview and
  // import as jobs, with the progress here.
  const waitJob = async (job: string) => {
    setError("");
    onBusy(true);
    setProgress({ phase: "work", share: null });
    try {
      return await waitForJob(job, (share) => setProgress({ phase: "work", share }));
    } finally {
      setProgress(null);
      onBusy(false);
    }
  };
  const bookStackDone = async (result: Awaited<ReturnType<typeof waitJob>>) => {
    await onImported({ rootIds: result.rootIds || [], pages: (result.pages || 0) + (result.folders || 0), rows: result.rows || 0, files: result.files || 0, source: source.id });
  };
  const busy = !!progress;
  const done = imported?.source === source.id ? imported : null;
  return (
    <section className="onboarding-guide mt-fixed-16 p-[theme(--spacing-fixed-16)_theme(--spacing-fixed-18)] [background:var(--surface)]" aria-labelledby="onboarding-guide-title">
      <h3 id="onboarding-guide-title">
        {source.route.kind === "bookstack"
          ? t(`So holst du deine Inhalte aus ${source.name}`, `How to bring your content from ${source.name}`)
          : t(`So kommst du an deinen Export aus ${source.name}`, `How to get your export from ${source.name}`)}
      </h3>
      <ol className="onboarding-guide-steps display-grid gap-fixed-6 m-[0_0_theme(--spacing-fixed-10)] pl-fixed-22 [line-height:1.5]">
        {source.steps.map((step) => (
          <li key={step.en}>{t(step.de, step.en)}</li>
        ))}
      </ol>
      <p className="onboarding-guide-file flex gap-fixed-6 items-baseline m-[0_0_theme(--spacing-fixed-12)] text-secondary-text [font-size:var(--text-md)]">
        <ArrowRight size={15} aria-hidden /> <span>{t(source.file.de, source.file.en)}</span>
      </p>
      {canWrite && space && source.route.kind === "bookstack" ? (
        <ImportBookStack workspaceId={workspaceId} spaceId={space.id} canWrite={canWrite} busy={busy} wait={waitJob} onImported={bookStackDone} onError={setError} />
      ) : canWrite && space ? (
        <div className="onboarding-import-row flex flex-wrap items-center gap-[theme(--spacing-fixed-10)_theme(--spacing-fixed-14)]">
          <button type="button" className="button primary" disabled={busy} onClick={() => input.current?.click()}>
            <UploadSimple size={16} aria-hidden /> {done ? t("Weitere Datei importieren", "Import another file") : t("Datei auswählen und importieren", "Choose file and import")}
          </button>
          <span className="muted small">{t(`Ziel: Bereich „${space.name}“`, `Into the space “${space.name}”`)}</span>
          <input
            ref={input}
            type="file"
            hidden
            accept={source.accept}
            aria-label={t(`Export aus ${source.name} importieren`, `Import export from ${source.name}`)}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) return run(file);
            }}
          />
        </div>
      ) : (
        <p className="muted">{t("Importieren dürfen nur Mitglieder mit Bearbeitungsrechten. Du kannst diesen Schritt überspringen.", "Only members who may edit can import. You can skip this step.")}</p>
      )}
      {progress && (
        <div className="import-sources-progress flex items-center gap-fixed-10 text-muted-foreground" role="status">
          <progress max={1} value={progress.share ?? undefined} />
          <span>
            {progress.phase === "upload"
              ? t(`Hochladen … ${Math.round((progress.share || 0) * 100)} %`, `Uploading … ${Math.round((progress.share || 0) * 100)} %`)
              : progress.share
                ? t(`Wird verarbeitet … ${Math.round(progress.share * 100)} %`, `Processing … ${Math.round(progress.share * 100)} %`)
                : t("Wird verarbeitet …", "Processing …")}
          </span>
        </div>
      )}
      {done && !busy && (
        <p className="onboarding-import-done" role="status">
          <CheckCircle size={18} weight="fill" aria-hidden />
          <span>
            {t(
              `${done.pages} Seiten, ${done.rows} Datenbankeinträge und ${done.files} Dateien importiert.`,
              `${done.pages} pages, ${done.rows} database records and ${done.files} files imported.`,
            )}
          </span>
        </p>
      )}
      {error && (
        <p className="onboarding-import-error text-danger" role="alert">
          <WarningCircle size={18} aria-hidden /> <span>{error}</span>
        </p>
      )}
      <p className="muted small">
        {t("Du kannst auch später importieren: Einstellungen → Import & Export.", "You can also import later: Settings → Import & Export.")}
      </p>
    </section>
  );
}

const MARK = { same: Equals, similar: ArrowRight, none: Minus } as const;

export function TermsTable({ source }: { source: Exclude<OnboardingSource, "fresh"> }) {
  const t = useT();
  const tool = migrationSource(source)!;
  const entries: GlossaryEntry[] = MIGRATION_GLOSSARY[tool.glossary ?? tool.id];
  const label = { same: t("gleich", "the same"), similar: t("ähnlich", "similar"), none: t("keine Entsprechung", "no counterpart") };
  return (
    <>
      <div className="onboarding-terms-wrap max-h-[min(46vh,theme(--spacing-fixed-420))] overflow-auto mt-fixed-12">
        <table className="onboarding-terms">
          <caption className="sr-only">{t(`Begriffe aus ${tool.name} und in K-Note`, `Terms in ${tool.name} and in K-Note`)}</caption>
          <thead>
            <tr>
              <th scope="col">{tool.name}</th>
              <th scope="col">
                <span className="sr-only">{t("Entspricht", "Matches||verb")}</span>
              </th>
              <th scope="col">K-Note</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => {
              const Mark = MARK[entry.match];
              return (
                <tr key={entry.theirs} data-match={entry.match}>
                  <th scope="row">{entry.theirs}</th>
                  <td className="onboarding-terms-mark w-fixed-22">
                    <Mark size={14} aria-hidden />
                    <span className="sr-only">{label[entry.match]}</span>
                  </td>
                  <td>
                    <strong>{entry.ours ? t(entry.ours.de, entry.ours.en) : t("Gibt es nicht", "Not available")}</strong>
                    {entry.note && <small>{t(entry.note.de, entry.note.en)}</small>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <ul className="onboarding-habits display-grid gap-fixed-4 m-[theme(--spacing-fixed-12)_0_0] pl-fixed-20 text-secondary-text [font-size:var(--text-md)]">
        {SHARED_HABITS.map((habit) => (
          <li key={habit.en}>{t(habit.de, habit.en)}</li>
        ))}
      </ul>
    </>
  );
}
