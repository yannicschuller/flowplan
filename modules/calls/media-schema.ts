// A call member's media as stored and sent, and how long a member who
// stopped sending keepalives still counts as in the call. Moved out of
// modules/calls/store.ts so a leaf (the guests' extra participants) can
// read a guest's media without importing the whole call store.
import { z } from "zod";

export { STALE_MS } from "@/modules/shared/call-stale";

const streamId = z.string().regex(/^[A-Za-z0-9{}_-]{1,100}$/);
export const mediaSchema = z.object({
  mic: z.boolean(),
  cam: z.boolean(),
  screen: z.boolean(),
  screenAudio: z.boolean().optional(),
  blur: z.boolean().optional(),
  pointers: z.boolean().optional(),
  // This device recognises its person's speech for captions (#1481).
  speech: z.boolean().optional(),
  camStream: streamId.optional(),
  screenStream: streamId.optional(),
});
