// What the calls ask of the displays (modules/calls/call-extras-registry.ts):
// the meeting rooms, shared laptops and sent-to displays of a call, and
// whether a call can be sent to one (#1475, #1477, #1518). The displays are
// built on the calls, so they register themselves. Loaded by
// modules/api/data-steps.ts and modules/api/api.ts.
import { registerDisplaysForCalls } from "@/modules/calls/call-extras-registry";
import "./share";
import "./call-rooms";
import { sendDisplays } from "./store";

registerDisplaysForCalls(sendDisplays);
