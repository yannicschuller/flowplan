// The contents of a playlist (docs/specs/displays.md §5) and the tiles of a
// dashboard (§6). A type this page does not know gives null: nothing.
import type { Announcement, BoardBody, CalendarBody, CalendarEvent, Card, DisplayBodies, RoomPlanEntry, TableCell, Tile } from "../../types";
import { qrModules, qrPath } from "../../../qr";
import { block, blocks, color, flow, sizeImages } from "./blocks";
import { chart } from "./charts";
import { addDays, dayMonth, now, say, shortDate, time, today, weekday } from "./clock";
import { fit, h, svg } from "./dom";
import { picture } from "./media";
import type { Content, View } from "./model";

export function contentView(content: Content): View | null {
  const body = content.body as any;
  if (!body) return null;
  switch (content.type) {
    case "dashboard":
      return dashboard(body);
    case "board":
      return paged(chunks((body as BoardBody).columns || [], perScreen(5, 2)), (part) => boardColumns(part), "board-pages");
    case "calendar":
      return single(calendar(body), fitDays);
    case "announcements":
      return paged((body as DisplayBodies["announcements"]).items || [], announcement, "news", fitNews);
    case "roomPlan":
      return paged(chunks((body as DisplayBodies["roomPlan"]).rooms || [], perScreen(9, 6)), (part) => h("div", "rooms", ...part.map(roomCard)), "rooms-pages");
    case "welcome":
      return single(welcome(body), (el) => sizeImages(el, el.clientWidth * 0.4, el.clientHeight * 0.4));
    case "qr":
      return paged(chunks((body as DisplayBodies["qr"]).items || [], perScreen(3, 2)), (part) => h("div", "codes", ...part.map((item) => qrCard(item))), "qr-pages");
    case "page":
      return body.blocks && body.blocks.length ? flow(body.blocks) : null;
    case "picture": {
      const image = picture(body.imageUrl, window.innerWidth, "fill");
      return image && single(h("div", "picture", image));
    }
    default:
      return null;
  }
}

const landscape = () => window.innerWidth >= window.innerHeight;
const perScreen = (wide: number, high: number) => (landscape() ? wide : high);
function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
const single = (el: HTMLElement, layout?: (el: HTMLElement) => void): View => ({
  el,
  layout() {
    if (layout) layout(el);
    return 1;
  },
});
// One page of a view at a time in the document, made when it is turned to.
function paged<T>(parts: T[], make: (part: T) => HTMLElement, className: string, layout?: (el: HTMLElement) => void): View | null {
  if (!parts.length) return null;
  const el = h("div", `pages ${className}`);
  const page = (index: number) => {
    while (el.firstChild) el.removeChild(el.firstChild);
    const made = make(parts[index]);
    el.appendChild(made);
    if (layout) layout(made);
    else fitAll(made);
  };
  return { el, layout: () => (page(0), parts.length), page };
}
// What does not fit is counted, not cut.
function fitAll(root: HTMLElement) {
  for (const box of Array.from(root.querySelectorAll<HTMLElement>("[data-fit]"))) {
    const known = Number(box.dataset.fit) || 0;
    const hidden = fit(box) + known;
    const note = box.parentElement && box.parentElement.querySelector<HTMLElement>(".rest");
    if (note) note.textContent = hidden ? say("moreItems", hidden) : "";
  }
}

// ---- Board ----

const card = (c: Card) =>
  h(
    "div",
    "card",
    h("div", "title", c.title),
    ...(c.fields || []).map((f) => h("div", `field ${color(f.color)}`, h("span", "name", f.name), " ", h("span", f.color ? "chip" : "", f.text))),
    (c.due || c.people) && h("div", "foot", c.due && h("span", `due${c.overdue ? " late" : ""}`, dayMonth(c.due)), c.people && h("span", "people", c.people.join(", "))),
  );
const boardColumns = (columns: BoardBody["columns"]) =>
  h(
    "div",
    "board",
    ...columns.map((c) => {
      const cards = h("div", "cards", ...(c.cards || []).map(card));
      cards.dataset.fit = String(Math.max(0, c.count - (c.cards || []).length));
      return h("section", `column ${color(c.color)}`, h("header", "", h("span", "dot"), h("span", "name", c.name), h("span", "count", c.count)), cards, h("div", "rest"));
    }),
  );

// ---- Calendar ----

function calendar({ from, days, events }: CalendarBody) {
  const el = h("div", "calendar");
  const current = today();
  for (let i = 0; i < Math.min(14, days); i++) {
    const day = addDays(from, i);
    // Over several days: on each of them.
    const own = (events || []).filter((e) => e.day <= day && e.endDay >= day);
    const list = h("div", "events", ...own.map((e) => calendarEvent(e, day)));
    list.dataset.fit = "0";
    el.appendChild(h("section", `day${day === current ? " today" : ""}`, h("header", "", h("span", "weekday", day === current ? say("today") : weekday(day)), h("span", "date", dayMonth(day))), list, h("div", "rest")));
  }
  return el;
}
const calendarEvent = (e: CalendarEvent, day: string) =>
  h("div", `event ${color(e.color)}${e.end !== null && e.end < now() ? " past" : ""}`, e.start !== null && e.day === day && h("span", "time", time(e.start)), h("span", "title", e.title), e.location && h("span", "place", e.location));
const fitDays = (el: HTMLElement) => fitAll(el);

// ---- Announcements ----

