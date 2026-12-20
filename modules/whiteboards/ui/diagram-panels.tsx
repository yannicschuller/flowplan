"use client";
// The diagram features of the board in one place, so the board itself
// (modules/whiteboards/ui/whiteboard.tsx) only wires them up:
// - DiagramPanels: shape library, Mermaid/PlantUML import, prototype
//   player and timeline editor,
// - DiagramStyleControls: connector ends, "Automatisch anordnen", click
//   links and the timeline button in the style bar,
// - pasting and dropping diagram texts, "Als Mermaid kopieren".
import { errorMessage } from "@/modules/platform/error-message";
import { isOneOf } from "@/modules/shared/is-one-of";
import { ARRANGE_ANCHOR, ARRANGE_MENU } from "./arrange-styles";
import { useRef, useState, useMemo } from "react";
import { useMenuKeys } from "@/modules/ui/ui/menu-keys";
import { FlowArrow, PencilSimple, TreeStructure } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { textLocale } from "@/modules/i18n/i18n";
import { diagramExample } from "@/modules/whiteboards/whiteboard-diagram-examples";
import { Modal } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { showToast } from "@/modules/ui/ui/toast";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import { isMindTopic } from "@/modules/whiteboards/whiteboard-mind-kind";
import { markerKinds, type MarkerKind } from "@/modules/whiteboards/whiteboard-diagram-model";
import { connectorEnds, markerProps } from "@/modules/whiteboards/whiteboard-connector-markers";
import { autoLayoutItems, type LayoutDirection } from "@/modules/whiteboards/whiteboard-autolayout";
import { reanchorAfterLayout } from "@/modules/whiteboards/whiteboard-connect";
import {
  DiagramImportError,
  boardToMermaid,
  detectDiagramSource,
  importDiagram,
  parseDiagramText,
  type DiagramSkip,
  type DiagramSource,
} from "@/modules/whiteboards/whiteboard-diagram-import";
import { startFrame } from "@/modules/whiteboards/whiteboard-prototype";
import type { BoardApi, DiagramPanel } from "./board-context";
import { IMPORT_ACTIONS, IMPORT_ERROR, ShapeLibrary } from "./shape-library";
import { PrototypeLinkSelect, PrototypePlayer } from "./prototype-player";
import { TimelineEditor } from "./timeline-item";
import { NetboxDialog, PortsAndCables, RackInspector, RackLibrary } from "./rack-panels";
import { RelationGraphControls, RelationGraphDialog } from "./relation-graph";

type T = (de: string, en: string) => string;
export const DIAGRAM_FILE = /\.(mmd|mermaid|puml|plantuml|pu|iuml|wsd)$/i;

// ---- import ----

