"use client";
// Taking the still pictures of Flowlets (#1318): the notice who will see
// them, the pictures as they would be stored, and only then "Standbild
// verwenden". Opened by a block's "Standbild aktualisieren" and after a page
// was published (modules/flowlets/ui/flowlet-snapshots.ts).
import { useCallback, useState } from "react";
import { errorText } from "@/modules/platform/error-message";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { createRoot } from "react-dom/client";
import type { FlowletSnapshot } from "@/modules/document-model/flowlet-snapshot";
import { PAGE_LOCALE } from "@/modules/i18n/locale-tag";
import { LocaleProvider, useT } from "@/modules/i18n/ui/i18n";
import { showToast } from "@/modules/ui/ui/toast";
import { api, Modal, reportError } from "@/modules/ui/ui/ui";
import { figureOf, forgetSnapshots, storedSnapshots, type SnapshotTaker, type StoredSnapshot } from "./flowlet-snapshots";

type Taken = { state: "asking" } | { state: "none" } | { state: "ready"; snapshot: FlowletSnapshot };

async function pictureOf(taker: SnapshotTaker): Promise<Taken> {
  try {
    const snapshot = await taker.take();
    return snapshot ? { state: "ready", snapshot } : { state: "none" };
  } catch {
    return { state: "none" };
  }
}

export function FlowletSnapshotDialog({ takers, published, onClose }: { takers: SnapshotTaker[]; published: boolean; onClose: () => void }) {
  const t = useT();
  const [taken, setTaken] = useState<Taken[]>(() => takers.map(() => ({ state: "asking" })));
  const [stored, setStored] = useState<StoredSnapshot[]>([]);
  const [busy, setBusy] = useState(false);
  const takeAll = useCallback(
    (signal: AbortSignal) =>
      Promise.all(
        takers.map(async (taker, i) => {
          const picture = await pictureOf(taker);
          if (!signal.aborted) setTaken((list) => list.map((x, at) => (at === i ? picture : x)));
        }),
      ),
    [takers],
  );
  useAbortableTask(takeAll, { onError: reportError });
  const loadStored = useCallback(async () => (takers.length === 1 ? await storedSnapshots(takers[0].pageId, takers[0].rowId) : []), [takers]);
  useAbortableTask(loadStored, { onSuccess: setStored, onError: reportError });
  const asking = taken.some((x) => x.state === "asking");
  const ready = taken.filter((x) => x.state === "ready").length;
  const existing = takers.length === 1 && stored.some((s) => s.blockId === takers[0].blockId() && s.pluginId === takers[0].pluginId);
  const save = async (remove: boolean) => {
    setBusy(true);
    try {
      for (const [i, taker] of takers.entries()) {
        const mine = taken[i];
        if (!remove && mine.state !== "ready") continue;
        await api("/api/flowlets/snapshot", {
          pluginId: taker.pluginId,
          ...(!!taker.version && { version: taker.version }),
          pageId: taker.pageId,
          ...(!!taker.rowId && { rowId: taker.rowId }),
          blockId: taker.blockId(),
          blockType: taker.blockType,
          snapshot: remove || mine.state !== "ready" ? null : mine.snapshot,
        });
        forgetSnapshots(taker.pageId, taker.rowId);
        taker.changed();
      }
      showToast({ text: remove ? t("Standbild entfernt.", "Still picture removed.") : t("Standbild gespeichert.", "Still picture saved."), tone: "info" });
      onClose();
    } catch (e) {
      showToast({ text: errorText(e), tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={takers.length === 1 ? t("Standbild aktualisieren", "Refresh still picture") : t("Standbilder der Flowlets", "Still pictures of the Flowlets")}>
      <div className="flowlet-snapshot-dialog">
        <p className="muted">
          {published && t("Flowlets laufen nicht auf veröffentlichten Seiten. ", "Flowlets do not run on published pages. ")}
          {t(
            "Das Standbild zeigt, was du gerade siehst – auch Datensätze, die andere nicht sehen dürfen. Es erscheint für alle, die diese Seite veröffentlicht oder über einen Link öffnen, und in jedem Export und Ausdruck.",
            "The still picture shows what you see right now – including records others may not see. Everyone who opens this page published or through a link sees it, and it is part of every export and printout.",
          )}
        </p>
        {takers.map((taker, i) => {
          const mine = taken[i];
          return (
            <div key={`${taker.pluginId}/${taker.blockId()}`} className="flowlet-snapshot-preview" aria-busy={mine.state === "asking"}>
              {mine.state === "asking" ? (
                <p className="muted">{t("Standbild wird erstellt …", "Taking the still picture …")}</p>
              ) : mine.state === "none" ? (
                <p className="muted">
                  {t(`${taker.name} liefert gerade kein Standbild. Besucher sehen nur den Namen.`, `${taker.name} does not provide a still picture right now. Visitors only see its name.`)}
                </p>
              ) : (
                // Built from the checked tree, every text escaped (modules/document-model/flowlet-snapshot.ts).
                <div dangerouslySetInnerHTML={{ __html: figureOf(taker.name, mine.snapshot) }} />
              )}
            </div>
          );
        })}
        <div className="modal-actions">
          {existing && (
            <button type="button" className="button danger" disabled={busy} onClick={() => { save(true).catch(reportError); }}>
              {t("Standbild entfernen", "Remove still picture")}
            </button>
          )}
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button primary" disabled={busy || asking || !ready} onClick={() => { save(false).catch(reportError); }}>
            {ready > 1 ? t("Standbilder verwenden", "Use still pictures") : t("Standbild verwenden", "Use still picture")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// Blocks live outside React: the dialog gets a root of its own.
export function showSnapshotDialog(takers: SnapshotTaker[], published: boolean) {
  const holder = document.createElement("div");
  document.body.append(holder);
  const root = createRoot(holder);
  const close = () => {
    root.render(null);
    setTimeout(() => {
      root.unmount();
      holder.remove();
    });
  };
  root.render(
    <LocaleProvider locale={PAGE_LOCALE}>
      <FlowletSnapshotDialog takers={takers} published={published} onClose={close} />
    </LocaleProvider>,
  );
}
