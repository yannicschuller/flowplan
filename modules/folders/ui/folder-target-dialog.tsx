"use client";
// Moving and copying files into a folder (#1658, modules/folders/folders.ts): the dialog
// with the folders of the workspace and – before a move – what it changes
// (who may open the files from then on, which pages go on showing them), and
// the drop of dragged files, which asks only when there is something to say.
import { useCallback, useMemo, useRef, useState } from "react";
import { Info } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, Modal, reportError } from "@/modules/ui/ui/ui";
import { errorMessage } from "@/modules/platform/error-message";
import { showUndo } from "@/modules/ui/ui/toast";
import { Button } from "@/modules/ui/ui/ui-kit";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { MoveTargetPicker, searchHoldsEscape } from "@/modules/database-model/ui/move-target-picker";
import { moveTargets, parseTargetValue, rememberMoveTarget } from "@/modules/database-model/move-targets";
import { serverMessage } from "@/modules/i18n/server-message";
import { folderChanged, folderTargets, moveNeedsAsking, type DraggedFiles } from "@/modules/folders/folder-client";
import type { MoveCheck } from "@/modules/folders/folders";

type Spaces = Parameters<typeof moveTargets>[0]["spaces"];
type Pages = Parameters<typeof moveTargets>[0]["pages"];
type Named = { id: string; name: string };
type T = (de: string, en: string) => string;

const what = (files: readonly Named[], t: T) => (files.length === 1 ? files[0].name : t(`${files.length} Dateien`, `${files.length} files`));
const movedText = (files: readonly Named[], title: string, t: T) =>
  files.length === 1
    ? t(`„${files[0].name}“ nach „${title}“ verschoben.`, `“${files[0].name}” moved to “${title}”.`)
    : t(`${files.length} Dateien nach „${title}“ verschoben.`, `${files.length} files moved to “${title}”.`);

// Moves and offers to take it back (into the folder they came from).
async function moveNow(files: readonly Named[], fromId: string | null, targetId: string, title: string, t: T) {
  await api("/api/command", { action: "file.move", fileIds: files.map((f) => f.id), targetId });
  folderChanged(targetId, ...(fromId ? [fromId] : []));
  const text = movedText(files, title, t);
  if (fromId)
    showUndo(text, async () => {
      try {
        await api("/api/command", { action: "file.move", fileIds: files.map((f) => f.id), targetId: fromId });
        folderChanged(targetId, fromId);
      } catch (error) {
        reportError(error);
      }
    });
  return text;
}

