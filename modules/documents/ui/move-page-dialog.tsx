"use client";
import { useSubscription } from "@/modules/ui/ui/effects";
import { documentFailed, useDocumentScope } from "./document-action";
import { useT } from "@/modules/i18n/ui/i18n";
import { useCallback, useMemo, useRef, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { Modal, api } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { MetaResolution, moveIntro } from "./meta-scope";
import { planFrom, type ForeignMeta, type MetaChoice, type MetaPlan } from "@/modules/document-model/meta-scope";
import type { Field, Page, Space } from "@/modules/shared/types";
import { cellText } from "@/modules/shared/cell-text";
import { moveTargets, parseTargetValue, rememberMoveTarget, withDescendants } from "@/modules/database-model/move-targets";
import { MoveTargetPicker, searchHoldsEscape, touchInput } from "./move-target-picker";
import type { JsonValue } from "@/modules/shared/json-value";

type Workspace = { id: string; name: string; role: string; guest?: number };
type Place = { spaces: Space[]; pages: Page[] };

// "Seite verschieben": into another page, another space or another workspace
// the person may write in. When the page (or what is below it) uses tags or
// properties of its space the destination lacks, a second step lists them
// with a choice each – map, copy (the default) or remove (#136). A database
// as the parent offers its records (#231): the page then sits below one.
// The destination comes from one searchable list (#929,
// modules/documents/ui/move-target-picker.tsx): Enter on a found page moves at once,
// a database first asks for the record.
export function MovePageDialog({
  open,
  onClose,
  page,
  workspaces,
  currentWorkspace,
  current,
  onMove,
}: {
  open: boolean;
  onClose: () => void;
  page: Page | undefined;
  workspaces: Workspace[];
  currentWorkspace: string;
  current: Place;
  onMove: (move: { spaceId: string; parentId: string | null; parentRowId?: string | null; workspaceId: string; meta?: MetaPlan }) => Promise<boolean>;
}) {
  const t = useT();
  const writable = workspaces.filter((w) => !w.guest && ["owner", "editor"].includes(w.role));
  const search = useRef<HTMLInputElement>(null),
    recordSelect = useRef<HTMLSelectElement>(null);
  const [workspaceId, setWorkspaceId] = useState(currentWorkspace),
    [spaceId, setSpaceId] = useState(page?.space_id || ""),
    [parentId, setParentId] = useState(""),
    // A record of the parent database, and the records to choose from.
    [rowId, setRowId] = useState(""),
    [records, setRecords] = useState<{ id: string; title: string }[] | null>(null),
    [other, setOther] = useState<Place | null>(null),
    [busy, setBusy] = useState(false),
    // The second step: what the destination lacks, and the choices.
    [resolve, setResolve] = useState<ForeignMeta[] | null>(null),
    [choices, setChoices] = useState<Record<string, MetaChoice>>({});
  // The destination starts at the page's place when the dialog opens, or
  // once the page is known: opened right after it was made elsewhere, the
  // workspace's page list may not have it yet (the destinations wait for
  // it, below). After that the page's data coming in again leaves the
  // chosen destination alone – putting the old place back made
  // "Verschieben" move the page where it already was.
  const known = !!page;
  const active = useDocumentScope(open && page ? JSON.stringify([currentWorkspace, page.id, workspaceId]) : "");
  // Each opening gets its own id: it changes when the dialog opens or
  // closes, not when the moved page leaves the workspace. A move closes
  // only the opening it started in, never one opened after it.
  const [opening, setOpening] = useState({ open, id: 0 });
  if (opening.open !== open) setOpening({ open, id: opening.id + 1 });
  const sameOpening = useDocumentScope(`opening:${opening.id}`);
  // Only on opening, a workspace switch or the page becoming known (also on
  // the first render, as an effect would). Adjusted while rendering, before
  // the dialog paints with the old choice.
  const choiceKey = JSON.stringify([open, currentWorkspace, known, page?.id]);
  const [choiceSeen, setChoiceSeen] = useState<string | null>(null);
  if (choiceSeen !== choiceKey) {
    setChoiceSeen(choiceKey);
    if (open) {
      setBusy(false);
      setResolve(null);
      setChoices({});
      setWorkspaceId(currentWorkspace);
      if (page) {
        setSpaceId(page.space_id);
        setParentId(page.parent_id || "");
        setRowId(page.parent_row_id || "");
      }
    }
  }
  // Opened before the page was known: the search gets the focus it could
  // not take while it waited (desktops, as on opening).
  const waited = useRef(false);
  useSubscription(() => {
    if (!open || !known) {
      waited.current = open;
      return () => {};
    }
    const frame = waited.current && !touchInput() ? requestAnimationFrame(() => search.current?.focus()) : undefined;
    waited.current = false;
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [open, known]);
  const foreign = workspaceId !== currentWorkspace;
  const otherKey = JSON.stringify([open, foreign, workspaceId]);
  const [otherSeen, setOtherSeen] = useState(otherKey);
  if (otherSeen !== otherKey) {
    setOtherSeen(otherKey);
    if (open && foreign) setOther(null);
  }
  const loadOther = useCallback(async () => (open && foreign ? api<Place>(`/api/bootstrap?workspace=${workspaceId}`) : null), [open, foreign, workspaceId]);
  useAbortableTask(loadOther, {
    onSuccess: (b) => {
      if (!b) return;
      setOther({ spaces: b.spaces, pages: b.pages });
      setSpaceId(b.spaces.find((s) => !s.deleted_at)?.id || "");
      setParentId("");
    },
    onError: (error) => {
      setOther({ spaces: [], pages: [] });
      documentFailed(error);
    },
  });
  const place = foreign ? other : current;
  // The page cannot go below itself or one of its own sub pages.
  // Closed (it is always mounted, on the server too): no destinations to work out.
  const excluded = useMemo(() => (open && page ? withDescendants(current.pages, [page.id]) : new Set<string>()), [open, page, current.pages]);
  // Every destination: spaces (their top level), pages and databases –
  // without journal days and the page's own branch.
  const untitled = t("Ohne Titel", "Untitled");
  const targets = useMemo(
    () => (open && place ? moveTargets({ spaces: place.spaces, pages: place.pages, exclude: excluded, untitled }) : []),
    [open, place, excluded, untitled],
  );
  const target = parentId ? `page:${parentId}` : spaceId ? `space:${spaceId}` : "";
  // A chosen value as space and parent (null: not a destination here).
  const placeOf = (value: string) => {
    const parsed = parseTargetValue(value);
    if (!parsed || !targets.some((o) => o.value === value && !o.disabled)) return null;
    if (parsed.kind === "space") return { spaceId: parsed.id, parentId: "", database: false };
    const parent = place?.pages.find((p) => p.id === parsed.id);
    return parent ? { spaceId: parent.space_id, parentId: parent.id, database: parent.kind === "database" } : null;
  };
  const choose = (value: string) => {
    const next = placeOf(value);
    if (!next) return;
    if (next.parentId !== parentId) setRowId("");
    setSpaceId(next.spaceId);
    setParentId(next.parentId);
  };
  const parents = (place?.pages || []).filter(
    (p) => p.space_id === spaceId && !p.deleted_at && !excluded.has(p.id) && !p.journal_date,
  );
  const targetName = place?.spaces.find((s) => s.id === spaceId)?.name ?? "";
  // A space of the chosen workspace (its spaces may still be loading).
  const spaceReady = !!place?.spaces.some((s) => s.id === spaceId && !s.deleted_at);
  const parentDatabase = parents.find((p) => p.id === parentId && p.kind === "database");
  const [recordsFor, setRecordsFor] = useState({ open, parentDatabase });
  if (recordsFor.open !== open || recordsFor.parentDatabase !== parentDatabase) {
    setRecordsFor({ open, parentDatabase });
    setRecords(null);
  }
  const loadRecords = useCallback(async () => {
    if (!open || !parentDatabase) return null;
    // The records the person may edit (only those take sub-pages).
    const d = await api<{ rows: { id: string; cells: Record<string, JsonValue | undefined>; role?: string }[]; database: { fields: Field[] } }>(`/api/pages/${parentDatabase.id}`);
    const title = d.database.fields[0]?.id || "title";
    return d.rows
      .filter((r) => r.role !== "viewer")
      .map((r) => ({ id: r.id, title: cellText(r.cells[title]) }))
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [open, parentDatabase]);
  useAbortableTask(loadRecords, {
    onSuccess: (rows) => {
      if (rows) setRecords(rows);
    },
    onError: () => setRecords([]),
  });
  type Destination = { spaceId: string; parentId: string; rowId: string };
  const chosen: Destination = { spaceId, parentId, rowId: parentDatabase ? rowId : "" };
  const move = async (meta?: MetaPlan, to: Destination = chosen) => {
    setBusy(true);
    const work = async () => {
      try {
        const ok = await onMove({ spaceId: to.spaceId, parentId: to.parentId || null, parentRowId: to.parentId && to.rowId ? to.rowId : null, workspaceId, ...(!!meta && { meta }) });
        // The move is done: the dialog closes even when its scope changed
        // meanwhile – the moved page leaves this workspace's list, and the
        // app follows it into another workspace – but only the opening the
        // move started in.
        if (!ok) return;
        // "Zuletzt benutzt" of the picker, in this browser only.
        rememberMoveTarget(workspaceId, to.parentId ? `page:${to.parentId}` : `space:${to.spaceId}`);
        if (sameOpening()) onClose();
      } catch (error) {
        if (active()) documentFailed(error);
      }
    };
    await work().finally(() => {
      if (active()) setBusy(false);
    });
  };
  const submit = async (to: Destination = chosen) => {
    if (!page) return;
    // Into another space: first what the destination lacks (#136).
    if (to.spaceId !== page.space_id) {
      setBusy(true);
      const check = await api<{ foreign: ForeignMeta[] }>("/api/command", {
        action: "page.moveCheck",
        workspaceId: currentWorkspace,
        pageId: page.id,
        spaceId: to.spaceId,
        ...(!!to.parentId && { parentId: to.parentId }),
      }).catch((error) => {
        if (active()) documentFailed(error);
        return null;
      });
      if (!active()) return;
      setBusy(false);
      if (!check) return;
      if (check.foreign.length) {
        setChoices({});
        setResolve(check.foreign);
        return;
      }
    }
    await move(undefined, to);
  };
  if (resolve)
    return (
      <Modal open={open} sheet onClose={onClose} title={t("Tags und Eigenschaften mitnehmen", "Bring tags and properties along")}>
        <div className="move-page-dialog">
          <p className="muted">{moveIntro(t, targetName)}</p>
          <MetaResolution items={resolve} target={targetName} choices={choices} onChoose={(key, choice) => setChoices((all) => ({ ...all, [key]: choice }))} />
          <div className="modal-actions">
            <button type="button" className="button" disabled={busy} onClick={() => setResolve(null)}>
              {t("Zurück", "Back")}
            </button>
            <button type="button" className="button primary" disabled={busy} onClick={() => move(planFrom(resolve, choices))}>
              {busy ? t("Wird verschoben …", "Moving …") : t("Verschieben", "Move")}
            </button>
          </div>
        </div>
      </Modal>
    );
  return (
    <Modal
      open={open}
      sheet
      onClose={onClose}
      title={t("Seite verschieben", "Move page")}
      // The search on desktops; on touch screens no keyboard pops up.
      onOpenAutoFocus={(e) => {
        if (touchInput()) return;
        e.preventDefault();
        search.current?.focus();
      }}
      onEscapeKeyDown={searchHoldsEscape}
    >
      <div className="move-page-dialog">
        {writable.length > 1 && (
          <label>
            {t("Arbeitsbereich", "Workspace")}
            <Select
              disabled={busy}
              value={workspaceId}
              onChange={(e) => {
                const id = e.target.value;
                setWorkspaceId(id);
                // The space and parent belong to the workspace: another
                // workspace's come with its spaces (the effect above); until
                // then nothing is chosen, so "Verschieben" cannot send the
                // page into its old space while the app follows it into the
                // new workspace.
                const back = id === currentWorkspace;
                setSpaceId(back ? page?.space_id || "" : "");
                setParentId(back ? page?.parent_id || "" : "");
                setRowId(back ? page?.parent_row_id || "" : "");
              }}
            >
              {writable.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                  {w.id === currentWorkspace ? t(" (aktuell)", " (current)") : ""}
                </option>
              ))}
            </Select>
          </label>
        )}
        <div className="move-page-target display-grid gap-fixed-6 min-w-[0]">
          <span className="move-page-label [font-size:var(--text-md)] [font-weight:500]" aria-hidden="true">
            {t("Ziel", "Destination")}
          </span>
          <MoveTargetPicker
            options={targets}
            value={target}
            workspaceId={workspaceId}
            // Until the page is known: a destination chosen now would be
            // replaced by the page's place once it is.
            disabled={busy || !place || !page}
            inputRef={search}
            onChange={choose}
            onConfirm={(value) => {
              const next = placeOf(value);
              if (!next || busy || !page) return;
              // A database: first which record (or none).
              if (next.database) requestAnimationFrame(() => recordSelect.current?.focus());
              else submit({ spaceId: next.spaceId, parentId: next.parentId, rowId: "" }).catch(documentFailed);
            }}
          />
        </div>
        {parentDatabase && (
          <label>
            {t("Unter Eintrag", "Below record")}
            <Select ref={recordSelect} value={rowId} disabled={busy || !records} onChange={(e) => setRowId(e.target.value)}>
              <option value="">{records ? t("Keiner – direkt in der Datenbank", "None – directly in the database") : t("Wird geladen …", "Loading …")}</option>
              {(records || []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title || t("Ohne Titel", "Untitled")}
                </option>
              ))}
            </Select>
          </label>
        )}
        {foreign && (
          <p className="callout move-page-note">
            {t("Die Seite und ihre Unterseiten wechseln den Arbeitsbereich. Rechte für Gruppen und Personen, die dort nicht Mitglied sind, entfallen; Datenbanken mit Relationen zu zurückbleibenden Datenbanken lassen sich erst nach dem Lösen der Relation verschieben.", "The page and its sub-pages change workspace. Permissions for groups and people who are not members there are dropped; databases with relations to databases staying behind can only be moved after removing the relation.")}
          </p>
        )}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button
            className="button primary"
            disabled={busy || !spaceReady || !page}
            onClick={() => submit()}
          >
            {busy ? t("Wird verschoben …", "Moving …") : t("Verschieben", "Move")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
