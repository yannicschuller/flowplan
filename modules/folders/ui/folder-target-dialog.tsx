"use client";
// Moving and copying files into a folder (#1658, modules/folders/folders.ts): the dialog
// with the folders of the workspace and – before a move – what it changes
// (who may open the files from then on, which pages go on showing them), and
// the drop of dragged files, which asks only when there is something to say.
import { useCallback, useMemo, useRef, useState } from "react";
import { Info, LockKey, LockKeyOpen } from "@phosphor-icons/react";
import { E2eeSetupDialog, E2eeUnlockDialog } from "@/modules/auth/ui/e2ee";
import { useE2ee } from "@/modules/auth/ui/e2ee-store";
import { slot } from "@/modules/ui/host-slots";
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
import { folderChanged, folderTargets, moveNeedsAsking, type DraggedFiles, type Place } from "@/modules/folders/folder-client";
import type { MoveCheck } from "@/modules/folders/folders";
import type { Space } from "@/modules/shared/types";

type Spaces = readonly (Parameters<typeof moveTargets>[0]["spaces"][number] & Pick<Space, "encrypted">)[];
type Pages = Parameters<typeof moveTargets>[0]["pages"];
type Named = { id: string; name: string };
type T = (de: string, en: string) => string;

// What a move or copy changes, below the folders to choose from.
const EFFECTS_BOX = "display-grid grid-cols-[auto_minmax(0,1fr)] gap-2 text-md text-secondary-text";
const EFFECTS = "folder-effects m-0 display-grid gap-1 p-0 list-none";
// A row, not the global column of a form's label.
const PURGE = "m-0 mt-2 flex min-h-7 flex-row items-center gap-2 text-md text-foreground pointer-coarse:min-h-11";

const what = (files: readonly Named[], t: T) => (files.length === 1 ? files[0].name : t(`${files.length} Dateien`, `${files.length} files`));
const movedText = (files: readonly Named[], title: string, t: T) =>
  files.length === 1
    ? t(`„${files[0].name}“ nach „${title}“ verschoben.`, `“${files[0].name}” moved to “${title}”.`)
    : t(`${files.length} Dateien nach „${title}“ verschoben.`, `${files.length} files moved to “${title}”.`);

// Where files of the folder `fromId` go: with an encrypted space (#1662) on
// either side only this device can carry them, and a copy within one as well.
function routeOf({ spaces, pages }: { spaces: Spaces; pages: Pages }, mode: "move" | "copy", fromId: string | null, targetId: string) {
  const place = (id: string | null): Place => {
    const spaceId = pages.find((p) => p.id === id)?.space_id ?? "";
    return { folderId: id, spaceId, encrypted: !!spaces.find((s) => s.id === spaceId)?.encrypted };
  };
  const from = place(fromId),
    to = { ...place(targetId), folderId: targetId };
  const within = from.encrypted && to.encrypted && from.spaceId === to.spaceId;
  return { from, to, within: within && mode === "move", device: (from.encrypted || to.encrypted) && !(within && mode === "move") };
}

