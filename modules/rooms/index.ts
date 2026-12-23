// What the displays (modules/displays/) use of the rooms (docs/specs/displays.md
// §4 and §5). The rest of modules/rooms/: store (tables, lock, signal), sync
// (bookings follow their event), privacy, state (this), book (members),
// admin, notify, round.
export { roomState, roomPlan, roomAction, type RoomAction } from "./state";
export { onRoomChange } from "./store";
export type { Room, RoomBooking, RoomPlanEntry, RoomStatus } from "./types";
