// How a presentation on a display stays alive (#1479), for the remote and for
// the bar that is left of it: the server ends it two minutes after the last
// word of its presenter (PRESENTER_MS, lib/displays/store.ts).
import { ApiError } from "../ui";

export const ALIVE_MS = 25_000;
export const isEnded = (e: unknown) => e instanceof ApiError && (e.status === 410 || e.status === 404);
