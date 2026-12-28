"use client";
// "Mit KI erstellen" on dashboards (#1277, modules/ai/dashboard-builder.ts): a
// description → a proposal of tiles shown as a small grid → "Übernehmen"
// saves it like any edit (dashboard.save). Follow-up prompts send the
// proposal (or the dashboard's tiles) back to be changed. Nothing is saved
// before "Übernehmen"; afterwards every tile is edited as usual.
import { errorText } from "@/modules/platform/error-message";
import { useId, useState } from "react";
import { ChartBar, CheckSquare, ClockCounterClockwise, Fire, Hash, LinkSimple, PuzzlePiece, Sparkle, Table, TextAa } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { aiLocale } from "@/modules/i18n/i18n";
import { Modal, api, reportError } from "@/modules/ui/ui/ui";
import { AiProviderFooter } from "@/modules/ui/ui/ai-context";
import type { DashboardSources } from "@/modules/home/dashboard";
import type { Tile, TileSize, TileType } from "@/modules/document-model/dashboard-schema";
import type { DashboardAiRequest, DroppedTile, RepairedTile } from "@/modules/ai/dashboard-builder";

export type DashboardProposal = {
  tiles: Tile[];
  title: string | null;
  explanation: string | null;
  dropped: DroppedTile[];
  repaired: RepairedTile[];
  kept: number;
};

const ICONS = { number: Hash, chart: ChartBar, view: Table, journal: Fire, tasks: CheckSquare, recent: ClockCounterClockwise, text: TextAa, links: LinkSimple, flowlet: PuzzlePiece } as const satisfies Record<TileType, typeof Hash>;

