import type { Awaitable, LookupPass } from "@/modules/shared/resolve-ahead";
// A whiteboard as a self-contained SVG, for the Markdown export (#34). It
// draws what modules/whiteboards/ui/render.tsx draws, cropped like "Export as
// SVG" in the board (content bounds, 40 px padding), without anything of the
// interface. Texts use foreignObject with inline styles, which browsers,
// Forgejo, GitHub and GitLab show when the file is opened. Covered items stay
// covered; comment pins are left out (they belong to the conversation, not
// the drawing).
import { pressureOutline } from "./whiteboard-tools";
import { safeImageSource, type WhiteboardItem } from "./whiteboard-model";
import { connectorGeometry, connectorLabelBox, contentBounds, shapePath } from "./whiteboard-geometry";
// Diagrams: library shapes, connector ends, timelines.
import { cleanDiagramFields, publicTimeline } from "./whiteboard-diagram-model";
import { connectorEnds, markerSvg } from "./whiteboard-connector-markers";
import { libraryShapeSvg } from "./whiteboard-shapes-library";
import { timelineSvg } from "./whiteboard-timeline";
import { hasRichText, richTextHtml } from "./whiteboard-richtext";
import { boardFontFamily, coverHeight, stickyCover } from "./whiteboard-text-style";
import { boardFlowletLabel, isBoardFlowlet } from "@/modules/shared/flowlet-surfaces";
import { boardEmbed, withValidExtras } from "./whiteboard-embeds";
import { cellFill, cellParts, isHeadCell, tableGrid } from "./whiteboard-tables";
import { itemTags, tagColor } from "./whiteboard-tags";
// Racks, devices and cables (#90).
import { applyRackLayout, cableStyle, cleanRackFields, isCable } from "./whiteboard-rack";
import { RACK_DEFS, deviceSvg, rackContext, rackSvg } from "./whiteboard-rack-svg";
// Pen opacity, highlighter and collapsed frames (#455).
import { strokeLook } from "./whiteboard-pen";
import { foldView, isCollapsed } from "./whiteboard-collapse";
// Mind maps: topics laid out, folded branches hidden, lines drawn.
import { applyMindLayout, isMindLine, isMindTopic } from "./whiteboard-mindmap";
// Text that fits its element (#1017): the size shown in "shrink".
import { hasTextFit, shownFontSize, textFitOf } from "./whiteboard-text-fit";
// Cards drawn as map pins (#1071).
import { cardStyleOf, pinSvg } from "./whiteboard-pins";

export type WhiteboardSvgContext = {
  // A file or image source as used in the export (relative path, https URL),
  // or null to leave the image out.
  image: (src: string) => string | null;
  page: (pageId: string) => { title: string; kind: string; icon?: string | null } | null;
  record: (pageId: string, rowId: string) => { title: string; database: string; icon?: string | null; color?: string } | null;
  label: (de: string, en: string) => string;
};

export function prepareBoardSvg(context: Awaitable<Omit<WhiteboardSvgContext, "label">> & Pick<WhiteboardSvgContext, "label">) {
  return (pass: LookupPass): WhiteboardSvgContext => ({
    image: pass.read(context.image),
    page: pass.read(context.page),
    record: pass.read(context.record),
    label: pass.sync(context.label),
  });
}
const PAD = 40;
const attr = (value: string | number) =>
  String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const text = (value: string) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
// Only plain colours from the board's palette reach an attribute.
const color = (value: string | undefined, fallback: string) =>
  value && /^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d.,\s%]+\))$/i.test(value) ? value : fallback;
// Cell text with its web addresses as links (#455).
const cellHtml = (value: string) =>
  cellParts(value)
    .map((part) => (part.href ? `<a href="${attr(part.href)}">${text(part.text)}</a>` : text(part.text)))
    .join("");
const num = (value: number | undefined, fallback = 0) => (value !== undefined && Number.isFinite(value) ? value : fallback);

