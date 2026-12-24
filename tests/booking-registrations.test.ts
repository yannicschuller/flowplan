// What the booking pages register with the meetings and the workflows below
// them (modules/appointments/registrations.ts). Without it asking throws an
// error that names the file: a visitor who is not told, or a workflow that
// misses its bookings, must not pass unseen.
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { MeetingBookingsNotRegisteredError, meetingBookings, registerMeetingBookings, type MeetingBookings } from "../modules/calls/meeting-bookings";
import { BookingTriggersNotRegisteredError, bookingTriggers, registerBookingTriggers, triggerProblem, type BookingTriggers } from "../modules/workflows/booking-triggers";

const clear = () => {
  Reflect.deleteProperty(globalThis, "flowplanMeetingBookings");
  Reflect.deleteProperty(globalThis, "flowplanBookingTriggers");
};
beforeEach(clear);
afterEach(clear);

test("without a registration a meeting's booking is not taken for none", () => {
  assert.throws(() => meetingBookings(), (error) => error instanceof MeetingBookingsNotRegisteredError && error.message.includes("@/modules/appointments/registrations"));
});

test("without a registration a booking trigger neither runs nor passes its check", async () => {
  assert.throws(() => bookingTriggers(), (error) => error instanceof BookingTriggersNotRegisteredError && error.message.includes("@/modules/appointments/registrations"));
  await assert.rejects(triggerProblem({}, { id: "u" }, "w"), BookingTriggersNotRegisteredError);
});

test("what is registered is what is asked", async () => {
  const nothing = async () => {};
  const bookings: MeetingBookings = { of: async () => null, info: async () => null, moved: nothing, left: nothing, cancelled: nothing, giveReason: nothing };
  registerMeetingBookings(bookings);
  assert.equal(meetingBookings(), bookings);
  const triggers: BookingTriggers = { pages: async () => [{ id: "", name: "", types: [{ id: "t", name: "Talk", questions: [] }] }], fits: async () => true, output: async () => null };
  registerBookingTriggers(triggers);
  assert.equal(bookingTriggers(), triggers);
  assert.equal(await triggerProblem({ types: ["t"] }, { id: "u" }, "w"), null);
  assert.equal(await triggerProblem({ types: ["gone"] }, { id: "u" }, "w"), "unknown_booking_type");
  assert.equal(await triggerProblem({ team: "other" }, { id: "u" }, "w"), "unknown_booking_page");
});