export function DashboardAiDialog({
  pageId,
  current,
  sources,
  typeNames,
  sizeNames,
  onClose,
  onApply,
  onError,
}: {
  pageId: string;
  // The dashboard's tiles: refined by the first prompt, replaced on apply.
  current: Tile[];
  sources: DashboardSources;
  typeNames: Record<TileType, string>;
  sizeNames: Record<TileSize, string>;
  onClose: () => void;
  onApply: (tiles: Tile[]) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const id = useId();
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DashboardProposal | null>(null);
  async function propose() {
    setBusy(true);
    try {
      const base = result ? result.tiles : current;
      const request: DashboardAiRequest = { pageId, prompt: prompt.trim(), locale: aiLocale(locale) };
      if (base.length) request.tiles = base;
      setResult(await api<DashboardProposal>("/api/ai/dashboard/propose", request));
      // The next prompt refines this proposal.
      setPrompt("");
    } catch (error) {
      onError(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  const aggregateNames = {
    count: t("Anzahl Einträge", "Number of records"),
    sum: t("Summe", "Sum"),
    average: t("Mittelwert", "Average"),
    min: t("Minimum", "Minimum"),
    max: t("Maximum", "Maximum"),
  } as const;
  const chartNames = { bar: t("Säulen", "Columns||chart"), horizontal: t("Balken", "Bars"), line: t("Linie", "Line"), donut: t("Donut", "Donut") } as const;
  // What a tile shows, in words: source, view and values.
  function describe(tile: Tile) {
    if (tile.type === "journal") return { source: sources.journals.find((j) => j.id === tile.source)?.title || "", detail: "" };
    if (tile.type === "tasks" || tile.type === "text") return { source: "", detail: tile.type === "text" ? tile.text.split("\n")[0].replace(/^#+\s*/, "").slice(0, 80) : "" };
    if (tile.type === "recent") return { source: "", detail: t(`${tile.limit} Seiten`, `${tile.limit} pages`) };
    if (tile.type === "flowlet") return { source: "", detail: tile.label };
    if (tile.type === "links") return { source: "", detail: "" };
    const db = sources.databases.find((d) => d.id === tile.source);
    const field = (fid: string) => db?.fields.find((f) => f.id === fid)?.name || "";
    const view = db?.views.find((v) => v.id === tile.view)?.name;
    const source = [db?.title || t("Ohne Titel", "Untitled"), view].filter(Boolean).join(" · ");
    if (tile.type === "view") return { source, detail: "" };
    const value = tile.aggregate === "count" ? aggregateNames.count : `${aggregateNames[tile.aggregate]}: ${field(tile.type === "chart" ? tile.yField : tile.field)}`;
    if (tile.type === "number") return { source, detail: tile.target !== null ? `${value} · ${t("Ziel", "Target")} ${tile.target}` : value };
    const group = tile.xField ? t(`nach ${field(tile.xField)}`, `by ${field(tile.xField)}||group`) : t("automatisch gruppiert", "grouped automatically");
    return { source, detail: `${chartNames[tile.kind]} · ${group} · ${value}` };
  }
  const reasons = {
    type: t("unbekannte Kachel", "unknown tile"),
    source: t("Quelle, die du oder die KI nicht lesen dürfen", "a source you or the AI may not read"),
    limit: t("zu viele Kacheln", "too many tiles"),
  } as const satisfies Record<DroppedTile["reason"], string>;
  return (
    <Modal sheet open onClose={onClose} title={t("Mit KI erstellen", "Create with AI")} wide>
      <div className="dashboard-ai">
        <label htmlFor={id}>{result ? t("Was soll sich ändern?", "What should change?") : t("Was soll das Dashboard zeigen?", "What should the dashboard show?")}</label>
        <textarea
          id={id}
          rows={3}
          maxLength={1000}
          value={prompt}
          placeholder={
            result
              ? t("Füge ein Diagramm für überfällige Tickets hinzu und mach die Prioritäten zum Donut.", "Add a chart for overdue tickets and make the priorities a donut.")
              : t("Service Desk: offene Tickets nach Priorität, Tickets pro Bearbeiter, neue Tickets diese Woche.", "Service desk: open tickets by priority, tickets per agent, new tickets this week.")
          }
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !busy && prompt.trim().length >= 3) propose().catch(reportError);
          }}
        />
        <p className="dashboard-muted dashboard-ai-hint">
          {t(
            "Die KI sieht nur Namen von Datenbanken, Ansichten, Eigenschaften und Optionen, die du lesen darfst, und wie viele Einträge sie haben – keine Inhalte. Gespeichert wird erst mit „Übernehmen“. Kostet KI-Anfragen deines persönlichen Kontingents.",
            "The AI only sees names of databases, views, properties and options you may read, and how many records they have – no contents. Nothing is saved before “Apply”. Uses AI requests of your personal allowance.",
          )}
        </p>
        {result && (
          <section className="dashboard-ai-result" aria-live="polite" aria-label={t("Vorschlag", "Proposal")}>
            {result.title && <h3>{result.title}</h3>}
            {result.explanation && <p>{result.explanation}</p>}
            <ol className="dashboard-ai-preview">
              {result.tiles.map((tile) => {
                const Icon = ICONS[tile.type];
                const { source, detail } = describe(tile);
                return (
                  <li key={tile.id} className={`size-${tile.size}`} data-type={tile.type}>
                    <span className="dashboard-ai-kind">
                      <Icon size={14} aria-hidden /> {typeNames[tile.type]} · {sizeNames[tile.size]}
                    </span>
                    <strong>{tile.title || source || typeNames[tile.type]}</strong>
                    {source && tile.title && <small>{source}</small>}
                    {detail && <small>{detail}</small>}
                  </li>
                );
              })}
            </ol>
            {result.dropped.length > 0 && (
              <p className="dashboard-muted">
                {t("Weggelassen:", "Left out:")} {result.dropped.map((d) => `${d.title || d.type} (${reasons[d.reason]})`).join(", ")}
              </p>
            )}
            {result.repaired.length > 0 && (
              <p className="dashboard-muted">
                {t(
                  `${result.repaired.length} Angaben passten nicht zu deinen Datenbanken und stehen auf der Voreinstellung – nach dem Übernehmen unter „Einstellen …“ änderbar.`,
                  `${result.repaired.length} settings did not fit your databases and use the default – change them after applying with “Configure …”.`,
                )}
              </p>
            )}
            {result.kept > 0 && (
              <p className="dashboard-muted">
                {t(`${result.kept} Kacheln, die die KI nicht lesen darf, bleiben unverändert.`, `${result.kept} tiles the AI may not read stay unchanged.`)}
              </p>
            )}
            {current.length > 0 && <p className="dashboard-ai-note">{t("Übernehmen ersetzt die bisherigen Kacheln dieses Dashboards.", "Applying replaces the current tiles of this dashboard.")}</p>}
          </section>
        )}
        <AiProviderFooter />
        <div className="dashboard-editor-actions flex justify-end gap-fixed-8">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className={result ? "button" : "button primary"} disabled={busy || prompt.trim().length < 3} onClick={() => propose().catch(reportError)}>
            <Sparkle size={14} aria-hidden /> {busy ? t("Erstellt …", "Creating …") : result ? t("Anpassen", "Refine") : t("Vorschlagen", "Propose")}
          </button>
          {result && (
            <button type="button" className="button primary" disabled={busy} onClick={() => onApply(result.tiles)}>
              {t("Übernehmen", "Apply")}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