const STYLE =
  ".wb-text{width:100%;height:100%;display:flex;flex-direction:column;overflow:hidden;white-space:pre-wrap;word-break:break-word;line-height:1.3;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;box-sizing:border-box}" +
  // Text that grows or shrinks to fit (#1017) is never cut by another font.
  ".wb-text[data-fit=grow],.wb-text[data-fit=shrink]{overflow:visible}" +
  ".wb-frame-title{font:600 14px system-ui,sans-serif;color:#495057;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
  ".wb-card-body{display:flex;flex-direction:column;justify-content:center;height:100%;font:14px system-ui,sans-serif;color:#1f2937;overflow:hidden}" +
  ".wb-card-body small{color:#868e96;font-size:12px}" +
  ".wb-connector-label{display:flex;align-items:center;justify-content:center;height:100%;font:13px system-ui,sans-serif;color:#1f2937}.wb-connector-label span{background:#fff;padding:0 4px;border-radius:4px}" +
  // A connector's label (#1053): one pill around all its lines.
  ".wb-connector-label .wb-connector-pill{display:inline-block;box-sizing:border-box;max-width:100%;padding:2px 4px;line-height:1.3;text-align:center;white-space:pre-wrap;overflow-wrap:anywhere}" +
  ".wb-table-grid{display:grid;width:100%;height:100%;font-family:system-ui,sans-serif;color:#1f2937}" +
  ".wb-cell{border:1px solid #dee2e6;padding:4px 6px;overflow:hidden;white-space:pre-wrap}.wb-cell.head{font-weight:600;background:#f1f3f5}.wb-cell a{color:#1c7ed6}" +
  ".wb-emoji-glyph{display:flex;align-items:center;justify-content:center;height:100%}" +
  ".wb-frame-folded{display:flex;align-items:center;height:100%;padding:0 12px;font:12px system-ui,sans-serif;color:#868e96}";

function html(width: number, height: number, inner: string, x = 0, y = 0) {
  return `<foreignObject x="${x}" y="${y}" width="${Math.max(1, width)}" height="${Math.max(1, height)}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%">${inner}</div></foreignObject>`;
}
const ALIGN = new Set(["left", "center", "right", "justify"]);
// Mentions in texts show their page's or record's own icon (#1086), from
// the export's lookups: only what the reader may read.
const richOptions = (ctx?: WhiteboardSvgContext) =>
  ctx
    ? {
        mentionIcon: (m: { pageId: string; rowId?: string }) => (m.rowId ? ctx.record(m.pageId, m.rowId)?.icon : ctx.page(m.pageId)?.icon),
        image: ctx.image,
      }
    : {};
function textBox(item: WhiteboardItem, padding = 10, align?: string, top = 0, ctx?: WhiteboardSvgContext) {
  const family = boardFontFamily(item);
  const style = [
    `padding:${padding}px`,
    `font-size:${shownFontSize({ ...item, fontSize: num(item.fontSize, 16) })}px`,
    `font-weight:${item.bold ? 700 : 400}`,
    `text-align:${[align, item.align].find((a) => a && ALIGN.has(a)) || "center"}`,
    `color:${color(item.textColor, "#1f2937")}`,
    `justify-content:${item.type === "text" ? "flex-start" : "center"}`,
    ...(item.italic ? ["font-style:italic"] : []),
    ...(item.underline ? ["text-decoration:underline"] : []),
    ...(family ? [`font-family:${family}`] : []),
  ].join(";");
  const body = hasRichText(item.text) ? `<div style="white-space:normal">${richTextHtml(item.text || "", richOptions(ctx))}</div>` : text(item.text || "");
  const fit = hasTextFit(item) && textFitOf(item) !== "fixed" ? ` data-fit="${textFitOf(item)}"` : "";
  return html(item.w, Math.max(1, item.h - top), `<div class="wb-text"${fit} style="${attr(style)}">${body}</div>`, 0, top);
}
// Tags of a note as chips along its bottom edge.
function tagChips(item: WhiteboardItem) {
  const tags = itemTags(item);
  if (!tags.length) return "";
  const chips = tags
    .map((tag) => {
      const [bg, fg] = tagColor(tag);
      return `<span style="background:${bg};color:${fg};border-radius:9px;padding:1px 7px;font:600 11px system-ui,sans-serif;white-space:nowrap">${text(tag)}</span>`;
    })
    .join("");
  return html(item.w - 12, 24, `<div style="display:flex;gap:4px;overflow:hidden">${chips}</div>`, 6, item.h - 28);
}

