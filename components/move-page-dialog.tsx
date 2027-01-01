"use client";
import { useT } from "./i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, Modal, api } from "./ui";
import { Select } from "./select";
import { MetaResolution, moveIntro } from "./meta-scope";
import { planFrom, type ForeignMeta, type MetaChoice, type MetaPlan } from "@/lib/meta-scope";
import type { Field, Page, Space } from "@/lib/types";
import { linkedTitle } from "@/lib/cell-label";
import { allowedTargets, moveTargets, parseTargetValue, rememberMoveTarget, withDescendants } from "@/lib/move-targets";
import { MoveTargetPicker, searchHoldsEscape, touchInput } from "./move-target-picker";
import { LoadFailed, SlowLoad } from "./load-state";

type Workspace = { id: string; name: string; role: string; guest?: number };
type Place = { spaces: Space[]; pages: Page[] };

// "Seite verschieben": into another page, another space or another workspace
// the person may write in. When the page (or what is below it) uses tags or
// properties of its space the destination lacks, a second step lists them
// with a choice each – map, copy (the default) or remove (#136). A database
// as the parent offers its records (#231): the page then sits below one.
// The destination comes from one searchable list (#929,
// components/move-target-picker.tsx): Enter on a found page moves at once,
// a database first asks for the record.
export function MovePageDialog({
  open,
  onClose,
  page,
  workspaces,
  currentWorkspace,
  current,
  members,
  onMove,
}: {
  open: boolean;
  onClose: () => void;
  page: Page | undefined;
  workspaces: Workspace[];
  currentWorkspace: string;
  current: Place;
  // For records titled by a person.
  members: readonly { id: string; name: string }[];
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
    [loaded, setRecords] = useState<{ fields: Field[]; rows: { id: string; cells: Record<string, unknown> }[] } | null>(null),
    [recordsError, setRecordsError] = useState<unknown>(null),
    [other, setOther] = useState<Place | null>(null),
    [otherError, setOtherError] = useState<unknown>(null),
    // Counts up with "Erneut versuchen".
    [attempt, setAttempt] = useState(0),
    [recordsAttempt, setRecordsAttempt] = useState(0),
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
  useEffect(() => {
    if (!open) return;
    setResolve(null);
    setChoices({});
    setWorkspaceId(currentWorkspace);
    if (!page) return;
    setSpaceId(page.space_id);
    setParentId(page.parent_id || "");
    setRowId(page.parent_row_id || "");
    // Only on opening, a workspace switch or the page becoming known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, currentWorkspace, known, page?.id]);
  // Opened before the page was known: the search gets the focus it could
  // not take while it waited (desktops, as on opening).
  const waited = useRef(false);
  useEffect(() => {
    if (!open || !known) {
      waited.current = open;
      return;
    }
    if (waited.current && !touchInput()) requestAnimationFrame(() => search.current?.focus());
    waited.current = false;
  }, [open, known]);
  const foreign = workspaceId !== currentWorkspace;
  useEffect(() => {
    if (!open || !foreign) return;
    let alive = true;
    setOther(null);
    setOtherError(null);
    void api<Place>(`/api/bootstrap?workspace=${workspaceId}`).then(
      (b) => {
        if (!alive) return;
        setOther({ spaces: b.spaces, pages: b.pages });
        setSpaceId(b.spaces.find((s) => !s.deleted_at)?.id || "");
        setParentId("");
      },
      (e) => alive && setOtherError(e),
    );
    return () => {
      alive = false;
    };
  }, [open, foreign, workspaceId, attempt]);
  // What page.move accepts there (lib/move-places.ts); null until known.
  const [places, setPlaces] = useState<{ workspaceId: string; spaces: string[]; refused: string[] } | null>(null),
    [refusal, setRefusal] = useState("");
  const movingId = page?.id;
  useEffect(() => {
    setPlaces(null);
    setRefusal("");
    if (!open || !movingId) return;
    let alive = true;
    void api<{ spaces: string[]; refused: string[] }>("/api/command", { action: "page.movePlaces", pageId: movingId, toWorkspaceId: workspaceId }).then(
      (answer) => alive && setPlaces({ workspaceId, ...answer }),
      // The page itself may not be moved: say why, offer nothing. Without a
      // connection everything stays offered, and the move reports it.
      (e) => {
        if (!alive || !(e instanceof ApiError) || e.transient || ![403, 404, 409, 423].includes(e.status)) return;
        setPlaces({ workspaceId, spaces: [], refused: [] });
        setRefusal(e.message);
      },
    );
    return () => {
      alive = false;
    };
  }, [open, movingId, workspaceId]);
  const place = foreign ? other : current;
  // The page cannot go below itself or one of its own sub pages.
  const excluded = useMemo(() => (page ? withDescendants(current.pages, [page.id]) : new Set<string>()), [page, current.pages]);
  // Every destination: spaces (their top level), pages and databases –
  // without journal days and the page's own branch.
  const untitled = t("Ohne Titel", "Untitled");
  const targets = useMemo(
    () => (place && !refusal ? allowedTargets(moveTargets({ spaces: place.spaces, pages: place.pages, exclude: excluded, untitled }), places?.workspaceId === workspaceId ? places : null) : []),
    [place, excluded, untitled, places, refusal, workspaceId],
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
  // The page's own place may be one it could not be moved to.
  const refusedHere = !!refusal || (places?.workspaceId === workspaceId && (parentId ? places.refused.includes(parentId) : !places.spaces.includes(spaceId)));
  const parentDatabase = parents.find((p) => p.id === parentId && p.kind === "database");
  useEffect(() => {
    setRecords(null);
    setRecordsError(null);
    if (!open || !parentDatabase) return;
    let alive = true;
    // The records the person may edit (only those take sub-pages).
    void api<{ rows: { id: string; cells: Record<string, unknown>; role?: string }[]; database: { fields: Field[] } }>(`/api/pages/${parentDatabase.id}`)
      .then((d) => {
        if (!alive) return;
        setRecords({ fields: d.database.fields, rows: d.rows.filter((r) => r.role !== "viewer") });
      })
      .catch((e) => alive && setRecordsError(e));
    return () => {
      alive = false;
    };
  }, [open, parentDatabase, recordsAttempt]);
  const records = useMemo(
    () => loaded && loaded.rows.map((r) => ({ id: r.id, title: linkedTitle(r, parentId, { schemas: { [parentId]: loaded.fields }, members }) })).sort((a, b) => a.title.localeCompare(b.title)),
    [loaded, parentId, members],
  );
  const retry = () => setAttempt((n) => n + 1);
  type Destination = { spaceId: string; parentId: string; rowId: string };
  const chosen: Destination = { spaceId, parentId, rowId: parentDatabase ? rowId : "" };
  const move = async (meta?: MetaPlan, to: Destination = chosen) => {
    setBusy(true);
    const ok = await onMove({ spaceId: to.spaceId, parentId: to.parentId || null, parentRowId: to.parentId && to.rowId ? to.rowId : null, workspaceId, ...(meta ? { meta } : {}) });
    setBusy(false);
    if (!ok) return;
    // "Zuletzt benutzt" of the picker, in this browser only.
    rememberMoveTarget(workspaceId, to.parentId ? `page:${to.parentId}` : `space:${to.spaceId}`);
    onClose();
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
        ...(to.parentId ? { parentId: to.parentId } : {}),
      }).catch(() => ({ foreign: [] }));
      setBusy(false);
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
      <Modal
        open={open}
        sheet
        onClose={onClose}
        title={t("Tags und Eigenschaften mitnehmen", "Bring tags and properties along")}
        footer={
          <>
            <button type="button" className="button" disabled={busy} onClick={() => setResolve(null)}>
              {t("Zurück", "Back")}
            </button>
            <button type="button" className="button primary" disabled={busy} onClick={() => void move(planFrom(resolve, choices))}>
              {busy ? t("Wird verschoben …", "Moving …") : t("Verschieben", "Move")}
            </button>
          </>
        }
      >
        <div className="move-page-dialog">
          <p className="muted">{moveIntro(t, targetName)}</p>
          <MetaResolution items={resolve} target={targetName} choices={choices} onChoose={(key, choice) => setChoices((all) => ({ ...all, [key]: choice }))} />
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
      footer={
        <>
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button primary" disabled={busy || !spaceReady || !page || refusedHere} onClick={() => void submit()}>
            {busy ? t("Wird verschoben …", "Moving …") : t("Verschieben", "Move")}
          </button>
        </>
      }
    >
      <div className="move-page-dialog">
        {writable.length > 1 && (
          <label>
            {t("Arbeitsbereich", "Workspace")}
            <Select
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
        <div className="move-page-target">
          <span className="move-page-label" aria-hidden="true">
            {t("Ziel", "Destination")}
          </span>
          {!place && otherError === null && <SlowLoad onRetry={retry} />}
          {!place && otherError !== null ? (
            <LoadFailed size="sm" error={otherError} onRetry={retry} />
          ) : (
            <MoveTargetPicker
              options={targets}
              value={target}
              workspaceId={workspaceId}
              // Until the page is known: a destination chosen now would be
              // replaced by the page's place once it is.
              disabled={!place || !page}
              inputRef={search}
              onChange={choose}
              onConfirm={(value) => {
                const next = placeOf(value);
                if (!next || busy || !page) return;
                // A database: first which record (or none).
                if (next.database) requestAnimationFrame(() => recordSelect.current?.focus());
                else void submit({ spaceId: next.spaceId, parentId: next.parentId, rowId: "" });
              }}
            />
          )}
        </div>
        {refusal && (
          <p className="callout move-page-note" role="alert">
            {refusal}
          </p>
        )}
        {parentDatabase && recordsError !== null && <LoadFailed size="sm" name={t("Einträge", "Records")} error={recordsError} onRetry={() => setRecordsAttempt((n) => n + 1)} />}
        {parentDatabase && recordsError === null && (
          <label>
            {t("Unter Eintrag", "Below record")}
            <Select ref={recordSelect} value={rowId} disabled={!records} onChange={(e) => setRowId(e.target.value)}>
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
      </div>
    </Modal>
  );
}
