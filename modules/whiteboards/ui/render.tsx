"use client";
import type { PageRef } from "@/modules/whiteboards/ui/page-reference";
export type { PageRef } from "@/modules/whiteboards/ui/page-reference";
import { useT } from "@/modules/i18n/ui/i18n";
import { pressureOutline } from "@/modules/whiteboards/whiteboard-tools";
import { LibraryIcon } from "@/modules/ui/ui/library-icons";
import { Suspense, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { placeholderKey, usePlaceholder } from "@/modules/files/ui/image-placeholder";
import { safeImageSource, type WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import { connectorGeometry, connectorLabelBox, contentBounds, shapePath } from "@/modules/whiteboards/whiteboard-geometry";
import { gridDotRadius, gridLevels } from "@/modules/whiteboards/whiteboard-grid";
import { displayText } from "@/modules/database-model/field-format";
import type { RowCardData, RowCardProp } from "@/modules/whiteboards/whiteboard-cards";
import { connectorEnds, markerSvg } from "@/modules/whiteboards/whiteboard-connector-markers";
import { isLibraryShape } from "@/modules/whiteboards/whiteboard-shapes-library";
import { LibraryShapeView } from "./library-shape";
import { TimelineItemView } from "./timeline-item";
import { hasRichText } from "@/modules/whiteboards/whiteboard-richtext";
import { cleanCrop } from "@/modules/whiteboards/whiteboard-embeds";
import { LinkBadge, PlainText, RichText, TagChips } from "./rich-text";
import { BoardFlowletItem } from "./flowlet-item";
import { isBoardFlowlet } from "@/modules/shared/flowlet-surfaces";
import { EmbedItem } from "./embed-item";
import { boardCommentBadge, boardCommentColor } from "@/modules/whiteboards/whiteboard-comments";
import { TableCellContent } from "./link-card";
import { cellFill, isHeadCell, tableGrid } from "@/modules/whiteboards/whiteboard-tables";
import { CardExcerpt } from "./card-preview";
import { PAGE_CARD_BODY, PAGE_CARD_HEAD, PAGE_CARD_NOTE, PAGE_CARD_SCROLL } from "./page-card-styles";
import { fullPageCard, type CardView } from "@/modules/whiteboards/whiteboard-page-cards";
import { cardStyleOf, pinColor, pinGlyph, pinLayout, PIN_IMAGE } from "@/modules/whiteboards/whiteboard-pins";
import { BoardColors, DARK_CANVAS_CLASS, useBoardColors } from "./board-colors";
import { boardPalette } from "@/modules/whiteboards/whiteboard-display-colors";
import { useDarkCanvas } from "@/modules/whiteboards/whiteboard-canvas-pref-client";
// Racks, devices and cables (#90): the same drawing as the exports.
import { applyRackLayout, isCable } from "@/modules/whiteboards/whiteboard-rack";
import { RackCable } from "./rack-cable";
import { RACK_DEFS, deviceSvg, rackContext, rackSvg } from "@/modules/whiteboards/whiteboard-rack-svg";
// Pen opacity, highlighter, collapsed frames and own colours (#455).
import { CaretDown, CaretRight } from "@phosphor-icons/react";
import { strokeLook } from "@/modules/whiteboards/whiteboard-pen";
import { foldView, isCollapsed } from "@/modules/whiteboards/whiteboard-collapse";
import { applyMindLayout, isMindLine, isMindTopic } from "@/modules/whiteboards/whiteboard-mindmap";
import { ownColorSet, withOwnColors } from "@/modules/whiteboards/whiteboard-own-colors";
// Text that fits its element (#1017).
import { hasTextFit, shownFontSize, textFitOf } from "@/modules/whiteboards/whiteboard-text-fit";
// Typeface and a sticky note's cover picture (#1084).
import { boardFontClass, coverHeight, stickyCover } from "@/modules/whiteboards/whiteboard-text-style";

// Geometry lives in modules/whiteboards/whiteboard-geometry.ts so the server can draw boards
// too (SVG in the Markdown export).
export { shapePath, connectorGeometry, contentBounds } from "@/modules/whiteboards/whiteboard-geometry";
function TextBox({
  item,
  padding = 10,
  top = 0,
  style,
  background,
  children,
}: {
  item: WhiteboardItem;
  padding?: number;
  // Space above the text (a sticky note's cover picture).
  top?: number;
  style?: CSSProperties;
  // The fill the text stands on, as shown (the canvas without one): on the
  // dark canvas the text colour is chosen to read on it.
  background?: string;
  children?: ReactNode;
}) {
  "use no memo";
  const t = useT();
  const colors = useBoardColors();
  // Text that does not fit is never cut silently (#1017): it starts at the
  // top and a mark at the bottom edge shows that more follows. Measured
  // after every render, so the compiler must not memoize the ref callback.
  const [cut, setCut] = useState(false);
  const measure = (el: HTMLDivElement | null) => {
    if (!el) return;
    const over = el.scrollHeight > el.clientHeight + 1;
    if (over !== cut) setCut(over);
  };
  const fit = hasTextFit(item) ? textFitOf(item) : null;
  const w = Math.max(1, item.w),
    h = Math.max(1, item.h - top);
  const markW = Math.min(22, w * 0.5),
    markH = Math.min(12, h * 0.5);
  return (
    <>
      <foreignObject x={0} y={top} width={w} height={h}>
        <div
          ref={measure}
          className={`wb-text${boardFontClass(item)}${cut ? " wb-text-cut" : ""}`}
          data-fit={fit && fit !== "fixed" ? fit : undefined}
          data-text-cut={cut ? "" : undefined}
          style={{
            padding,
            fontSize: shownFontSize(item),
            fontWeight: item.bold ? 700 : 400,
            textAlign: item.align || "center",
            color: colors.text(item.textColor || "#1f2937", background),
            justifyContent: cut ? undefined : item.type === "text" ? "flex-start" : "center",
            fontStyle: item.italic ? "italic" : undefined,
            textDecoration: item.underline ? "underline" : undefined,
            ...style,
          }}
        >
          {children ?? (hasRichText(item.text) ? <RichText text={item.text || ""} /> : item.text ? <PlainText text={item.text} /> : item.text)}
        </div>
      </foreignObject>
      {cut && (
        <g data-ui className="wb-text-overflow" transform={`translate(${(w - markW) / 2} ${top + h - markH / 2})`}>
          <title>{t("Der Text passt nicht in das Element", "The text does not fit the element")}</title>
          <rect width={markW} height={markH} rx={markH / 2} />
          <path d={`M ${markW / 2 - markH * 0.3} ${markH * 0.38} L ${markW / 2} ${markH * 0.64} L ${markW / 2 + markH * 0.3} ${markH * 0.38}`} />
        </g>
      )}
    </>
  );
}
// A covered item shows only its outline: nothing of its content is in the
// DOM until it is uncovered.
function CoveredItem({
  item,
  transform,
}: {
  item: WhiteboardItem;
  transform: string;
}) {
  const t = useT();
  const size = Math.max(12, Math.min(22, Math.min(item.w, item.h) / 6));
  return (
    <g transform={transform} className="wb-covered">
      <rect
        width={item.w}
        height={item.h}
        rx={10}
        fill="url(#wb-cover-hatch)"
        className="wb-cover-card"
      />
      <text
        x={item.w / 2}
        y={item.h / 2}
        textAnchor="middle"
        dominantBaseline="middle"
        fontSize={size}
        className="wb-cover-label"
      >
        {t("Verdeckt", "Hidden")}
      </text>
    </g>
  );
}
// Planning poker: the value taken over, as a label in the note's corner.
function EstimateTag({ value, width }: { value: string; width: number }) {
  const w = 14 + value.length * 9;
  return (
    <g className="wb-estimate-tag" transform={`translate(${width - w - 6} 6)`}>
      <rect width={w} height={22} rx={11} fill="#1f2937" />
      <text x={w / 2} y={15.5} textAnchor="middle" fontSize={13} fontWeight={600} fill="#ffffff">
        {value}
      </text>
    </g>
  );
}
export type RowCard = RowCardData;
// A property on a record card: dates and numbers formatted here, in the
// person's language and time zone, like the database views do.
function rowCardValue(prop: RowCardProp) {
  if (prop.raw === undefined || !prop.format) return prop.value;
  return displayText(prop.format, prop.raw).slice(0, 60) || prop.value;
}
type CellStyle = CSSProperties & Record<`--wb-cell-${string}`, string>;

function ItemBody({
  item,
  items,
  pages,
  editing,
  cards,
  deviceCards,
  fullCards,
  fullCard,
}: {
  item: WhiteboardItem;
  items: Map<string, WhiteboardItem>;
  pages: PageRef[];
  editing?: ReactNode;
  // Live data of database records shown as cards.
  cards?: Map<string, RowCard>;
  // The board shows its own card for devices instead of their tooltip.
  deviceCards?: boolean;
  // The board's view: large page cards in it show the whole document (#549),
  // drawn by fullCard, which the board passes in (modules/documents/ui/page-card-doc.tsx loads
  // there, not here: static previews pass neither and show the small card).
  fullCards?: CardView;
  fullCard?: (pageId: string) => ReactNode;
}) {
  const t = useT();
  const colors = useBoardColors();
  const transform = `translate(${item.x} ${item.y})${item.rotation ? ` rotate(${item.rotation} ${item.w / 2} ${item.h / 2})` : ""}`;
  const text = editing ?? undefined;
  if (item.covered && !["frame", "connector", "comment"].includes(item.type))
    return <CoveredItem item={item} transform={transform} />;
  switch (item.type) {
    case "rack":
      return <g transform={`translate(${item.x} ${item.y})`} dangerouslySetInnerHTML={{ __html: rackSvg(item, rackContext(items), t) }} />;
    case "device":
      return <g transform={`translate(${item.x} ${item.y})`} dangerouslySetInnerHTML={{ __html: deviceSvg(item, items, rackContext(items), t, { title: !deviceCards }) }} />;
    case "sticky": {
      const fill = colors.fill(item.fill || "#fff6b6");
      const cover = stickyCover(item),
        top = coverHeight(item);
      return (
        <g transform={transform}>
          <rect
            width={item.w}
            height={item.h}
            rx={4}
            fill={fill}
            filter="url(#wb-shadow)"
          />
          {cover && top > 0 && (
            <svg className="wb-sticky-cover" width={Math.max(1, item.w)} height={top} overflow="hidden">
              <BoardImage src={cover} w={item.w} h={top} fit="xMidYMid slice" />
            </svg>
          )}
          <TextBox item={item} background={fill} top={top}>{text}</TextBox>
          {item.estimate && <EstimateTag value={item.estimate} width={item.w} />}
        </g>
      );
    }
    case "text":
      return (
        <g transform={transform}>
          <rect width={item.w} height={item.h} fill="transparent" />
          <TextBox
            item={item}
            padding={2}
            style={{ textAlign: item.align || "left" }}
          >
            {text}
          </TextBox>
        </g>
      );
    case "shape": {
      if (isLibraryShape(item.lib)) return <LibraryShapeView item={item} transform={transform} hideText={editing !== undefined} />;
      const fill = colors.fill(item.fill || "#ffffff");
      return (
        <g transform={transform}>
          <path
            d={shapePath(item.shape, item.w, item.h)}
            fill={fill}
            stroke={colors.ink(item.stroke || "#1f2937")}
            strokeWidth={item.strokeWidth ?? 2}
            strokeDasharray={item.dashed ? "8 6" : undefined}
            vectorEffect="non-scaling-stroke"
          />
          <TextBox item={item} background={fill}>{text}</TextBox>
        </g>
      );
    }
    case "frame": {
      // Collapsed frames (#455): the bar with the number of hidden elements;
      // the caret before the title folds and unfolds (frame-collapse.tsx).
      const folded = isCollapsed(item);
      const name = item.text || t("Rahmen", "Frame");
      return (
        <g transform={`translate(${item.x} ${item.y})`}>
          <rect
            width={item.w}
            height={item.h}
            fill={colors.fill(
              item.fill && item.fill !== "transparent" ? item.fill : "#ffffff",
            )}
            stroke={colors.line("#ced4da")}
            strokeWidth={1}
            rx={6}
          />
          {folded && (
            <foreignObject width={Math.max(1, item.w)} height={Math.max(1, item.h)}>
              <div className="wb-frame-folded">
                {item.collapsed!.length === 1
                  ? t("1 Element eingeklappt", "1 element collapsed")
                  : t(`${item.collapsed!.length} Elemente eingeklappt`, `${item.collapsed!.length} elements collapsed`)}
              </div>
            </foreignObject>
          )}
          <foreignObject x={0} y={-28} width={Math.max(1, item.w)} height={26}>
            <div className={`wb-frame-title${text === undefined ? " has-toggle" : ""}`}>
              {text === undefined && (
                <button
                  type="button"
                  tabIndex={-1}
                  className="wb-frame-toggle"
                  data-wb-frame-toggle
                  aria-expanded={!folded}
                  aria-label={folded ? t(`„${name}“ aufklappen`, `Expand “${name}”`) : t(`„${name}“ einklappen`, `Collapse “${name}”`)}
                  title={folded ? t("Aufklappen", "Expand") : t("Einklappen", "Collapse")}
                >
                  {folded ? <CaretRight size={13} weight="bold" /> : <CaretDown size={13} weight="bold" />}
                </button>
              )}
              {text ?? name}
            </div>
          </foreignObject>
        </g>
      );
    }
    case "pen": {
      const pts = item.points || [];
      // Opacity and highlighter (#455, modules/whiteboards/whiteboard-pen.ts).
      const look = strokeLook(item);
      // Stylus strokes: a filled outline whose width follows the pressure.
      if (item.pressures?.length && item.pressures.length * 2 === pts.length) {
        const points = item.pressures.map((pressure, i) => ({
          x: item.x + pts[i * 2] * item.w,
          y: item.y + pts[i * 2 + 1] * item.h,
          p: pressure,
        }));
        return (
          <path
            d={pressureOutline(points, (item.strokeWidth ?? 3) * 1.6)}
            fill={colors.ink(item.stroke || "#1f2937")}
            stroke="none"
            opacity={look.opacity}
            className={look.highlight ? "wb-pen-highlight" : undefined}
          />
        );
      }
      let d = "";
      for (let i = 0; i + 1 < pts.length; i += 2)
        d += `${i ? " L" : "M"} ${item.x + pts[i] * item.w} ${item.y + pts[i + 1] * item.h}`;
      return (
        <path
          d={d}
          fill="none"
          stroke={colors.ink(item.stroke || "#1f2937")}
          strokeWidth={item.strokeWidth ?? 3}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={look.opacity}
          className={look.highlight ? "wb-pen-highlight" : undefined}
        />
      );
    }
    case "connector": {
      const { a, b, d, endDir, startDir } = connectorGeometry(item, items);
      if (isCable(item) && item.cable) {
        return <RackCable cable={item.cable} a={a} b={b} d={d} />;
      }
      const color = colors.ink(item.stroke || "#1f2937"),
        width = item.strokeWidth ?? 2;
      return (
        <g>
          <path
            d={d}
            fill="none"
            stroke="transparent"
            strokeWidth={Math.max(12, width + 10)}
          />
          <path
            d={d}
            fill="none"
            stroke={color}
            strokeWidth={width}
            strokeDasharray={item.dashed ? "8 6" : undefined}
            strokeLinecap="round"
          />
          {/* Arrowheads, UML and crow's-foot ends (modules/whiteboards/whiteboard-connector-markers.ts). */}
          <g
            dangerouslySetInnerHTML={{
              __html: markerSvg(connectorEnds(item).end, b, endDir, width, color, colors.fill("#ffffff")) + markerSvg(connectorEnds(item).start, a, startDir, width, color, colors.fill("#ffffff")),
            }}
          />
          {/* Centred on the route on a pill of the canvas colour, so the
              line never touches the text (#1053, modules/whiteboards/whiteboard-geometry.ts). */}
          {item.text &&
            (() => {
              const box = connectorLabelBox({ a, b, d }, item.text);
              return (
                <foreignObject x={box.x} y={box.y} width={box.w} height={box.h} className="wb-connector-label-box">
                  <div className="wb-connector-label">
                    <span className="wb-connector-pill">{item.text}</span>
                  </div>
                </foreignObject>
              );
            })()}
        </g>
      );
    }
    case "image":
      return (
        <g transform={transform}>
          {item.credit && <title>{item.credit}</title>}
          {safeImageSource(item.src) && cleanCrop(item.crop) ? (
            <CroppedImage src={item.src!} w={item.w} h={item.h} crop={cleanCrop(item.crop)!} />
          ) : safeImageSource(item.src) ? (
            <BoardImage src={item.src!} w={item.w} h={item.h} />
          ) : (
            <rect width={item.w} height={item.h} fill={colors.fill("#f1f3f5")} />
          )}
        </g>
      );
    case "card": {
      const page = pages.find((p) => p.id === item.pageId);
      const row = item.rowId ? cards?.get(item.rowId) : undefined;
      // A compact map pin (#1071, modules/whiteboards/whiteboard-pins.ts).
      if (cardStyleOf(item) === "pin") {
        const title = item.rowId
          ? row
            ? row.title || t("Ohne Titel", "Untitled")
            : t("Eintrag nicht verfügbar", "Record not available")
          : page
            ? page.title || t("Ohne Titel", "Untitled")
            : t("Seite nicht verfügbar", "Page not available");
        return (
          <PinCard
            item={item}
            transform={transform}
            title={title}
            icon={item.rowId ? row?.icon : page?.icon}
            color={row?.color}
            // The quick preview of page links (modules/documents/ui/link-preview.tsx)
            // – on the live board only, where it is mounted.
            preview={cards && item.pageId ? `#page=${item.pageId}${item.rowId ? `&row=${item.rowId}` : ""}` : undefined}
          />
        );
      }
      if (item.rowId)
        return (
          <g transform={transform}>
            <rect width={item.w} height={item.h} rx={10} fill={colors.fill("#ffffff")} stroke={colors.line("#dee2e6")} filter="url(#wb-shadow)" />
            <rect width={6} height={item.h} rx={3} fill={colors.fill(item.fill || "#e0782c")} />
            <foreignObject x={14} y={0} width={Math.max(1, item.w - 20)} height={item.h}>
              <div className="wb-card-body wb-row-card">
                <small>{row?.database || page?.title || t("Datenbank", "Database")}</small>
                <strong>{row ? row.title || t("Ohne Titel", "Untitled") : t("Eintrag nicht verfügbar", "Record not available")}</strong>
                {!!row?.props.length && (
                  <span className="wb-row-props">
                    {row.props.map((p) => (
                      <span key={p.name} title={p.name}>
                        {rowCardValue(p)}
                      </span>
                    ))}
                  </span>
                )}
              </div>
            </foreignObject>
          </g>
        );
      const kindLabel =
        page?.kind === "database" ? t("Datenbank", "Database") : page?.kind === "whiteboard" ? t("Whiteboard", "Whiteboard") : t("Seite", "Page");
      // Large enough and in view (#549): the whole document, scrollable.
      if (page?.kind === "document" && fullCards && fullCard && fullPageCard(item, fullCards))
        return (
          <g transform={transform}>
            <rect width={item.w} height={item.h} rx={10} fill={colors.fill("#ffffff")} stroke={colors.line("#dee2e6")} filter="url(#wb-shadow)" />
            <rect width={6} height={item.h} rx={3} fill={colors.fill(item.fill || "#3b3fd8")} />
            <foreignObject x={14} y={0} width={Math.max(1, item.w - 20)} height={item.h}>
              <div className={PAGE_CARD_BODY}>
                <div className={PAGE_CARD_HEAD}>
                  <small>{kindLabel}</small>
                  <strong>{page.title || t("Ohne Titel", "Untitled")}</strong>
                </div>
                <div className={PAGE_CARD_SCROLL} data-wb-scroll="">
                  <Suspense fallback={<span className={PAGE_CARD_NOTE}>{t("Wird geladen …", "Loading …")}</span>}>
                    {fullCard(page.id)}
                  </Suspense>
                </div>
              </div>
            </foreignObject>
          </g>
        );
      return (
        <g transform={transform}>
          <rect
            width={item.w}
            height={item.h}
            rx={10}
            fill={colors.fill("#ffffff")}
            stroke={colors.line("#dee2e6")}
            filter="url(#wb-shadow)"
          />
          <rect
            width={6}
            height={item.h}
            rx={3}
            fill={colors.fill(item.fill || "#3b3fd8")}
          />
          <foreignObject
            x={14}
            y={0}
            width={Math.max(1, item.w - 20)}
            height={item.h}
          >
            <div className="wb-card-body">
              <small>{kindLabel}</small>
              <strong>{page?.title || t("Seite nicht verfügbar", "Page not available")}</strong>
              {page?.kind === "document" && item.h >= 130 && <CardExcerpt pageId={page.id} />}
            </div>
          </foreignObject>
        </g>
      );
    }
    case "comment": {
      const count = item.messages?.length || 0;
      // The pin's colour (#455, modules/whiteboards/whiteboard-comments.ts).
      const badge = boardCommentBadge(item);
      return (
        <g
          transform={`translate(${item.x} ${item.y})`}
          opacity={item.resolved ? 0.45 : 1}
          data-comment-color={boardCommentColor(item.commentColor)}
        >
          <path
            d="M 16 0 C 25 0 32 7 32 16 C 32 25 25 32 16 32 L 2 32 L 2 16 C 2 7 7 0 16 0 Z"
            fill={item.resolved ? "#adb5bd" : badge.fill}
            stroke="#ffffff"
            strokeWidth={2}
            filter="url(#wb-shadow)"
          />
          <text
            x={17}
            y={21}
            textAnchor="middle"
            fontSize={13}
            fontWeight={700}
            fill={item.resolved ? "#ffffff" : badge.text}
          >
            {count || "+"}
          </text>
        </g>
      );
    }
    case "table": {
      const { cells, cols } = tableGrid(item);
      const gridStyle: CellStyle = {
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${cells.length}, minmax(0, 1fr))`,
        fontSize: item.fontSize || 14,
        // Cell text, header and grid lines follow the board's
        // display colours like every other item (dark mode).
        "--wb-cell-text": colors.text("#1f2937", colors.fill("#ffffff")),
        "--wb-cell-head": colors.fill("#f1f3f5"),
        "--wb-cell-head-text": colors.text("#1f2937", colors.fill("#f1f3f5")),
        "--wb-cell-line": colors.line("#dee2e6"),
      };
      return (
        <g transform={transform}>
          <rect
            width={item.w}
            height={item.h}
            fill={colors.fill("#ffffff")}
            stroke={colors.line("#adb5bd")}
            rx={4}
          />
          <foreignObject
            width={Math.max(1, item.w)}
            height={Math.max(1, item.h)}
          >
            <div className="wb-table-grid" style={gridStyle}>
              {cells.flatMap((row, r) =>
                Array.from({ length: cols }, (_, c) => {
                  // Colours of whole rows and columns (#455).
                  const fill = cellFill(item, r, c);
                  const fillStyle: CellStyle | undefined = fill
                    ? {
                        "--wb-cell-fill": colors.fill(fill),
                        "--wb-cell-fill-text": colors.text("#1f2937", colors.fill(fill)),
                      }
                    : undefined;
                  return (
                    <div
                      key={`${r}:${c}`}
                      className={`wb-cell${isHeadCell(item, r, c) ? " head" : ""}${fill ? " filled" : ""}`}
                      data-cell={`${r}:${c}`}
                      style={fillStyle}
                    >
                      <TableCellContent text={row[c] || ""} links={item.links} />
                    </div>
                  );
                }),
              )}
            </div>
          </foreignObject>
        </g>
      );
    }
    case "timeline":
      return <TimelineItemView item={item} transform={transform} />;
    case "embed":
      // Only the canvas itself runs a Flowlet's frame (#1318).
      if (isBoardFlowlet(item)) return <BoardFlowletItem item={item} transform={transform} live={!!deviceCards} />;
      return <EmbedItem item={item} transform={transform} interactive={!!cards} />;
    case "emoji":
      return (
        <g transform={transform}>
          <foreignObject
            width={Math.max(1, item.w)}
            height={Math.max(1, item.h)}
          >
            {item.emoji?.startsWith("icon:") ? (
              <div className="wb-emoji-glyph wb-icon-glyph" style={{ color: colors.ink(item.stroke || "#1f2937") }}>
                <LibraryIcon value={item.emoji} size={Math.min(item.w, item.h) * 0.9} />
              </div>
            ) : (
              <div
                className="wb-emoji-glyph"
                style={{ fontSize: Math.min(item.w, item.h) * 0.8 }}
              >
                {item.emoji}
              </div>
            )}
          </foreignObject>
        </g>
      );
  }
}
// An element with what every kind can carry: tags on notes, a link badge.
// A card drawn as a map pin (#1071): the marker in the option colour of
// the record (#1066) or the card's colour, with the icon or a dot, and the
// title on a label beside it. Board units throughout: it scales with the
// board like the map under it. The same drawing as pinSvg() of the export.
function PinCard({
  item,
  transform,
  title,
  icon,
  color,
  preview,
}: {
  item: WhiteboardItem;
  transform: string;
  title: string;
  icon?: string;
  color?: string;
  preview?: string;
}) {
  const colors = useBoardColors();
  const l = pinLayout(item, title);
  const glyph = pinGlyph(icon);
  const pill = colors.fill("#ffffff");
  return (
    <g transform={transform} className="wb-pin" data-page-preview={preview}>
      <title>{title}</title>
      <circle cx={l.cx} cy={l.cy} r={Math.max(1, l.r - 1)} fill={pinColor(item, color)} stroke="#ffffff" strokeWidth={Math.max(1, l.r * 0.14)} filter="url(#wb-shadow)" />
      {glyph.kind === "emoji" ? (
        <text x={l.cx} y={l.cy} textAnchor="middle" dominantBaseline="central" fontSize={l.r * 1.05}>
          {glyph.text}
        </text>
      ) : glyph.kind === "image" ? (
        <image href={glyph.src} x={l.cx - l.r * PIN_IMAGE} y={l.cy - l.r * PIN_IMAGE} width={l.r * PIN_IMAGE * 2} height={l.r * PIN_IMAGE * 2} preserveAspectRatio="xMidYMid meet" />
      ) : (
        <circle cx={l.cx} cy={l.cy} r={l.r * 0.28} fill="#ffffff" />
      )}
      {l.label && (
        <>
          <rect x={l.labelX} y={l.labelY} width={l.labelW} height={l.labelH} rx={l.labelH / 2} fill={pill} fillOpacity={0.92} />
          <text
            x={l.labelX + l.font * 0.45}
            y={item.h / 2}
            dominantBaseline="central"
            fontFamily="system-ui,-apple-system,'Segoe UI',sans-serif"
            fontSize={l.font}
            fontWeight={600}
            fill={colors.text("#1f2937", pill)}
          >
            {l.label}
          </text>
        </>
      )}
    </g>
  );
}
export function WhiteboardItemView(props: Parameters<typeof ItemBody>[0]) {
  const { item } = props;
  const decorated = !item.covered && (item.link || (item.type === "sticky" && item.tags?.length));
  if (!decorated) return <ItemBody {...props} />;
  const transform = `translate(${item.x} ${item.y})${item.rotation ? ` rotate(${item.rotation} ${item.w / 2} ${item.h / 2})` : ""}`;
  return (
    <>
      <ItemBody {...props} />
      <g transform={transform}>
        {item.type === "sticky" && <TagChips item={item} />}
        <LinkBadge item={item} />
      </g>
    </>
  );
}
// A cropped picture: the whole picture moved and clipped to the part.
function CroppedImage({ src, w, h, crop }: { src: string; w: number; h: number; crop: { x: number; y: number; w: number; h: number } }) {
  const fw = w / crop.w,
    fh = h / crop.h;
  return (
    <svg width={Math.max(1, w)} height={Math.max(1, h)} overflow="hidden">
      <g transform={`translate(${-crop.x * fw} ${-crop.y * fh})`}>
        <BoardImage src={src} w={fw} h={fh} />
      </g>
    </svg>
  );
}
// The dot grid behind the board, drawn in screen pixels so the dots keep
// their size; zoomed out it steps to coarser levels and fades between them
// (#942, modules/whiteboards/whiteboard-grid.ts).
export function BoardGrid({ view }: { view: { x: number; y: number; zoom: number } }) {
  const r = gridDotRadius(view.zoom);
  return (
    <g data-ui className="wb-grid">
      {gridLevels(view.zoom).map((level, i) => {
        const size = level.spacing * view.zoom;
        return (
          <g key={level.spacing} data-grid-spacing={level.spacing} opacity={level.opacity}>
            <defs>
              <pattern
                id={`wb-grid-${i}`}
                width={size}
                height={size}
                x={(-view.x * view.zoom) % size}
                y={(-view.y * view.zoom) % size}
                patternUnits="userSpaceOnUse"
              >
                <circle cx={r} cy={r} r={r} fill="#ced4da" className="wb-grid-dot" />
              </pattern>
            </defs>
            <rect x={0} y={0} width="100%" height="100%" fill={`url(#wb-grid-${i})`} />
          </g>
        );
      })}
    </g>
  );
}
// Shared definitions (shadow) for every rendering of a board.
export function WhiteboardDefs() {
  return (
    <defs>
      <filter id="wb-shadow" x="-10%" y="-10%" width="130%" height="140%">
        <feDropShadow dx="0" dy="2" stdDeviation="2.5" floodOpacity="0.16" />
      </filter>
      <g dangerouslySetInnerHTML={{ __html: RACK_DEFS }} />
      <pattern
        id="wb-cover-hatch"
        width="10"
        height="10"
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width="10" height="10" fill="#3b3fd8" />
        <rect width="4" height="10" fill="#4a4ee6" />
      </pattern>
    </defs>
  );
}
// Static board, e.g. embedded in a document.
export function WhiteboardStatic({
  items,
  pages,
  height = 320,
}: {
  items: WhiteboardItem[];
  pages: PageRef[];
  height?: number;
}) {
  const t = useT();
  // Documents, shared pages and the template gallery show boards on the
  // dark canvas too (#399), by the reader's setting.
  const dark = useDarkCanvas();
  // Racks and devices get their size and place from the rack layout, as on
  // the board and in the exports: never from the stored w/h (#477).
  // Collapsed frames show their bar only, as on the board (#455). Mind maps
  // with their lines, folded branches hidden (unless already the board's view).
  items = applyRackLayout(items);
  items = foldView(!items.some(isMindTopic) || items.some(isMindLine) ? items : applyMindLayout(items)).items;
  const map = new Map(items.map((i) => [i.id, i]));
  const box = contentBounds(items, map);
  const pad = 40;
  const view = box
    ? `${box.x - pad} ${box.y - pad} ${box.w + pad * 2} ${box.h + pad * 2}`
    : "0 0 800 400";
  return (
    <BoardColors value={withOwnColors(boardPalette(dark), ownColorSet(items))}>
    <svg
      className={dark ? `wb-static ${DARK_CANVAS_CLASS}` : "wb-static"}
      viewBox={view}
      style={{ height }}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={t("Whiteboard-Vorschau", "Whiteboard preview")}
    >
      <WhiteboardDefs />
      {items
        .filter((i) => i.type === "frame")
        .map((item) => (
          <g key={item.id} className={`wb-${item.type}`}>
            <WhiteboardItemView item={item} items={map} pages={pages} />
          </g>
        ))}
      {items
        .filter((i) => i.type !== "frame")
        .map((item) => (
          <g key={item.id} className={`wb-${item.type}`}>
            <WhiteboardItemView item={item} items={map} pages={pages} />
          </g>
        ))}
    </svg>
    </BoardColors>
  );
}

