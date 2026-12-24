"use client";
// "Duplikate" in the media library (#947, modules/whiteboards/file-duplicates.ts): exact
// duplicates (the same content) and files that may be the same (same name
// and size), shown apart. An exact group can be merged – one file stays
// (the oldest, or the one chosen), every place that showed another shows
// it, the others go to the trash (restorable) – by whoever may edit every
// page involved; otherwise the group says which pages keep it from them.
// Annotated PDFs: the annotated file is the one that stays (the others'
// "Behalten" is off); two or more annotated files are never merged, the
// group names the pages that show them.
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { displayDate } from "@/modules/shared/display-date";
import "@/modules/files/ui/media-reuse.css";
import { useCallback, useId, useState, type ReactNode } from "react";
import { ArrowsMerge, File as FileIcon, FilePdf, LockSimple, PencilSimple } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { EmptyState } from "@/modules/ui/ui/ui-kit";
import { serverMessage } from "@/modules/i18n/server-message";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import type { MediaItem, MediaKind } from "@/modules/files/media-library";
import type { DuplicateGroup, MergeBlocker } from "@/modules/files/duplicate-types";

type Result = { exact: DuplicateGroup[]; maybe: DuplicateGroup[]; duplicates: number; bytes: number; maybeCount: number };
export type MergeFiles = { action: "files.merge"; fileIds: string[]; keepId: string };
type Act = (b: MergeFiles) => Promise<{ merged?: number } | boolean | null>;

