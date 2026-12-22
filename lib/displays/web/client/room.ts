// The room (docs/specs/displays.md §4): its state, the booking that runs,
// what comes today, and the buttons. The page changes nothing by itself:
// every press is a request, and the answer brings the new state.
import type { Booking, Room } from "../../types";
import { say, time } from "./clock";
import { shareAddress, shareCode } from "./call";
import { qrCard, qrCode } from "./content";
import { h } from "./dom";
import type { State, View } from "./model";

export type Press = (action: "book" | "checkin" | "extend" | "end", body: Record<string, unknown>) => void;
// `sure`: "End" was pressed once; `busy`: a request is on its way.
export type RoomMode = { busy: boolean; sure: boolean; lost: boolean };

export const roomKey = (state: State, mode: RoomMode, now: number) => JSON.stringify([state.room, state.call, state.share, state.features, state.lang, state.hour12, state.display.kind, mode, Math.floor(now / 60_000)]);

export function roomView(state: State, mode: RoomMode, now: number, press: Press, askEnd: () => void, enter: (booking: string) => void): View {
  const room = state.room!;
  const door = state.display.kind === "door";
  // Without a connection for long nothing here is certain any more (§10).
  if (mode.lost) return { el: h("div", `room lost${door ? " door" : ""}`, h("div", "now", h("div", "room-name", room.name), h("div", "status-line", say("noConnection")))) };
  const current = room.current && room.current.end > now ? room.current : null;
  const next = room.next.filter((b) => b.end > now && (!current || b.id !== current.id));
  const button = (id: string, label: string, act: () => void, className = "") => {
    const el = h("button", className, label);
    el.type = "button";
    el.disabled = mode.busy;
    el.dataset.key = id;
    el.onclick = act;
    return el;
  };
  const buttons: HTMLElement[] = [];
  const share = state.features.screenShare && !door ? state.share : null;
  const waiting = !!current && !!current.checkin && current.checkin.required && !current.checkin.done;
  const join = current && current.join;
  if (current) {
    // Somebody who joins is there: no check-in needed before. Not from outside
    // the door.
    if (!door && join && join.kind === "flowplan" && join.available && state.features.calls) buttons.push(button("join", say("join"), () => enter(current.id), "primary"));
    if (waiting && state.features.checkin) buttons.push(button("checkin", say("checkIn"), () => press("checkin", { booking: current.id }), "primary"));
    if (!waiting) for (const minutes of current.canExtend.slice(0, 3)) buttons.push(button(`extend${minutes}`, say("more", minutes), () => press("extend", { booking: current.id, minutes })));
    if (current.canEnd) buttons.push(button("end", mode.sure ? say("endSure") : say("end"), mode.sure ? () => press("end", { booking: current.id }) : askEnd, mode.sure ? "danger" : ""));
  } else if (room.status === "free" && state.features.book) for (const minutes of room.book.minutes.slice(0, 4)) buttons.push(button(`book${minutes}`, say("minutes", minutes), () => press("book", { minutes }), "primary"));
  const status = current && waiting ? "checkin" : room.status;
  const el = h(
    "div",
    `room ${status}${door ? " door" : ""}`,
    h(
      "div",
      "now",
      h("div", "room-name", room.name),
      h("div", "status-word", h("span", "sign"), say(status)),
      h("div", "status-line", line(room, current, waiting)),
      current && h("div", "booking", !current.private && current.title && h("div", "title", current.title), !current.private && current.organizer && h("div", "organizer", current.organizer), join && h("div", "note", state.call ? say("roomInCall") : joinNote(join))),
      buttons.length > 0 && h("div", "actions", !current && h("div", "label", say("bookNow")), h("div", "buttons", ...buttons)),
    ),
    h(
      "div",
      "later",
      h("div", "label", next.length ? say("next") : say("nothingNext")),
      ...next.slice(0, share ? (room.guestQr.length ? 2 : 3) : door ? 3 : 6).map((b) => h("div", "entry", h("div", "when", `${time(b.start)} – ${time(b.end)}`), h("div", "title", heading(b)), !b.private && b.organizer && h("div", "organizer", b.organizer))),
      share && h("div", "guest-codes", h("div", "code-card", qrCode(share.url) as HTMLElement | null), h("div", "share-how", h("div", "title", say("shareTitle")), h("div", "text", say("shareHow", shareAddress(share))), h("div", "share-code", shareCode(share)))),
      // At the door nobody needs the guests' Wi-Fi yet.
      !door && room.guestQr.length > 0 && h("div", "guest-codes", ...room.guestQr.slice(0, share ? 1 : 2).map((item) => qrCard(item))),
    ),
  );
  return { el };
}
// Why there is no button to join, or nothing.
const joinNote = (join: NonNullable<Booking["join"]>) =>
  join.kind === "external" ? say("elsewhere") : join.reason === "not_started" ? say("callNotStarted") : join.reason === "no_media_server" ? say("callNoServer") : join.reason === "listeners_only" ? say("listensOnly") : "";
const heading = (b: Booking) => (!b.private && b.title) || say("busy");
function line(room: Room, current: Booking | null, waiting: boolean) {
  if (current) return waiting ? say("checkinBy", time(current.checkin!.by)) : say("busyUntil", time(current.end));
  if (room.status !== "free") return room.statusUntil ? say("busyUntil", time(room.statusUntil)) : "";
  return room.statusUntil ? say("freeUntil", time(room.statusUntil)) : say("freeAllDay");
}
