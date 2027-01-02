"use client";
// "Relationen als Diagramm" (#1073, #1075, #1076): choose a start record,
// the relation properties to follow (each up, down or beside), how many
// levels and the layout – the board gets live record cards with
// connectors in a frame named after the start record. The frame remembers
// the choice: "Aktualisieren" adds what is new, "Neu anordnen" lays the
// whole graph out again. The walk and layout are lib/whiteboard-relation-graph.ts.
import { linkedTitle } from "@/lib/cell-label";
import { counted } from "@/lib/counted";
import type { Field } from "@/lib/types";
import { useEffect, useMemo, useState } from "react";
import { ArrowsClockwise, PencilSimple, TreeStructure } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { Modal, api } from "../ui";
import { Select } from "../select";
import { showToast } from "../toast";
import { connectorPoint, type WhiteboardItem } from "@/lib/whiteboard-model";
import { frameMembers } from "@/lib/whiteboard-frames";
import { reanchorAfterLayout } from "@/lib/whiteboard-connect";
import {
  RELATION_GRAPH_MAX_DEPTH,
  RELATION_GRAPH_MAX_NODES,
  frameGraphSpec,
  graphQuery,
  guessRole,
  refreshRelationGraph,
  relationGraphDrafts,
  type GraphLayout,
  type RelationGraph,
  type RelationGraphSpec,
  type RelationProperty,
  type RelationRole,
} from "@/lib/whiteboard-relation-graph";
import type { BoardApi } from "./board-context";

type T = (de: string, en: string) => string;
// `frame`: the title the frame keeps, for everybody who reads the board.
type Start = { pageId: string; rowId: string; title: string; frame: string; database: string };
type GraphAnswer = RelationGraph & { start: Start; limit: number };
const url = (board: BoardApi, query: string) => `/api/whiteboards/${board.pageId}/relation-graph?${query}`;
const tooMany = (t: T, limit: number) =>
  t(
    `Mehr als ${limit} Einträge – gezeigt werden die ${limit} nächsten. Weniger Ebenen oder Eigenschaften zeigen alles.`,
    `More than ${limit} records – the ${limit} closest are shown. Fewer levels or properties show everything.`,
  );

// Puts a new graph on the board, in the middle of the view.
async function insertGraph(board: BoardApi, spec: RelationGraphSpec, t: T) {
  const graph = await api<GraphAnswer>(url(board, graphQuery(spec)));
  const title = graph.start.frame || t("Ohne Titel", "Untitled");
  board.stopCapturing();
  const placed = board.insertDrafts(relationGraphDrafts(graph, spec, title));
  board.stopCapturing();
  board.fit(placed);
  const lines = graph.edges.length;
  showToast({
    text: `${t("Diagramm eingefügt:", "Diagram inserted:")} ${counted(t, "records", graph.nodes.length)}, ${lines === 1 ? t("1 Verbindung", "1 link||diagram") : t(`${lines} Verbindungen`, `${lines} links||diagram`)}`,
    ...(graph.truncated ? { detail: tooMany(t, graph.limit), duration: 9000 } : {}),
  });
}

// Runs a frame's graph again: new records and links are added, the cards
// there stay where they are – or, with `arrange`, everything is laid out anew.
export async function rerunRelationGraph(board: BoardApi, frame: WhiteboardItem, t: T, arrange: boolean) {
  const spec = frameGraphSpec(frame);
  if (!spec) return;
  let graph: GraphAnswer;
  try {
    graph = await api<GraphAnswer>(url(board, graphQuery(spec)));
  } catch (e) {
    return board.onError((e as Error).message);
  }
  const live = board.live(frame.id) || frame;
  const inside = frameMembers(live, board.items, (end) => connectorPoint(end, board.byId));
  const members = board.items.filter((i) => inside.has(i.id) && i.id !== frame.id);
  const plan = refreshRelationGraph(live, members, graph, spec, arrange);
  board.stopCapturing();
  board.transact(() => {
    for (const m of plan.move) board.setProps(m.id, { x: m.x, y: m.y });
    // Fixed connector ends turn to the sides facing each other (#942).
    for (const { id, props } of reanchorAfterLayout(board.items, plan.move)) board.setProps(id, props);
    board.setProps(frame.id, plan.frame);
    const ids = new Map<string, string>();
    for (const draft of plan.add) {
      const { id: local, ...item } = draft;
      if (item.type === "connector") {
        const end = (e: typeof item.from) => (e?.id && ids.has(e.id) ? { ...e, id: ids.get(e.id) } : e);
        board.add({ ...item, from: end(item.from), to: end(item.to) });
      } else ids.set(local, board.add(item));
    }
  });
  board.stopCapturing();
  showToast({
    text: plan.added === 1
      ? t("1 neuer Eintrag hinzugefügt", "1 new record added")
      : plan.added
        ? t(`${plan.added} neue Einträge hinzugefügt`, `${plan.added} new records added`)
      : arrange
        ? t("Diagramm neu angeordnet", "Diagram rearranged")
        : t("Keine neuen Einträge", "No new records"),
    ...(graph.truncated ? { detail: tooMany(t, graph.limit), duration: 9000 } : {}),
  });
}