// What the move changes, in plain sentences.
function MoveEffects({ check }: { check: MoveCheck }) {
  const t = useT();
  const untitled = t("Ohne Titel", "Untitled");
  const titles = (pages: { title: string }[], hidden: number) => {
    const named = pages.slice(0, 5).map((p) => t(`„${p.title || untitled}“`, `“${p.title || untitled}”`));
    const more = pages.length - named.length + hidden;
    return [...named, ...(more ? [more === 1 ? t("eine weitere Seite", "one more page") : t(`${more} weitere Seiten`, `${more} more pages`)] : [])].join(", ");
  };
  const lines: string[] = [];
  if (check.public) lines.push(t("Der Zielordner ist öffentlich geteilt: Wer den Link hat, kann die Dateien dann öffnen.", "The target folder is shared publicly: whoever has the link can open the files then."));
  if (check.gain === null) lines.push(t("Ab dann entscheidet der Zielordner, wer die Dateien öffnen darf.", "From then on the target folder decides who may open the files."));
  if (check.gain)
    lines.push(check.gain === 1 ? t("Eine Person mehr kann die Dateien dann öffnen.", "One more person can open the files then.") : t(`${check.gain} Personen mehr können die Dateien dann öffnen.`, `${check.gain} more people can open the files then.`));
  if (check.lose)
    lines.push(
      check.lose === 1
        ? t("Eine Person kann die Dateien dann nicht mehr öffnen, weil sie den Zielordner nicht lesen darf.", "One person can no longer open the files then, because they may not read the target folder.")
        : t(`${check.lose} Personen können die Dateien dann nicht mehr öffnen, weil sie den Zielordner nicht lesen dürfen.`, `${check.lose} people can no longer open the files then, because they may not read the target folder.`),
    );
  if (check.keeps.length + check.keepsHidden) lines.push(t(`Weiter sichtbar für alle, die dort lesen dürfen: ${titles(check.keeps, check.keepsHidden)}.`, `Still shown to everyone who may read there: ${titles(check.keeps, check.keepsHidden)}.`));
  if (check.loses.length + check.losesHidden)
    lines.push(t(`Fehlt danach für alle ohne Zugriff auf den Zielordner: ${titles(check.loses, check.losesHidden)}.`, `Missing afterwards for everyone without access to the target folder: ${titles(check.loses, check.losesHidden)}.`));
  if (check.renamed.length)
    lines.push(
      check.renamed.length === 1
        ? t(`„${check.renamed[0].from}“ gibt es dort schon und heißt dann „${check.renamed[0].to}“.`, `“${check.renamed[0].from}” already exists there and is then called “${check.renamed[0].to}”.`)
        : t(`${check.renamed.length} Dateien bekommen eine Nummer, weil es ihren Namen dort schon gibt.`, `${check.renamed.length} files get a number because their name already exists there.`),
    );
  lines.push(t("Links zu den Dateien bleiben gleich.", "Links to the files stay the same."));
  return (
    <ul className="folder-effects m-0 display-grid gap-1 p-0 list-none">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

export function FolderTargetDialog({
  mode,
  files,
  fromId,
  targetId: given,
  workspaceId,
  spaces,
  pages,
  onClose,
  onDone,
}: {
  mode: "move" | "copy";
  files: readonly Named[];
  // The folder the files are in (null: a file of another page).
  fromId: string | null;
  // Chosen already (dragged onto it): only what changes is shown.
  targetId?: string;
  workspaceId: string;
  spaces: Spaces;
  pages: Pages;
  onClose: () => void;
  onDone: (message: string, folderId: string) => void;
}) {
  const t = useT();
  const untitled = t("Ohne Titel", "Untitled");
  const [value, setValue] = useState(given ? `page:${given}` : "");
  const [check, setCheck] = useState<MoveCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const options = useMemo(() => folderTargets(moveTargets({ spaces, pages, untitled }), mode === "move" ? fromId : null), [spaces, pages, untitled, fromId, mode]);
  const target = parseTargetValue(value);
  const targetId = target?.kind === "page" ? target.id : "";
  const title = pages.find((p) => p.id === targetId)?.title || untitled;
  const ids = files.map((f) => f.id).join();
  const loadCheck = useCallback(
    async () => (mode === "move" && targetId ? await api<MoveCheck>("/api/command", { action: "file.moveCheck", fileIds: ids.split(","), targetId }) : null),
    [mode, targetId, ids],
  );
  useAbortableTask(loadCheck, {
    onStart: () => {
      setCheck(null);
      setError("");
    },
    onSuccess: setCheck,
    onError: (e) => setError(serverMessage(e.message)),
  });
  const ready = !!targetId && (mode === "copy" || !!check);
  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      rememberMoveTarget(workspaceId, value);
      if (mode === "move") return onDone(await moveNow(files, fromId, targetId, title, t), targetId);
      await api("/api/command", { action: "file.copy", fileIds: ids.split(","), targetId });
      folderChanged(targetId);
      onDone(
        files.length === 1
          ? t(`„${files[0].name}“ nach „${title}“ kopiert.`, `“${files[0].name}” copied to “${title}”.`)
          : t(`${files.length} Dateien nach „${title}“ kopiert.`, `${files.length} files copied to “${title}”.`),
        targetId,
      );
    } catch (e) {
      setError(serverMessage(errorMessage(e)) || t("Das hat nicht geklappt.", "That didn't work."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      sheet
      open
      onClose={() => !busy && onClose()}
      onEscapeKeyDown={searchHoldsEscape}
      title={given ? t(`Nach „${title}“ verschieben?`, `Move to “${title}”?`) : mode === "move" ? t("In einen Ordner verschieben", "Move to a folder") : t("In einen Ordner kopieren", "Copy to a folder")}
      subtitle={what(files, t)}
      actions={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </Button>
          <Button variant="primary" disabled={!ready || busy} onClick={() => { submit().catch(reportError); }}>
            {mode === "move" ? t("Verschieben", "Move") : t("Kopieren", "Copy")}
          </Button>
        </>
      }
    >
      <div className="display-grid grid-cols-[minmax(0,1fr)] gap-2.5 min-w-0">
        {mode === "copy" && <p className="m-0 text-md text-muted-foreground">{t("Die Kopie ist eine eigene Datei mit eigenem Link.", "The copy is a file of its own with its own link.")}</p>}
        {!given && (
          <MoveTargetPicker options={options} value={value} onChange={setValue} onConfirm={(chosen) => setValue(chosen)} workspaceId={workspaceId} label={t("Ordner suchen", "Search folder")} disabled={busy} />
        )}
        <div role="status" className={check ? "display-grid grid-cols-[auto_minmax(0,1fr)] gap-2 text-md text-secondary-text" : "hidden"}>
          {check && (
            <>
              <Info size={16} className="mt-0.5" aria-hidden="true" />
              <MoveEffects check={check} />
            </>
          )}
        </div>
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

// Files dropped onto a folder: moved at once (with "Rückgängig") unless the
// move changes who may open them or a page that shows them; then asked.
export function FolderDrop({ drop, targetId, onDone, ...rest }: { drop: DraggedFiles; targetId: string; workspaceId: string; spaces: Spaces; pages: Pages; onDone: () => void }) {
  const t = useT();
  const [ask, setAsk] = useState(false);
  const started = useRef(false);
  const done = useLiveRef(onDone);
  // One drop, one move, also under React's strict mode.
  const [move] = useState(() => async () => {
    if (started.current) return;
    started.current = true;
    try {
      const check = await api<MoveCheck>("/api/command", { action: "file.moveCheck", fileIds: drop.files.map((f) => f.id), targetId });
      if (moveNeedsAsking(check)) {
        setAsk(true);
        return;
      }
      await moveNow(drop.files, drop.fromId, targetId, rest.pages.find((p) => p.id === targetId)?.title || t("Ohne Titel", "Untitled"), t);
    } catch (error) {
      reportError(error);
    }
    done.current?.();
  });
  useAbortableTask(move, { onError: reportError });
  if (!ask) return null;
  return <FolderTargetDialog mode="move" files={drop.files} fromId={drop.fromId} targetId={targetId} {...rest} onClose={onDone} onDone={onDone} />;
}