export function diagramError(e: Parameters<typeof errorMessage>[0], t: T) {
  if (!(e instanceof DiagramImportError)) return errorMessage(e) ?? "";
  switch (e.code) {
    case "empty":
      return t("Kein Diagramm gefunden – der Text ist leer.", "No diagram found – the text is empty.");
    case "unsupported":
      return t(`„${e.detail}“ lässt sich nicht als bearbeitbares Diagramm übernehmen.`, `“${e.detail}” cannot be imported as an editable diagram.`);
    case "too-large":
      return t(`Der Text ist zu lang (höchstens ${e.detail} Zeichen).`, `The text is too long (at most ${e.detail} characters).`);
    case "too-many":
      return t(`Das Diagramm hat zu viele Elemente (höchstens ${e.detail}).`, `The diagram has too many elements (at most ${e.detail}).`);
    default:
      return t(
        `Unbekannter Diagrammtyp${e.detail ? ` „${e.detail}“` : ""}. Unterstützt werden Mermaid (flowchart, sequenceDiagram, classDiagram, erDiagram, stateDiagram, mindmap) und PlantUML (Aktivitäts-, Sequenz-, Klassen-, Anwendungsfall-, Komponentendiagramme, Mindmaps).`,
        `Unknown diagram type${e.detail ? ` “${e.detail}”` : ""}. Supported are Mermaid (flowchart, sequenceDiagram, classDiagram, erDiagram, stateDiagram, mindmap) and PlantUML (activity, sequence, class, use case, component diagrams, mind maps).`,
      );
  }
}
export function skippedText(skipped: DiagramSkip[], t: T) {
  const list = skipped
    .slice(0, 6)
    .map((s) => t(`Zeile ${s.line}: ${s.text.slice(0, 60)}`, `Line ${s.line}: ${s.text.slice(0, 60)}`))
    .join(" · ");
  return skipped.length > 6 ? `${list} · ${t(`und ${skipped.length - 6} weitere`, `and ${skipped.length - 6} more`)}` : list;
}
const skippedCount = (n: number, t: T) => (n === 1 ? t("1 Zeile übersprungen", "1 line skipped") : t(`${n} Zeilen übersprungen`, `${n} lines skipped`));
// Puts a diagram text on the board; throws what the parser found wrong.
export function insertDiagram(board: BoardApi, text: string, t: T, source?: DiagramSource | null, at?: { x: number; y: number }) {
  const result = importDiagram(text, source);
  board.stopCapturing();
  const placed = board.insertDrafts(result.drafts, at);
  board.stopCapturing();
  if (!at) board.fit(placed);
  const elementCount = placed.filter((i) => i.type !== "connector" && i.type !== "frame").length;
  showToast({
    text: t(`Diagramm übernommen: ${elementCount} Elemente`, `Diagram imported: ${elementCount} elements`),
    ...(!!result.skipped.length &&
        { detail: `${skippedCount(result.skipped.length, t)} – ${skippedText(result.skipped, t)}`, duration: 9000 }),
  });
  return placed;
}
// Pasted text that is a Mermaid or PlantUML diagram becomes one; when it
// cannot be read the import dialog opens with it. False for other text.
export function pasteDiagram(board: BoardApi, text: string, t: T) {
  const source = detectDiagramSource(text);
  if (!source) return false;
  try {
    insertDiagram(board, text, t, source);
  } catch (e) {
    board.open({ kind: "import", text, source, error: diagramError(e, t) });
  }
  return true;
}
// A dropped .mmd / .puml file.
export async function dropDiagramFile(board: BoardApi, file: File, t: T, at?: { x: number; y: number }) {
  if (file.size > 200_000) return board.onError(t("Die Datei ist zu groß.", "The file is too large."));
  const text = await file.text();
  const source: DiagramSource | null = /\.(mmd|mermaid)$/i.test(file.name) ? "mermaid" : /\.(puml|plantuml|pu|iuml|wsd)$/i.test(file.name) ? "plantuml" : detectDiagramSource(text);
  try {
    insertDiagram(board, text, t, source, at);
  } catch (e) {
    board.open({ kind: "import", text, source: source || undefined, error: diagramError(e, t) });
  }
}
export async function copyMermaid(board: BoardApi, t: T) {
  const text = boardToMermaid(board.items, new Set(board.selection));
  if (!text) return board.onError(t("Keine Formen zum Kopieren.", "No shapes to copy."));
  try {
    await navigator.clipboard.writeText(text);
    showToast({ text: t("Als Mermaid kopiert", "Copied as Mermaid") });
  } catch {
    board.open({ kind: "import", text, source: "mermaid" });
  }
}

// A field of the import dialog. Its spans are small: the name and the
// Select's own span too, as in the old CSS (.wb-import-row label > span),
// whose size lost to the 16px of fields in dialogs on narrow screens
// (.modal .fp-select, app/globals.css); the diagram text likewise
// (.modal textarea).
const IMPORT_LABEL = "flex flex-col gap-1 m-0 [&>span]:text-secondary-text [&>span]:text-sm [&>span]:font-medium max-phone:[&>.fp-select]:text-[1rem]";