// The buttons on a selected frame of a graph (style bar).
export function RelationGraphControls({ board, selected }: { board: BoardApi; selected: WhiteboardItem[] }) {
  const t = useT();
  const frame = selected.length === 1 && frameGraphSpec(selected[0]) ? selected[0] : null;
  if (!frame || !board.editable || board.guest || frame.locked) return null;
  return (
    <>
      <span className="wb-sep" />
      <button onClick={() => void rerunRelationGraph(board, frame, t, false)} title={t("Neue verknüpfte Einträge und Verbindungen hinzufügen; was da ist, bleibt, wo es ist", "Add new related records and links; what is there stays where it is")}>
        <ArrowsClockwise size={16} /> {t("Aktualisieren", "Refresh")}
      </button>
      <button onClick={() => void rerunRelationGraph(board, frame, t, true)} title={t("Alle Einträge des Diagramms neu anordnen", "Lay out all records of the diagram again")}>
        <TreeStructure size={16} /> {t("Neu anordnen", "Rearrange")}
      </button>
      <button onClick={() => board.open({ kind: "relations", frameId: frame.id })} title={t("Start, Eigenschaften und Ebenen ändern", "Change start, properties and levels")}>
        <PencilSimple size={16} /> {t("Bearbeiten …", "Edit …")}
      </button>
    </>
  );
}

// i18n-table: 1 – [German, English] directions of a followed relation
const roleNames: Record<RelationRole, [string, string]> = {
  up: ["↑ führt nach oben (z. B. Eltern, Vorgesetzte)", "↑ leads up (e.g. parents, manager)"],
  down: ["↓ führt nach unten (z. B. Kinder)", "↓ leads down (e.g. children)"],
  beside: ["↔ daneben (z. B. Partner)", "↔ beside (e.g. partner)"],
};