function announcement(a: Announcement) {
  const image = picture(a.imageUrl, window.innerWidth / 2, "fill");
  const text = h("div", "blocks", ...blocks(a.blocks));
  return h("article", `announcement${image ? " with-image" : ""}`, image && h("div", "side", image), h("div", "main", h("div", "h h1", a.title), text, h("div", "by", [a.author, shortDate(a.at)].filter(Boolean).join(" · "))));
}
function fitNews(el: HTMLElement) {
  const text = el.querySelector<HTMLElement>(".blocks")!;
  sizeImages(text, text.clientWidth, text.clientHeight * 0.6);
  fit(text);
}

// ---- Room plan, welcome, QR codes ----

const untilText = (status: string, until: number | null) => (status === "free" ? (until ? say("freeUntil", time(until)) : say("free")) : until ? say("busyUntil", time(until)) : say("busy"));
const roomCard = (room: RoomPlanEntry) =>
  h("div", `room-card ${room.status}`, h("div", "name", room.name), room.capacity ? h("div", "seats", say("seats", room.capacity)) : null, h("div", "status", h("span", "sign"), room.status === "checkin" ? say("checkin") : untilText(room.status, room.statusUntil)), room.label && h("div", "what", room.label));

function welcome(body: DisplayBodies["welcome"]) {
  const image = picture(body.imageUrl, window.innerWidth / 2, "fill");
  return h(
    "div",
    `welcome${image ? " with-image" : ""}`,
    image && h("div", "side", image),
    h("div", "main", h("div", "headline", body.headline), body.guests.length > 0 && h("div", "guests", h("div", "label", say("guests")), ...body.guests.map((guest) => h("div", "guest", guest))), h("div", "blocks", ...blocks(body.text))),
  );
}
// A QR code on white, whatever the theme; null when it is too long for one.
export function qrCode(content: string): Element | null {
  try {
    const modules = qrModules(content);
    const size = modules.length + 8;
    return h("div", "qr", svg("svg", { viewBox: `0 0 ${size} ${size}`, role: "img", "aria-label": "QR code" }, svg("path", { d: qrPath(modules), transform: "translate(4 4)", "shape-rendering": "crispEdges" })));
  } catch {
    return null;
  }
}
export const qrCard = (item: { title: string; text: string; qr: string }) => h("div", "code-card", qrCode(item.qr) as HTMLElement | null, h("div", "title", item.title), item.text && h("div", "text", item.text));

// ---- Dashboard ----

const WIDTH: Record<string, number> = { small: 1, medium: 2, large: 3, full: 4 };
function tile(t: Tile): HTMLElement | null {
  const data = t as any;
  switch (t.type) {
    case "number":
      return h("div", "number", h("div", "value", t.text), h("div", "under", typeof t.progress === "number" && progress(t.progress), t.caption && h("div", "caption", t.caption)));
    case "chart":
      return chart(data);
    case "table":
      return table(data);
    case "board":
      return h("div", "in-tile", boardColumns((data.columns || []).slice(0, 5)));
    case "calendar":
      return h("div", "in-tile", calendar(data));
    case "text": {
      const list = h("div", "blocks", ...(t.blocks || []).map(block).filter((el): el is HTMLElement => !!el));
      return list;
    }
    default:
      return null;
  }
}
function progress(share: number) {
  const bar = h("div", "bar");
  bar.style.width = `${Math.max(0, Math.min(1, share)) * 100}%`;
  return h("div", "progress", bar);
}
function table(t: { columns: { name: string; align: string }[]; rows: { cells: TableCell[] }[]; more: number }) {
  const cell = (c: TableCell, i: number) => h("div", `cell${t.columns[i] && t.columns[i].align === "end" ? " end" : ""} ${color(c.color)}`, c.done !== undefined ? h("span", `box${c.done ? " on" : ""}`) : c.color ? h("span", "chip", c.text) : c.text);
  const rows = h("div", "body", ...t.rows.map((row) => h("div", "tr", ...row.cells.map(cell))));
  rows.dataset.fit = String(t.more || 0);
  return h("div", `grid-table n${Math.min(8, t.columns.length)}`, h("div", "tr head", ...t.columns.map((c) => h("div", `cell${c.align === "end" ? " end" : ""}`, c.name))), rows, h("div", "rest"));
}
// Tiles in order, wrapping after four columns (two on a high screen); as
// many rows as are readable at once, the rest on further pages. Tiles that
// may not be shown or that this page does not know leave no hole.
function dashboard({ tiles }: { tiles: Tile[] }): View | null {
  const columns = landscape() ? 4 : 2,
    rows = landscape() ? 2 : 4;
  const lines: { el: HTMLElement; width: number }[][] = [];
  let used = columns;
  for (const t of tiles || []) {
    const inner = tile(t);
    if (!inner) continue;
    const width = Math.min(columns, WIDTH[t.size] || 2);
    if (used + width > columns) {
      lines.push([]);
      used = 0;
    }
    used += width;
    lines[lines.length - 1].push({ el: h("section", `tile ${t.type} w${width}`, t.title && h("header", "", t.title), inner), width });
  }
  return paged(
    chunks(lines, rows),
    (part) =>
      h(
        "div",
        `dashboard r${part.length}`,
        ...part.map((cells) => {
          // The last tile of a line that is not full takes the rest.
          const line = h("div", "tiles", ...cells.map((c) => c.el));
          const free = columns - cells.reduce((sum, c) => sum + c.width, 0);
          if (free > 0) cells[cells.length - 1].el.classList.add("grow");
          return line;
        }),
      ),
    "dashboard-pages",
    (made) => {
      for (const text of Array.from(made.querySelectorAll<HTMLElement>(".tile > .blocks"))) {
        sizeImages(text, text.clientWidth, text.clientHeight * 0.8);
        fit(text);
      }
      fitAll(made);
    },
  );
}