function ImportDialog({ board, panel, onClose }: { board: BoardApi; panel: Extract<DiagramPanel, { kind: "import" }>; onClose: () => void }) {
  const t = useT();
  const language = textLocale(useLocale());
  const [text, setText] = useState(panel.text || "");
  const [source, setSource] = useState<DiagramSource | "">(panel.source || "");
  const [error, setError] = useState(panel.error || "");
  const file = useRef<HTMLInputElement>(null);
  // What the text is, before importing.
  const preview = useMemo(() => {
    if (!text.trim()) return null;
    try {
      const parsed = parseDiagramText(text, source || null);
      const d = parsed.diagram;
      const count = d.kind === "sequence" ? d.participants.length : d.nodes.length;
      return { ok: true as const, source: parsed.source, kind: d.kind, count, skipped: parsed.skipped };
    } catch (e) {
      return { ok: false as const, message: diagramError(e, t) };
    }
  }, [text, source, t]);
  const kinds = {
    flowchart: t("Flussdiagramm", "Flowchart"),
    sequence: t("Sequenzdiagramm", "Sequence diagram"),
    class: t("Klassendiagramm", "Class diagram"),
    er: t("ER-Diagramm", "ER diagram"),
    state: t("Zustandsdiagramm", "State diagram"),
    mindmap: t("Mindmap", "Mind map"),
    activity: t("Aktivitätsdiagramm", "Activity diagram"),
    usecase: t("Anwendungsfalldiagramm", "Use case diagram"),
    component: t("Komponentendiagramm", "Component diagram"),
  };
  const run = () => {
    try {
      insertDiagram(board, text, t, source || null);
      onClose();
    } catch (e) {
      setError(diagramError(e, t));
    }
  };
  return (
    <Modal open onClose={onClose} title={t("Diagramm importieren", "Import diagram")} wide sheet>
      <div className="flex flex-col gap-2.5">
        <p className="m-0 text-md text-muted-foreground text-pretty">
          {t(
            "Mermaid- oder PlantUML-Text einfügen – er wird zu bearbeitbaren Formen und Verbindungslinien, automatisch angeordnet. Alles bleibt auf diesem Gerät und Server; es wird kein PlantUML-Server benutzt.",
            "Paste Mermaid or PlantUML text – it becomes editable shapes and connectors, laid out automatically. Everything stays on this device and server; no PlantUML server is used.",
          )}
        </p>
        <div className="flex flex-wrap items-end gap-2.5">
          <label className={IMPORT_LABEL}>
            <span>{t("Format", "Format")}</span>
            <Select value={source} onChange={(e) => {
              const value = e.target.value;
              if (value === "" || value === "mermaid" || value === "plantuml") setSource(value);
            }}>
              <option value="">{t("Automatisch erkennen", "Detect automatically")}</option>
              <option value="mermaid">Mermaid</option>
              <option value="plantuml">PlantUML</option>
            </Select>
          </label>
          <label className={IMPORT_LABEL}>
            <span>{t("Beispiel", "Example")}</span>
            <Select
              value=""
              onChange={(e) => {
                const example = diagramExample(e.target.value, language);
                if (!example) return;
                setSource(example[0]);
                setText(example[1]);
                setError("");
              }}
            >
              <option value="">{t("Beispiel einfügen …", "Insert example …")}</option>
              <option value="flowchart">{kinds.flowchart} (Mermaid)</option>
              <option value="sequence">{kinds.sequence} (Mermaid)</option>
              <option value="class">{kinds.class} (Mermaid)</option>
              <option value="er">{kinds.er} (Mermaid)</option>
              <option value="activity">{kinds.activity} (PlantUML)</option>
            </Select>
          </label>
          <button type="button" className="button ml-auto" onClick={() => file.current?.click()}>
            {t("Datei öffnen …", "Open file …")}
          </button>
          <input
            ref={file}
            type="file"
            hidden
            accept=".mmd,.mermaid,.puml,.plantuml,.pu,.iuml,.wsd,.txt,.md"
            aria-label={t("Diagrammdatei öffnen", "Open diagram file")}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              if (f.size > 200_000) return setError(t("Die Datei ist zu groß.", "The file is too large."));
              setText(await f.text());
              if (/\.(mmd|mermaid)$/i.test(f.name)) setSource("mermaid");
              else if (/\.(puml|plantuml|pu|iuml|wsd)$/i.test(f.name)) setSource("plantuml");
              setError("");
            }}
          />
        </div>
        <textarea
          className="w-full min-h-55 resize-y p-2.5 rounded-control border border-border bg-surface text-foreground [font-family:var(--font-mono)] text-sm-plus max-phone:text-[1rem] tab-2 box-border focus:border-ring focus:outline-2 focus:outline-primary focus:-outline-offset-1 leading-normal"
          aria-label={t("Diagrammtext", "Diagram text")}
          spellCheck={false}
          placeholder={"flowchart TD\n  A[Start] --> B{?}\n  B -->|Ja| C[OK]"}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError("");
          }}
        />
        <div className="flex flex-col gap-0.5 min-h-5 text-sm-plus text-secondary-text" role="status" aria-live="polite">
          {error ? (
            <span className={IMPORT_ERROR}>{error}</span>
          ) : preview?.ok ? (
            <>
              <span>
                {t("Erkannt", "Detected")}: {preview.source === "mermaid" ? "Mermaid" : "PlantUML"} · {kinds[preview.kind]} · {t(`${preview.count} Elemente`, `${preview.count} elements`)}
              </span>
              {!!preview.skipped.length && (
                <span className="text-muted-foreground [word-break:break-word]">
                  {preview.skipped.length === 1 ? t("1 Zeile wird übersprungen", "1 line will be skipped") : t(`${preview.skipped.length} Zeilen werden übersprungen`, `${preview.skipped.length} lines will be skipped`)}: {skippedText(preview.skipped, t)}
                </span>
              )}
            </>
          ) : preview ? (
            <span className={IMPORT_ERROR}>{preview.message}</span>
          ) : null}
        </div>
        <div className={IMPORT_ACTIONS}>
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button primary" disabled={!text.trim() || (preview !== null && !preview.ok)} onClick={run}>
            {t("Importieren", "Import")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---- the panels ----

export function DiagramPanels({ board, panel }: { board: BoardApi; panel: DiagramPanel | null }) {
  if (!panel) return null;
  if (panel.kind === "library") return <ShapeLibrary board={board} onClose={board.close} />;
  if (panel.kind === "import") return <ImportDialog key={panel.text || ""} board={board} panel={panel} onClose={board.close} />;
  if (panel.kind === "timeline") return <TimelineEditor id={panel.id} onClose={board.close} />;
  if (panel.kind === "relations") return <RelationGraphDialog board={board} frameId={panel.frameId} onClose={board.close} />;
  // Rack planning (#90).
  const title = board.pages.find((p) => p.id === board.pageId)?.title || "Whiteboard";
  if (panel.kind === "racks") return <RackLibrary board={board} onClose={board.close} title={title} />;
  if (panel.kind === "rack-ports") return <PortsAndCables board={board} onClose={board.close} title={title} tab={panel.tab} />;
  if (panel.kind === "rack-netbox") return <NetboxDialog board={board} onClose={board.close} />;
  if (panel.kind === "rack-details") return <RackInspector board={board} sheet onClose={board.close} />;
  return <PrototypePlayer items={board.items} pages={board.pages} start={panel.start ?? startFrame(board.items, board.selection)} onClose={board.close} />;
}

// ---- style bar ----

// i18n-table: 1 – [German, English] names of connector ends
const markerNames = {
  none: ["Ohne", "None"],
  arrow: ["Pfeil", "Arrow"],
  open: ["Offener Pfeil", "Open arrow"],
  triangle: ["Dreieck (Vererbung)", "Triangle (inheritance)"],
  diamond: ["Raute (Aggregation)", "Diamond (aggregation)"],
  filledDiamond: ["Gefüllte Raute (Komposition)", "Filled diamond (composition)"],
  circle: ["Kreis", "Circle"],
  dot: ["Punkt", "Dot"],
  cross: ["Kreuz", "Cross"],
  one: ["Eins", "One"],
  onlyOne: ["Genau eins", "Exactly one"],
  zeroOrOne: ["Null oder eins", "Zero or one"],
  many: ["Viele", "Many"],
  oneOrMany: ["Eins oder viele", "One or many"],
  zeroOrMany: ["Null oder viele", "Zero or many"],
} satisfies Record<MarkerKind, [string, string]>;
// The menu goes away: the keyboard (undo, Esc) stays with the board.
const refocus = (e: { currentTarget: Element }) => e.currentTarget.closest<HTMLElement>(".whiteboard")?.focus({ preventScroll: true });
export function runAutoLayout(board: BoardApi, direction: LayoutDirection, t: T) {
  const positions = autoLayoutItems(board.items, new Set(board.selection), direction);
  if (!positions) return board.onError(t("Zum Anordnen Formen auswählen, die mit Verbindungslinien verbunden sind.", "To arrange, select shapes that are joined by connectors."));
  board.stopCapturing();
  board.transact(() => {
    positions.forEach((p) => board.setProps(p.id, { x: p.x, y: p.y }));
    // Fixed connector ends turn to the sides facing each other (#942).
    for (const { id, props } of reanchorAfterLayout(board.items, positions)) board.setProps(id, props);
  });
  board.stopCapturing();
}

export function DiagramStyleControls({ board, selected }: { board: BoardApi; selected: WhiteboardItem[] }) {
  const t = useT();
  const [layoutOpen, setLayoutOpen] = useState(false);
  // Arrow keys, Home, End and Escape as in the page menu (#770).
  const layoutButton = useRef<HTMLButtonElement>(null);
  const layoutMenu = useMenuKeys<HTMLSpanElement>({ open: layoutOpen, close: () => setLayoutOpen(false), trigger: layoutButton });
  const set = (props: Partial<WhiteboardItem>, list = selected) => board.transact(() => list.forEach((i) => !i.locked && board.setProps(i.id, props)));
  const connectors = selected.filter((i) => i.type === "connector");
  const onlyConnectors = connectors.length > 0 && connectors.length === selected.length;
  const linkable = selected.filter((i) => !["frame", "connector", "comment", "pen"].includes(i.type));
  const layoutable = selected.filter((i) => ["sticky", "text", "shape", "card", "image", "emoji", "table"].includes(i.type) && !isMindTopic(i));
  const ids = new Set(layoutable.map((i) => i.id));
  const canLayout = layoutable.length >= 2 && board.items.some((c) => c.type === "connector" && c.from?.id && c.to?.id && ids.has(c.from.id) && ids.has(c.to.id));
  const timeline = selected.length === 1 && selected[0].type === "timeline" ? selected[0] : null;
  const first = connectors[0];
  const ends = first ? connectorEnds(first) : null;
  return (
    <>
      {onlyConnectors && ends && (
        <>
          <span className="wb-sep" />
          <Select aria-label={t("Linienanfang", "Line start")} title={t("Linienanfang", "Line start")} value={ends.start} onChange={(e) => {
            const value = e.target.value;
            if (isOneOf(markerKinds, value)) set(markerProps("start", value), connectors);
          }}>
            {markerKinds.map((k) => (
              <option key={k} value={k}>
                {t("Anfang", "Start||line")}: {t(...markerNames[k])}
              </option>
            ))}
          </Select>
          <Select aria-label={t("Linienende", "Line end")} title={t("Linienende", "Line end")} value={ends.end} onChange={(e) => {
            const value = e.target.value;
            if (isOneOf(markerKinds, value)) set(markerProps("end", value), connectors);
          }}>
            {markerKinds.map((k) => (
              <option key={k} value={k}>
                {t("Ende", "End||line")}: {t(...markerNames[k])}
              </option>
            ))}
          </Select>
        </>
      )}
      {canLayout && (
        <>
          <span className="wb-sep" />
          <span className={ARRANGE_ANCHOR}>
            <button ref={layoutButton} aria-label={t("Automatisch anordnen", "Arrange automatically")} aria-haspopup="menu" aria-expanded={layoutOpen} title={t("Diagramm automatisch anordnen", "Arrange the diagram automatically")} onClick={() => setLayoutOpen(!layoutOpen)}>
              <TreeStructure size={16} /> {t("Automatisch anordnen", "Arrange automatically")}
            </button>
            {layoutOpen && (
              <span ref={layoutMenu.ref} className={ARRANGE_MENU} role="menu" aria-label={t("Automatisch anordnen", "Arrange automatically")} onKeyDown={layoutMenu.onKeyDown}>
                <button role="menuitem" onClick={(e) => (refocus(e), setLayoutOpen(false), runAutoLayout(board, "TB", t))}>
                  {t("Von oben nach unten", "Top to bottom")}
                </button>
                <button role="menuitem" onClick={(e) => (refocus(e), setLayoutOpen(false), runAutoLayout(board, "LR", t))}>
                  {t("Von links nach rechts", "Left to right")}
                </button>
              </span>
            )}
          </span>
        </>
      )}
      {linkable.length > 0 && linkable.length === selected.length && board.items.some((i) => i.type === "frame") && (
        <>
          <span className="wb-sep" />
          <span className="inline-flex items-center gap-1 text-secondary-text [&_.fp-select]:max-w-47.5">
            <FlowArrow size={16} aria-hidden="true" />
            <PrototypeLinkSelect items={board.items} selected={linkable} onChange={(proto) => set({ proto }, linkable)} />
          </span>
        </>
      )}
      {timeline && (
        <>
          <span className="wb-sep" />
          <button onClick={() => board.open({ kind: "timeline", id: timeline.id })} title={t("Zeitleiste bearbeiten", "Edit timeline")}>
            <PencilSimple size={16} /> {t("Zeitleiste bearbeiten", "Edit timeline")}
          </button>
        </>
      )}
      <RelationGraphControls board={board} selected={selected} />
    </>
  );
}