// Planning poker: the value taken over, as in render.tsx.
function estimateTag(item: WhiteboardItem) {
  if (!item.estimate) return "";
  const value = String(item.estimate).slice(0, 12),
    w = 14 + value.length * 9;
  return `<g transform="translate(${item.w - w - 6} 6)"><rect width="${w}" height="22" rx="11" fill="#1f2937"/><text x="${w / 2}" y="15.5" text-anchor="middle" font-family="system-ui,sans-serif" font-size="13" font-weight="600" fill="#ffffff">${text(value)}</text></g>`;
}
function renderItem(item: WhiteboardItem, items: Map<string, WhiteboardItem>, ctx: WhiteboardSvgContext): string {
  if (item.type === "rack" && !item.covered) return `<g transform="translate(${item.x} ${item.y})">${rackSvg(item, rackContext(items), ctx.label)}</g>`;
  if (item.type === "device" && !item.covered) return `<g transform="translate(${item.x} ${item.y})">${deviceSvg(item, items, rackContext(items), ctx.label)}</g>`;
  const transform = `translate(${item.x} ${item.y})${item.rotation ? ` rotate(${num(item.rotation)} ${item.w / 2} ${item.h / 2})` : ""}`;
  const g = (inner: string) => `<g transform="${transform}">${inner}</g>`;
  if (item.covered && !["frame", "connector", "comment"].includes(item.type))
    return g(
      `<rect width="${item.w}" height="${item.h}" rx="10" fill="url(#wb-cover-hatch)"/><text x="${item.w / 2}" y="${item.h / 2}" text-anchor="middle" dominant-baseline="middle" font-family="system-ui,sans-serif" font-size="${Math.max(12, Math.min(22, Math.min(item.w, item.h) / 6))}" fill="#ffffff">${text(ctx.label("Verdeckt", "Hidden"))}</text>`,
    );
  switch (item.type) {
    case "sticky": {
      // A cover picture across the top (#1084), the text below it.
      const cover = stickyCover(item),
        top = coverHeight(item);
      const href = cover ? ctx.image(cover) : null;
      const picture = href && top ? `<svg width="${item.w}" height="${top}" overflow="hidden"><image href="${attr(href)}" width="${item.w}" height="${top}" preserveAspectRatio="xMidYMid slice"/></svg>` : "";
      return g(`<rect width="${item.w}" height="${item.h}" rx="4" fill="${attr(color(item.fill, "#fff6b6"))}" filter="url(#wb-shadow)"/>${picture}${textBox(item, 10, undefined, top, ctx)}${tagChips(item)}${estimateTag(item)}`);
    }
    case "text":
      return g(textBox(item, 2, item.align && ALIGN.has(item.align) ? item.align : "left", 0, ctx));
    case "shape": {
      const drawn = libraryShapeSvg(item);
      if (drawn) return g(drawn);
      return g(
        `<path d="${shapePath(item.shape, item.w, item.h)}" fill="${attr(color(item.fill, "#ffffff"))}" stroke="${attr(color(item.stroke, "#1f2937"))}" stroke-width="${num(item.strokeWidth, 2)}"${item.dashed ? ' stroke-dasharray="8 6"' : ""}/>${textBox(item, 10, undefined, 0, ctx)}`,
      );
    }
    case "timeline":
      return item.timeline ? g(timelineSvg(item, publicTimeline(item.timeline)!, { today: new Date().toISOString().slice(0, 10), weekLabel: ctx.label("KW", "W") })) : "";
    case "frame": {
      // A collapsed frame (#455): its bar with the number of hidden elements.
      const folded = isCollapsed(item)
        ? html(item.w, item.h, `<div class="wb-frame-folded">${text(item.collapsed!.length === 1 ? ctx.label("1 Element eingeklappt", "1 element collapsed") : ctx.label(`${item.collapsed!.length} Elemente eingeklappt`, `${item.collapsed!.length} elements collapsed`))}</div>`)
        : "";
      return `<g transform="translate(${item.x} ${item.y})"><rect width="${item.w}" height="${item.h}" fill="${attr(item.fill && item.fill !== "transparent" ? color(item.fill, "#ffffff") : "#ffffff")}" stroke="#ced4da" stroke-width="1" rx="6"/>${folded}${html(item.w, 26, `<div class="wb-frame-title">${text(item.text || ctx.label("Rahmen", "Frame"))}</div>`, 0, -28)}</g>`;
    }
    case "pen": {
      const pts = item.points || [];
      const stroke = attr(color(item.stroke, "#1f2937"));
      // Opacity and highlighter (#455).
      const look = strokeLook(item);
      const extra = `${look.opacity !== undefined ? ` opacity="${look.opacity}"` : ""}${look.highlight ? ' style="mix-blend-mode:multiply"' : ""}`;
      if (item.pressures?.length && item.pressures.length * 2 === pts.length) {
        const points = item.pressures.map((p, i) => ({ x: item.x + pts[i * 2] * item.w, y: item.y + pts[i * 2 + 1] * item.h, p }));
        return `<path d="${pressureOutline(points, num(item.strokeWidth, 3) * 1.6)}" fill="${stroke}" stroke="none"${extra}/>`;
      }
      let d = "";
      for (let i = 0; i + 1 < pts.length; i += 2) d += `${i ? " L" : "M"} ${item.x + pts[i] * item.w} ${item.y + pts[i + 1] * item.h}`;
      return d ? `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${num(item.strokeWidth, 3)}" stroke-linecap="round" stroke-linejoin="round"${extra}/>` : "";
    }
    case "connector": {
      const { a, b, d, endDir, startDir } = connectorGeometry(item, items);
      // Cables are coloured and drawn by their type (modules/whiteboards/whiteboard-rack.ts).
      const cable = item.cable && isCable(item) ? cableStyle(item.cable) : null;
      if (cable)
        return `<g><path d="${d}" fill="none" stroke="${attr(color(cable.color, "#1f2937"))}" stroke-width="${cable.width}"${cable.dash ? ` stroke-dasharray="${cable.dash}"` : ""} stroke-linecap="round" stroke-linejoin="round"/><circle cx="${a.x}" cy="${a.y}" r="2.2" fill="${attr(color(cable.color, "#1f2937"))}"/><circle cx="${b.x}" cy="${b.y}" r="2.2" fill="${attr(color(cable.color, "#1f2937"))}"/>${
          item.cable?.label ? html(120, 18, `<div class="wb-connector-label" style="font-size:10px"><span>${text(item.cable.label)}</span></div>`, (a.x + b.x) / 2 - 60, (a.y + b.y) / 2 - 9) : ""
        }</g>`;
      const stroke = color(item.stroke, "#1f2937"),
        width = num(item.strokeWidth, 2);
      return `<g><path d="${d}" fill="none" stroke="${attr(stroke)}" stroke-width="${width}"${item.dashed ? ' stroke-dasharray="8 6"' : ""} stroke-linecap="round"/>${
        markerSvg(connectorEnds(item).end, b, endDir, width, stroke) + markerSvg(connectorEnds(item).start, a, startDir, width, stroke)
      }${
        item.text
          ? (() => {
              // Centred on the route, as on the board (#1053).
              const box = connectorLabelBox({ a, b, d }, item.text);
              return html(box.w, box.h, `<div class="wb-connector-label"><span class="wb-connector-pill">${text(item.text)}</span></div>`, box.x, box.y);
            })()
          : ""
      }</g>`;
    }
    case "image": {
      const href = safeImageSource(item.src) ? ctx.image(item.src!) : null;
      // Cropped pictures: the whole picture, moved and clipped to the part.
      const crop = item.crop;
      const full = crop ? { w: item.w / crop.w, h: item.h / crop.h } : null;
      return g(
        (item.credit ? `<title>${text(item.credit)}</title>` : "") +
          (href && crop && full
            ? `<svg width="${item.w}" height="${item.h}" overflow="hidden"><image href="${attr(href)}" x="${-crop.x * full.w}" y="${-crop.y * full.h}" width="${full.w}" height="${full.h}" preserveAspectRatio="none"/></svg>`
            : href
              ? `<image href="${attr(href)}" width="${item.w}" height="${item.h}" preserveAspectRatio="xMidYMid meet"/>`
              : `<rect width="${item.w}" height="${item.h}" fill="#f1f3f5"/>`),
      );
    }
    case "embed": {
      // The export never loads players: a card with the provider and link.
      const embed = boardEmbed(item);
      // A Flowlet (#1318): its name, never its frame.
      if (!embed && isBoardFlowlet(item))
        return g(
          `<rect width="${item.w}" height="${item.h}" rx="10" fill="#ffffff" stroke="#dee2e6" stroke-dasharray="6 4"/>` +
            html(
              item.w,
              item.h,
              `<div class="wb-card-body" style="align-items:center;text-align:center;padding:12px;box-sizing:border-box"><strong>${text(boardFlowletLabel(item))}</strong><small>${text(ctx.label("Nur in Flowplan", "Only in Flowplan"))}</small></div>`,
            ),
        );
      if (!embed) return "";
      if (embed.kind === "link") {
        // A link card: title, site and address (its picture stays on the web).
        const preview = item.preview;
        return g(
          `<rect width="${item.w}" height="${item.h}" rx="10" fill="#ffffff" stroke="#dee2e6"/>` +
            html(
              item.w,
              item.h,
              `<div class="wb-card-body" style="padding:12px;box-sizing:border-box"><small>${text(embed.provider)}</small><strong><a href="${attr(embed.url)}" style="color:#1f2937">${text(preview?.title || embed.url)}</a></strong>${preview?.description ? `<span style="font-size:12px;color:#495057">${text(preview.description)}</span>` : ""}</div>`,
            ),
        );
      }
      const link = embed.kind === "player" ? item.url || embed.src : "";
      const title = item.text || (embed.kind === "pdf" ? "PDF" : embed.provider);
      return g(
        `<rect width="${item.w}" height="${item.h}" rx="10" fill="#1f2937"/>` +
          html(
            item.w,
            item.h,
            `<div class="wb-card-body" style="align-items:center;text-align:center;color:#ffffff;padding:12px;box-sizing:border-box"><small style="color:#ced4da">${text(
              embed.kind === "pdf" ? ctx.label("PDF-Dokument", "PDF document") : embed.provider,
            )}</small><strong>${text(title)}</strong>${link ? `<a href="${attr(link)}" style="color:#a5d8ff;font-size:12px;word-break:break-all">${text(link)}</a>` : ""}</div>`,
          ),
      );
    }
    case "card": {
      const page = item.pageId ? ctx.page(item.pageId) : null;
      if (cardStyleOf(item) === "pin") {
        const record = item.rowId && item.pageId ? ctx.record(item.pageId, item.rowId) : null;
        const title = item.rowId
          ? record
            ? record.title || ctx.label("Ohne Titel", "Untitled")
            : ctx.label("Eintrag nicht verfügbar", "Record not available")
          : page?.title || ctx.label("Seite nicht verfügbar", "Page not available");
        return g(pinSvg(item, { title, icon: item.rowId ? record?.icon : page?.icon, color: record?.color, image: ctx.image }));
      }
      const card = (accent: string, small: string, strong: string) =>
        g(
          `<rect width="${item.w}" height="${item.h}" rx="10" fill="#ffffff" stroke="#dee2e6" filter="url(#wb-shadow)"/><rect width="6" height="${item.h}" rx="3" fill="${attr(color(item.fill, accent))}"/>` +
            html(item.w - 20, item.h, `<div class="wb-card-body"><small>${text(small)}</small><strong>${text(strong)}</strong></div>`, 14, 0),
        );
      if (item.rowId) {
        const record = item.pageId ? ctx.record(item.pageId, item.rowId) : null;
        return card("#e0782c", record?.database || page?.title || ctx.label("Datenbank", "Database"), record?.title ?? ctx.label("Eintrag nicht verfügbar", "Record not available"));
      }
      return card(
        "#3b3fd8",
        page?.kind === "database" ? ctx.label("Datenbank", "Database") : page?.kind === "whiteboard" ? "Whiteboard" : ctx.label("Seite", "Page"),
        page?.title || ctx.label("Seite nicht verfügbar", "Page not available"),
      );
    }
    case "table": {
      const { cells, cols } = tableGrid(item);
      const grid = cells
        .flatMap((row, r) =>
          Array.from({ length: cols }, (_, c) => {
            const fill = cellFill(item, r, c);
            return `<div class="wb-cell${isHeadCell(item, r, c) ? " head" : ""}"${fill ? ` style="background:${attr(fill)}"` : ""}>${cellHtml(row[c] || "")}</div>`;
          }),
        )
        .join("");
      return g(
        `<rect width="${item.w}" height="${item.h}" fill="#ffffff" stroke="#adb5bd" rx="4"/>` +
          html(item.w, item.h, `<div class="wb-table-grid" style="grid-template-columns:repeat(${cols},minmax(0,1fr));grid-template-rows:repeat(${cells.length},minmax(0,1fr));font-size:${num(item.fontSize, 14)}px">${grid}</div>`),
      );
    }
    case "emoji":
      // Library icons are drawn by the interface; the export shows a marker.
      if (item.emoji?.startsWith("icon:"))
        return g(`<circle cx="${item.w / 2}" cy="${item.h / 2}" r="${Math.min(item.w, item.h) * 0.4}" fill="none" stroke="${attr(color(item.stroke, "#1f2937"))}" stroke-width="2"/>`);
      return g(html(item.w, item.h, `<div class="wb-emoji-glyph" style="font-size:${Math.min(item.w, item.h) * 0.8}px">${text(item.emoji || "")}</div>`));
    default:
      return "";
  }
}