export function RelationGraphDialog({ board, frameId, onClose }: { board: BoardApi; frameId?: string; onClose: () => void }) {
  const t = useT();
  const frame = frameId ? board.byId.get(frameId) : undefined;
  const saved = frameGraphSpec(frame);
  // A selected record card is the obvious start.
  const selectedCard = useMemo(() => {
    const ids = [...board.selection];
    const item = ids.length === 1 ? board.byId.get(ids[0]) : undefined;
    return item?.type === "card" && item.pageId && item.rowId ? { pageId: item.pageId, rowId: item.rowId } : null;
  }, [board.selection, board.byId]);
  const [start, setStart] = useState<{ pageId: string; rowId: string } | null>(saved ? { pageId: saved.pageId, rowId: saved.rowId } : selectedCard);
  const [database, setDatabase] = useState<{ id: string; title: string; rows: { id: string; title: string }[] | null } | null>(null);
  const [query, setQuery] = useState("");
  const [offer, setOffer] = useState<{ start: Start; properties: RelationProperty[] } | null>(null);
  const [chosen, setChosen] = useState<Map<string, RelationRole>>(new Map());
  const [up, setUp] = useState(saved?.up ?? 2);
  const [down, setDown] = useState(saved?.down ?? 2);
  const [layout, setLayout] = useState<GraphLayout>(saved?.layout ?? "TB");
  const [labels, setLabels] = useState(saved?.labels ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const key = (p: { pageId: string; fieldId: string }) => `${p.pageId}:${p.fieldId}`;

  // The properties the start record offers; the stored choice or a guess.
  useEffect(() => {
    if (!start) return;
    let alive = true;
    setOffer(null);
    setError("");
    api<{ start: Start; properties: RelationProperty[] }>(url(board, graphQuery(start)))
      .then((data) => {
        if (!alive) return;
        setOffer(data);
        const same = saved && saved.pageId === start.pageId && saved.rowId === start.rowId;
        const next = new Map<string, RelationRole>();
        if (same) for (const f of saved.follow) next.set(key(f), f.role);
        else for (const p of data.properties) if (p.pageId === start.pageId && p.targetPageId === start.pageId) next.set(key(p), guessRole(p.name));
        setChosen(next);
      })
      .catch((e) => alive && setError((e as Error).message));
    return () => {
      alive = false;
    };
  }, [start?.pageId, start?.rowId]); // eslint-disable-line react-hooks/exhaustive-deps

  const databases = board.pages.filter((p) => p.kind === "database" && (!query.trim() || p.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
  const openDatabase = async (p: { id: string; title: string }) => {
    setDatabase({ id: p.id, title: p.title, rows: null });
    setQuery("");
    try {
      const data = await api<{ database: { fields: Field[] }; rows: { id: string; cells: Record<string, unknown> }[] }>(`/api/pages/${p.id}`);
      const names = { schemas: { [p.id]: data.database.fields }, members: board.members, t };
      setDatabase({ id: p.id, title: p.title, rows: data.rows.map((r) => ({ id: r.id, title: linkedTitle(r, p.id, names) })) });
    } catch (e) {
      setError((e as Error).message);
      setDatabase(null);
    }
  };

  const spec: RelationGraphSpec | null =
    start && chosen.size
      ? {
          pageId: start.pageId,
          rowId: start.rowId,
          follow: (offer?.properties || []).filter((p) => chosen.has(key(p))).map((p) => ({ pageId: p.pageId, fieldId: p.fieldId, role: chosen.get(key(p))! })),
          up,
          down,
          layout,
          labels,
        }
      : null;
  const run = async () => {
    if (!spec?.follow.length) return;
    setBusy(true);
    try {
      if (frame && saved) {
        // Editing a graph: the frame keeps its place and takes the new choice.
        board.transact(() => board.setProps(frame.id, { relationGraph: spec, ...(offer?.start.frame ? { text: offer.start.frame } : {}) }));
        await rerunRelationGraph(board, { ...frame, relationGraph: spec }, t, true);
      } else await insertGraph(board, spec, t);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const levels = Array.from({ length: RELATION_GRAPH_MAX_DEPTH + 1 }, (_, i) => i);

  return (
    <Modal open onClose={onClose} title={t("Relationen als Diagramm", "Relations as diagram")} wide sheet>
      <div className="wb-relations">
        <p className="muted">
          {t(
            `Wähle einen Eintrag und die Relationen, denen gefolgt wird – etwa Eltern und Kinder für einen Stammbaum oder „Berichtet an“ für ein Organigramm. Die Einträge kommen als Karten, die aktuell bleiben, mit Verbindungslinien in einen Rahmen (höchstens ${RELATION_GRAPH_MAX_NODES} Einträge).`,
            `Choose a record and the relations to follow – such as parents and children for a family tree or “Reports to” for an org chart. The records arrive as cards that stay up to date, with connectors, in a frame (at most ${RELATION_GRAPH_MAX_NODES} records).`,
          )}
        </p>
        {!start ? (
          <>
            <input
              autoFocus
              className="wb-card-search"
              aria-label={database ? t("Einträge suchen", "Search records") : t("Datenbanken suchen", "Search databases")}
              placeholder={database ? t("Eintrag suchen …", "Search record …") : t("Datenbank suchen …", "Search database …")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="wb-card-list">
              {database ? (
                <>
                  <button type="button" className="text-button" onClick={() => (setDatabase(null), setQuery(""))}>
                    {t("← Zurück zu den Datenbanken", "← Back to databases")}
                  </button>
                  {!database.rows ? (
                    <p className="muted">{t("Einträge werden geladen …", "Loading records …")}</p>
                  ) : (
                    database.rows
                      .filter((r) => !query.trim() || r.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
                      .slice(0, 100)
                      .map((r) => (
                        <button key={r.id} type="button" onClick={() => setStart({ pageId: database.id, rowId: r.id })}>
                          {r.title || t("Ohne Titel", "Untitled")}
                          <small>{database.title}</small>
                        </button>
                      ))
                  )}
                </>
              ) : (
                <>
                  {databases.slice(0, 50).map((p) => (
                    <button key={p.id} type="button" onClick={() => void openDatabase(p)}>
                      {p.title || t("Ohne Titel", "Untitled")}
                      <small>{t("Datenbank", "Database")}</small>
                    </button>
                  ))}
                  {!databases.length && <p className="muted">{t("Keine passenden Datenbanken.", "No matching databases.")}</p>}
                </>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="wb-relations-start">
              <span>
                {t("Start", "Start||record")}: <strong>{offer ? offer.start.title || t("Ohne Titel", "Untitled") : "…"}</strong>
                {offer && <small> · {offer.start.database}</small>}
              </span>
              <button type="button" className="text-button" onClick={() => (setStart(null), setOffer(null), setDatabase(null))}>
                {t("Anderer Eintrag …", "Other record …")}
              </button>
            </div>
            {offer && !offer.properties.length && (
              <p className="muted">{t("Diese Datenbank hat keine Relationen, die du sehen kannst.", "This database has no relations you can see.")}</p>
            )}
            {offer && !!offer.properties.length && (
              <fieldset className="wb-relations-props">
                <legend>{t("Relationen folgen", "Follow relations")}</legend>
                {offer.properties.map((p) => {
                  const k = key(p);
                  const role = chosen.get(k);
                  return (
                    <div key={k} className="wb-relations-prop">
                      <label>
                        <input
                          type="checkbox"
                          checked={!!role}
                          onChange={(e) => {
                            const next = new Map(chosen);
                            if (e.target.checked) next.set(k, guessRole(p.name));
                            else next.delete(k);
                            setChosen(next);
                          }}
                        />
                        <span>
                          {p.name}
                          {p.pageId !== offer.start.pageId && <small> · {p.database}</small>}
                          {p.inverse && <small> · {t("zweiseitig", "two-way")}</small>}
                        </span>
                      </label>
                      {role && (
                        <Select aria-label={t(`Richtung von „${p.name}“`, `Direction of “${p.name}”`)} value={role} onChange={(e) => setChosen(new Map(chosen).set(k, e.target.value as RelationRole))}>
                          {(["up", "down", "beside"] as const).map((r) => (
                            <option key={r} value={r}>
                              {t(...roleNames[r])}
                            </option>
                          ))}
                        </Select>
                      )}
                    </div>
                  );
                })}
              </fieldset>
            )}
            <div className="wb-import-row">
              <label>
                <span>{t("Ebenen nach oben", "Levels up")}</span>
                <Select value={String(up)} onChange={(e) => setUp(Number(e.target.value))}>
                  {levels.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                <span>{t("Ebenen nach unten", "Levels down")}</span>
                <Select value={String(down)} onChange={(e) => setDown(Number(e.target.value))}>
                  {levels.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                <span>{t("Anordnung", "Layout")}</span>
                <Select value={layout} onChange={(e) => setLayout(e.target.value as GraphLayout)}>
                  <option value="TB">{t("Baum von oben nach unten", "Tree top to bottom")}</option>
                  <option value="LR">{t("Baum von links nach rechts", "Tree left to right")}</option>
                </Select>
              </label>
              <label className="wb-relations-check">
                <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} />
                <span>{t("Linien beschriften", "Label the lines")}</span>
              </label>
            </div>
          </>
        )}
        <div className="wb-import-status" role="status" aria-live="polite">
          {error && <span className="wb-import-error">{error}</span>}
        </div>
        <div className="wb-import-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button primary" disabled={!spec?.follow.length || busy} onClick={() => void run()}>
            {frame && saved ? t("Übernehmen", "Apply") : t("Einfügen", "Insert")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