// An uploaded image on the board: its blurred placeholder in the same box
// until the image has faded in (modules/files/ui/image-placeholder.ts). Images
// from the browser's cache appear at once.
function BoardImage({ src, w, h, fit = "xMidYMid meet" }: { src: string; w: number; h: number; fit?: string }) {
  const entry = usePlaceholder(src);
  const [state, setState] = useState<{ src: string; phase: "loaded" | "instant" | "settled" } | null>(null);
  const mounted = useRef<{ src: string; at: number } | null>(null);
  useSubscription(() => {
    mounted.current = { src, at: performance.now() };
    return () => {
      if (mounted.current?.src === src) mounted.current = null;
    };
  }, [src]);
  useSubscription(() => {
    const timer = state?.src === src && state.phase === "loaded"
      ? setTimeout(() => setState({ src, phase: "settled" }), 340)
      : undefined;
    return () => clearTimeout(timer);
  }, [state, src]);
  const phase = state?.src === src ? state.phase : null;
  const fades = !!placeholderKey(src);
  return (
    <>
      {entry?.url && (!phase || phase === "loaded") && (
        <image href={entry.url} width={w} height={h} preserveAspectRatio={fit} aria-hidden="true" />
      )}
      <image
        href={src}
        width={w}
        height={h}
        preserveAspectRatio={fit}
        className={fades ? `fp-fade${phase ? " is-loaded" : ""}${phase === "instant" ? " fp-instant" : ""}` : undefined}
        onLoad={() => setState({ src, phase: performance.now() - (mounted.current?.at ?? 0) < 60 ? "instant" : "loaded" })}
        onError={() => setState({ src, phase: "settled" })}
      />
    </>
  );
}