// Moves and offers to take it back (into the folder they came from).
// `within`: inside one encrypted space, where nothing is encrypted anew.
async function moveNow(files: readonly Named[], fromId: string | null, targetId: string, title: string, t: T, within = false) {
  const move = (to: string) => api("/api/command", within ? { action: "e2ee.file.move", fileIds: files.map((f) => f.id), pageId: to } : { action: "file.move", fileIds: files.map((f) => f.id), targetId: to });
  await move(targetId);
  folderChanged(targetId, ...(fromId ? [fromId] : []));
  const text = movedText(files, title, t);
  if (fromId)
    showUndo(text, async () => {
      try {
        await move(fromId);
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
    <ul className={EFFECTS}>
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

// Before files change between readable and encrypted: what that means.
function DeviceEffects({ mode, from, to, purge, onPurge }: { mode: "move" | "copy"; from: Place; to: Place; purge: boolean; onPurge: (purge: boolean) => void }) {
  const t = useT();
  const lines: string[] = [];
  if (from.encrypted && !to.encrypted)
    lines.push(
      t("Die Dateien werden auf diesem Gerät entschlüsselt und danach lesbar gespeichert.", "The files are decrypted on this device and then stored readable."),
      t("Der Server und alle mit Zugriff auf den Zielordner können sie dann lesen.", "The server and everyone with access to the target folder can read them then."),
    );
  else if (to.encrypted) lines.push(from.spaceId === to.spaceId ? t("Die Kopien werden auf diesem Gerät neu verschlüsselt.", "The copies are encrypted anew on this device.") : t("Die Dateien werden auf diesem Gerät für den Zielbereich verschlüsselt. Nur seine Mitglieder können sie öffnen.", "The files are encrypted for the target space on this device. Only its members can open them."));
  if (from.spaceId !== to.spaceId) lines.push(t("Nur die aktuelle Version kommt mit. Links zu den bisherigen Dateien führen nicht zu den neuen.", "Only the current version comes along. Links to the files so far do not lead to the new ones."));
  if (mode === "move" && !from.encrypted) lines.push(t("Das lesbare Original liegt danach im Papierkorb, bis es dort endgültig gelöscht wird. In Sicherungen des Servers kann es länger bleiben.", "The readable original is in the trash afterwards until it is deleted there for good. In backups of the server it can stay longer."));
  lines.push(t("Höchstens 50 MB pro Datei.", "At most 50 MB per file."));
  return (
    <>
      <ul className={EFFECTS}>
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {mode === "move" && !from.encrypted && (
        <label className={PURGE}>
          <input type="checkbox" className="m-0 size-4" checked={purge} onChange={(e) => onPurge(e.target.checked)} />
          {t("Original sofort endgültig löschen", "Delete the original for good right away")}
        </label>
      )}
    </>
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
  const route = targetId ? routeOf({ spaces, pages }, mode, fromId, targetId) : null;
  const byServer = !!route && !route.device && !route.within;
  const e2ee = useE2ee();
  const [purge, setPurge] = useState(false);
  const [keys, setKeys] = useState<"setup" | "unlock" | null>(null);
  const loadCheck = useCallback(
    async () => (mode === "move" && targetId && byServer ? await api<MoveCheck>("/api/command", { action: "file.moveCheck", fileIds: ids.split(","), targetId }) : null),
    [mode, targetId, ids, byServer],
  );
  useAbortableTask(loadCheck, {
    onStart: () => {
      setCheck(null);
      setError("");
    },
    onSuccess: setCheck,
    onError: (e) => setError(serverMessage(e.message)),
  });
  const ready = !!targetId && (mode === "copy" || !byServer || !!check);
  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      if (route?.device && !e2ee.unlocked) return setKeys(e2ee.identity === null ? "setup" : "unlock");
      rememberMoveTarget(workspaceId, value);
      if (route?.device) {
        // Goes on in the panel at the bottom, also with this dialog closed.
        await slot("transferFiles")({ mode, files, from: route.from, to: route.to, title, purge });
        return onClose();
      }
      if (mode === "move") return onDone(await moveNow(files, fromId, targetId, title, t, route?.within), targetId);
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
        {route?.device && (
          <div role="status" className={EFFECTS_BOX}>
            {route.to.encrypted ? <LockKey size={16} className="mt-0.5" aria-hidden="true" /> : <LockKeyOpen size={16} className="mt-0.5" aria-hidden="true" />}
            <div>
              <DeviceEffects mode={mode} from={route.from} to={route.to} purge={purge} onPurge={setPurge} />
            </div>
          </div>
        )}
        <div role="status" className={check ? EFFECTS_BOX : "hidden"}>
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
      <E2eeSetupDialog open={keys === "setup"} onClose={() => setKeys(null)} />
      <E2eeUnlockDialog open={keys === "unlock"} onClose={() => setKeys(null)} />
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
      const route = routeOf(rest, "move", drop.fromId, targetId);
      if (route.device) {
        setAsk(true);
        return;
      }
      const title = rest.pages.find((p) => p.id === targetId)?.title || t("Ohne Titel", "Untitled");
      if (route.within) {
        await moveNow(drop.files, drop.fromId, targetId, title, t, true);
        done.current?.();
        return;
      }
      const check = await api<MoveCheck>("/api/command", { action: "file.moveCheck", fileIds: drop.files.map((f) => f.id), targetId });
      if (moveNeedsAsking(check)) {
        setAsk(true);
        return;
      }
      await moveNow(drop.files, drop.fromId, targetId, title, t);
    } catch (error) {
      reportError(error);
    }
    done.current?.();
  });
  useAbortableTask(move, { onError: reportError });
  if (!ask) return null;
  return <FolderTargetDialog mode="move" files={drop.files} fromId={drop.fromId} targetId={targetId} {...rest} onClose={onDone} onDone={onDone} />;
}
