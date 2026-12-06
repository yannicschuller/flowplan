"use client";
// "Duplikate" in the media library (#947, lib/file-duplicates.ts): exact
// duplicates (the same content) and files that may be the same (same name
// and size), shown apart. An exact group can be merged – one file stays
// (the oldest, or the one chosen), every place that showed another shows
// it, the others go to the trash (restorable) – by whoever may edit every
// page involved; otherwise the group says which pages keep it from them.
import "@/app/media-reuse.css";
import { useEffect, useId, useState, type ReactNode } from "react";
import { ArrowsMerge, File as FileIcon, FilePdf, LockSimple } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { Modal } from "./ui";
import { serverMessage } from "@/lib/server-message";
import { LOCALE_TAG } from "@/lib/locale-tag";
import type { MediaItem, MediaKind } from "@/lib/media-library";
import type { DuplicateGroup, MergeBlocker } from "@/lib/file-duplicates";

type Result = { exact: DuplicateGroup[]; maybe: DuplicateGroup[]; duplicates: number; bytes: number; maybeCount: number };
type Act = (b: Record<string, unknown>) => Promise<unknown>;

const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })} MB`;
const day = (value: string) => new Date(value.replace(" ", "T") + "Z").toLocaleDateString(LOCALE_TAG);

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
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const response = await fetch(`/api/media/duplicates?${new URLSearchParams({ workspace: workspaceId, kind, q: query })}`, {
            signal: controller.signal,
            cache: "no-store",
          });
          const data = await response.json();
          if (!response.ok) throw new Error(serverMessage(data.error));
          setResult(data);
          setError("");
        } catch (e) {
          if ((e as Error).name !== "AbortError") setError((e as Error).message);
        }
      })();
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [workspaceId, kind, query, reload]);

  const kept = (group: DuplicateGroup) => keep[group.key] || group.files[0].id;
  async function merge(group: DuplicateGroup) {
    setBusy(true);
    try {
      const done = (await act({ action: "files.merge", fileIds: group.files.map((f) => f.id), keepId: kept(group) })) as { merged?: number } | null;
      if (done) {
        setConfirm(null);
        onMerged(done.merged ?? group.files.length - 1);
        setReload((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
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
      <div className="empty-state">
        <ArrowsMerge size={38} />
        <h3>{t("Keine Duplikate", "No duplicates")}</h3>
        <p>{t("Keine Datei ist doppelt da.", "No file is there twice.")}</p>
      </div>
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
              <div className="media-duplicate-actions">
                {group.canMerge ? (
                  <button type="button" className="button compact" disabled={busy} onClick={() => setConfirm(group)}>
                    <ArrowsMerge size={15} aria-hidden="true" />
                    {t("Zusammenführen", "Merge")}
                  </button>
                ) : (
                  <>
                    <span className="muted">
                      <LockSimple size={14} aria-hidden="true" /> {t("Zusammenführen geht nicht:", "Can't merge:")}
                    </span>
                    <ul className="media-duplicate-blockers">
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
        <Modal open onClose={() => !busy && setConfirm(null)} title={t("Dateien zusammenführen", "Merge files")}>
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
            <button type="button" className="button primary" disabled={busy} onClick={() => void merge(confirm)}>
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
  return (
    <div className="media-duplicate-group" role="group" aria-label={group.files[0].name}>
      <ul className="media-duplicate-files">
        {group.files.map((file: MediaItem) => (
          <li key={file.id} className="media-duplicate-file">
            <a className="media-thumb" href={file.url} target="_blank" rel="noopener noreferrer" aria-label={t(`${file.name} öffnen`, `Open ${file.name}`)}>
              {file.kind === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element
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
            {onKeep && group.canMerge && (
              <label>
                <input type="radio" name={name} checked={keepId === file.id} onChange={() => onKeep(file.id)} />
                {t("Behalten", "Keep")}
              </label>
            )}
          </li>
        ))}
      </ul>
      {children}
    </div>
  );
}