// Board data comes from clients: every number that ends up in an attribute
// is a finite number, every list a list of them.
const end = (e: WhiteboardItem["from"]) => (e ? { ...e, x: num(e.x), y: num(e.y) } : e);
function clean(raw: WhiteboardItem): WhiteboardItem {
  const item = cleanRackFields(withValidExtras(raw));
  return cleanDiagramFields({
    ...item,
    x: num(item.x),
    y: num(item.y),
    w: Math.max(0, num(item.w)),
    h: Math.max(0, num(item.h)),
    rotation: num(item.rotation),
    fontSize: item.fontSize === undefined ? undefined : num(item.fontSize, 16),
    strokeWidth: item.strokeWidth === undefined ? undefined : num(item.strokeWidth, 2),
    points: Array.isArray(item.points) ? item.points.map((v) => num(v)) : undefined,
    pressures: Array.isArray(item.pressures) ? item.pressures.map((v) => num(v, 0.5)) : undefined,
    cells: Array.isArray(item.cells) ? item.cells.map((row) => (Array.isArray(row) ? row.map((c) => String(c ?? "")) : [])) : undefined,
    from: end(item.from),
    to: end(item.to),
    text: item.text === undefined ? undefined : String(item.text),
  });
}

// The SVG, or null for a board without anything to show.
export function whiteboardSvg(raw: WhiteboardItem[], ctx: WhiteboardSvgContext, title = "") {
  // Collapsed frames show their bar only (as on the board). Mind maps as
  // the board shows them; items from the board's view (a frame's slide)
  // already carry their lines and places.
  const racked = applyRackLayout(raw.map(clean));
  const all = foldView(!racked.some(isMindTopic) || racked.some(isMindLine) ? racked : applyMindLayout(racked)).items;
  const items = all.filter((item) => item.type !== "comment");
  const map = new Map(all.map((item) => [item.id, item]));
  const box = contentBounds(items, map);
  if (!box) return null;
  const x = box.x - PAD,
    y = box.y - PAD,
    w = box.w + PAD * 2,
    h = box.h + PAD * 2;
  const frames = items.filter((i) => i.type === "frame"),
    others = items.filter((i) => i.type !== "frame");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${Math.round(w)}" height="${Math.round(h)}" role="img"${title ? ` aria-label="${attr(title)}"` : ""}>\n` +
    (title ? `<title>${text(title)}</title>\n` : "") +
    `<style>${STYLE}</style>\n` +
    `<defs><filter id="wb-shadow" x="-10%" y="-10%" width="130%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="2.5" flood-opacity="0.16"/></filter>` +
    `<pattern id="wb-cover-hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="10" height="10" fill="#3b3fd8"/><rect width="4" height="10" fill="#4a4ee6"/></pattern>${RACK_DEFS}</defs>\n` +
    // A white sheet, so the drawing stays readable in dark viewers.
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#ffffff"/>\n` +
    [...frames, ...others].map((item) => renderItem(item, map, ctx)).filter(Boolean).join("\n") +
    "\n</svg>\n"
  );
}