const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })} MB`;
const day = (value: string) => displayDate(new Date(value.replace(" ", "T") + "Z"));

export function MediaDuplicates({
  workspaceId,
  kind,
  query,
  act,
  onOpen,
  onMerged,
}: {
  workspaceId: string;
  kind: MediaKind;
  query: string;
  act: Act;
  onOpen: (pageId: string) => void;
  // Files moved to the trash by a merge.
  onMerged: (count: number) => void;
}) {
  const t = useT();
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [keep, setKeep] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState<DuplicateGroup | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (signal: AbortSignal): Promise<Result> => {
    const response = await fetch(`/api/media/duplicates?${new URLSearchParams({ workspace: workspaceId, kind, q: query })}`, {
      signal,
      cache: "no-store",
    });
    const data = await response.json();
    if (!response.ok) throw new Error(serverMessage(data.error));
    return data;
  }, [kind, query, workspaceId]);
  useAbortableTask(load, {
    delay: 200,
    reload,
    onSuccess(data) {
      setResult(data);
      setError("");
    },
    onError(error) {
      if (error.name !== "AbortError") setError(error.message);
    },
  });

  const kept = (group: DuplicateGroup) => keep[group.key] || group.keepId || group.files[0].id;
  async function merge(group: DuplicateGroup) {
    setBusy(true);
    const work = async () => {
      const done = await act({ action: "files.merge", fileIds: group.files.map((f) => f.id), keepId: kept(group) });
      if (done) {
        setConfirm(null);
        onMerged(done === true ? group.files.length - 1 : done.merged ?? group.files.length - 1);
        setReload((n) => n + 1);
      }
    };
    await work().finally(() => {
      setBusy(false);
    });
  }
  const blockerText = (blocker: MergeBlocker, unreadable: number) =>
    blocker.reason === "locked"
      ? t(`„${blocker.title || ""}“ ist gesperrt.`, `“${blocker.title || ""}” is locked.`)
      : blocker.reason === "read-only"
        ? t(`Du kannst „${blocker.title || ""}“ nur lesen.`, `You can only read “${blocker.title || ""}”.`)
        : blocker.reason === "workspace"
          ? t(
              "Die Startseite oder das Symbol des Arbeitsbereichs zeigt eine der Dateien – das kann nur die Eigentümerin oder der Eigentümer ändern.",
              "The workspace's start page or icon shows one of the files – only its owner can change that.",
            )
          : unreadable === 1
            ? t("Eine Seite, die du nicht lesen kannst, verwendet eine der Dateien.", "A page you can't read uses one of the files.")
            : t(`${unreadable} Seiten, die du nicht lesen kannst, verwenden die Dateien.`, `${unreadable} pages you can't read use the files.`);

  if (error)
    return (
      <p role="alert" className="field-error">
        {error}
      </p>
    );
  if (!result) return <p className="muted">{t("Duplikate werden gesucht …", "Looking for duplicates …")}</p>;
  if (!result.exact.length && !result.maybe.length)
    return (
      <EmptyState icon={<ArrowsMerge />} title={t("Keine Duplikate", "No duplicates")} text={t("Keine Datei ist doppelt da.", "No file is there twice.")} />
    );
  return (
    <div className="media-duplicates">
      {result.exact.length > 0 && (
        <section aria-labelledby="media-duplicates-exact">
          <h2 id="media-duplicates-exact">{t("Gleiche Dateien", "Identical files")}</h2>
          <p className="muted">
            {t(
              `Gleicher Inhalt, Byte für Byte – ${result.duplicates} überzählig (${size(result.bytes)}). Beim Zusammenführen bleibt eine Datei; alle Stellen, die eine der anderen zeigen, zeigen danach sie.`,
              `The same content, byte for byte – ${result.duplicates} extra (${size(result.bytes)}). Merging keeps one file; every place that shows one of the others shows it instead.`,
            )}
          </p>
          {result.exact.map((group) => (
            <Group key={group.key} group={group} keepId={kept(group)} onKeep={(id) => setKeep((k) => ({ ...k, [group.key]: id }))} onOpen={onOpen}>
              <div className="media-duplicate-actions flex flex-wrap items-center gap-fixed-8">
                {group.blocked === "annotations" ? (
                  <>
                    <span className="muted">
                      <LockSimple size={14} aria-hidden="true" />{" "}
                      {t("Unterschiedliche Anmerkungen, nicht zusammenführbar:", "Different annotations, can't be merged:")}
                    </span>
                    <ul className="media-duplicate-blockers m-0 pl-fixed-18 text-sm text-secondary-text">
                      {(group.annotationPages || []).map((p) => (
                        <li key={p.pageId}>
                          <button type="button" className="text-button" onClick={() => onOpen(p.pageId)}>
                            {p.title || t("Ohne Titel", "Untitled")}
                          </button>
                        </li>
                      ))}
                      {(group.annotationPagesHidden || 0) > 0 && (
                        <li>
                          {group.annotationPagesHidden === 1
                            ? t("Eine Seite, die du nicht lesen kannst", "A page you can't read")
                            : t(`${group.annotationPagesHidden} Seiten, die du nicht lesen kannst`, `${group.annotationPagesHidden} pages you can't read`)}
                        </li>
                      )}
                    </ul>
                  </>
                ) : group.blocked === "folders" ? (
                  <span className="muted">
                    <LockSimple size={14} aria-hidden="true" />{" "}
                    {t("Diese Dateien liegen in Ordnern und bleiben dort.", "These files are in folders and stay there.")}
                  </span>
                ) : group.canMerge ? (
                  <button type="button" className="button compact" disabled={busy} onClick={() => setConfirm(group)}>
                    <ArrowsMerge size={15} aria-hidden="true" />
                    {t("Zusammenführen", "Merge")}
                  </button>
                ) : (
                  <>
                    <span className="muted">
                      <LockSimple size={14} aria-hidden="true" /> {t("Zusammenführen geht nicht:", "Can't merge:")}
                    </span>
                    <ul className="media-duplicate-blockers m-0 pl-fixed-18 text-sm text-secondary-text">
                      {(group.blockers || [])
                        .filter((b, i, all) => b.reason !== "unreadable" || all.findIndex((x) => x.reason === "unreadable") === i)
                        .map((b, i) => (
                          <li key={`${b.reason}-${b.pageId || i}`}>
                            {b.pageId ? (
                              <button type="button" className="text-button" onClick={() => onOpen(b.pageId!)}>
                                {blockerText(b, 0)}
                              </button>
                            ) : (
                              blockerText(b, (group.blockers || []).filter((x) => x.reason === "unreadable").length)
                            )}
                          </li>
                        ))}
                    </ul>
                  </>
                )}
              </div>
            </Group>
          ))}
        </section>
      )}
      {result.maybe.length > 0 && (
        <section aria-labelledby="media-duplicates-maybe">
          <h2 id="media-duplicates-maybe">{t("Vielleicht gleich", "Maybe the same")}</h2>
          <p className="muted">
            {t(
              "Gleicher Name und gleiche Größe, aber ein anderer oder noch nicht geprüfter Inhalt. Sieh sie dir an, bevor du eine löschst.",
              "Same name and size, but different or not yet checked content. Have a look before you delete one.",
            )}
          </p>
          {result.maybe.map((group) => (
            <Group key={group.key} group={group} onOpen={onOpen} />
          ))}
        </section>
      )}
      {confirm && (
        <Modal sheet open onClose={() => !busy && setConfirm(null)} title={t("Dateien zusammenführen", "Merge files")}>
          {(() => {
            const keeper = confirm.files.find((f) => f.id === kept(confirm))!;
            const others = confirm.files.length - 1;
            return (
              <p>
                {others === 1
                  ? t(
                      `„${keeper.name}“ (aus „${keeper.pageTitle}“) bleibt. Alle Seiten, Einträge, Whiteboards und Kommentare, die die andere Datei zeigen, zeigen danach diese. Die andere kommt in den Papierkorb – von dort kannst du sie wiederherstellen.`,
                      `“${keeper.name}” (from “${keeper.pageTitle}”) stays. Every page, record, whiteboard and comment that shows the other file shows this one instead. The other file goes to the trash – you can restore it from there.`,
                    )
                  : t(
                      `„${keeper.name}“ (aus „${keeper.pageTitle}“) bleibt. Alle Seiten, Einträge, Whiteboards und Kommentare, die eine der ${others} anderen Dateien zeigen, zeigen danach diese. Die anderen kommen in den Papierkorb – von dort kannst du sie wiederherstellen.`,
                      `“${keeper.name}” (from “${keeper.pageTitle}”) stays. Every page, record, whiteboard and comment that shows one of the ${others} other files shows this one instead. The others go to the trash – you can restore them from there.`,
                    )}
              </p>
            );
          })()}
          <div className="modal-actions">
            <button type="button" className="button" disabled={busy} onClick={() => setConfirm(null)}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button type="button" className="button primary" disabled={busy} onClick={() => merge(confirm).catch(console.error)}>
              {t("Zusammenführen", "Merge")}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Group({
  group,
  keepId,
  onKeep,
  onOpen,
  children,
}: {
  group: DuplicateGroup;
  keepId?: string;
  onKeep?: (id: string) => void;
  onOpen: (pageId: string) => void;
  children?: ReactNode;
}) {
  const t = useT();
  const name = useId();
  const annotated = new Set(group.annotated || []);
  // One annotated file, or one in a folder (#1658): it stays, no other may
  // be chosen.
  const stays = new Set([...annotated, ...group.files.filter((f) => f.folder).map((f) => f.id)]);
  const fixed = group.canMerge && stays.size === 1;
  return (
    <div className="media-duplicate-group p-fixed-10 display-grid gap-fixed-8 min-w-0" role="group" aria-label={group.files[0].name}>
      <ul className="media-duplicate-files list-none m-0 p-0 display-grid grid-cols-duplicates gap-fixed-10">
        {group.files.map((file: MediaItem) => (
          <li key={file.id} className="media-duplicate-file display-grid gap-fixed-3 min-w-0">
            <a className="media-thumb" href={file.url} target="_blank" rel="noopener noreferrer" aria-label={t(`${file.name} öffnen`, `Open ${file.name}`)}>
              {file.kind === "image" ? (
                <img src={file.url} alt="" loading="lazy" />
              ) : file.kind === "pdf" ? (
                <FilePdf size={32} />
              ) : (
                <FileIcon size={32} />
              )}
            </a>
            <span className="media-name" title={file.name}>
              {file.name}
            </span>
            <small className="muted">
              {size(file.size)} · {day(file.created_at)}
            </small>
            <button type="button" className="text-button media-page" onClick={() => onOpen(file.pageId)}>
              {file.pageTitle || t("Ohne Titel", "Untitled")}
            </button>
            {annotated.has(file.id) && (
              <small className="media-duplicate-annotated inline-flex items-center gap-fixed-4 text-secondary-text">
                <PencilSimple size={13} aria-hidden="true" /> {t("Mit Anmerkungen", "Annotated")}
              </small>
            )}
            {onKeep && group.canMerge && (
              <label>
                <input
                  type="radio"
                  name={name}
                  checked={keepId === file.id}
                  disabled={fixed && !stays.has(file.id)}
                  onChange={() => onKeep(file.id)}
                />
                {t("Behalten", "Keep")}
              </label>
            )}
          </li>
        ))}
      </ul>
      {onKeep && fixed && (
        <p className="muted media-duplicate-note">
          {annotated.size
            ? t(
                "Die Datei mit Anmerkungen bleibt – sonst gingen ihre Anmerkungen mit den anderen in den Papierkorb.",
                "The annotated file stays – otherwise its annotations would go to the trash with the others.",
              )
            : t("Die Datei im Ordner bleibt.", "The file in the folder stays.")}
        </p>
      )}
      {children}
    </div>
  );
}
