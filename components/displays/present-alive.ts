// How a presentation on a display stays alive (#1479), for the remote and for
// the bar that is left of it: the server ends it two minutes after the last
// word of its presenter (PRESENTER_MS, lib/displays/store.ts).
import type { EndReason } from "@/lib/displays/present-store";
import type { useT } from "../i18n";
import { ApiError } from "../ui";

export const ALIVE_MS = 25_000;
export const isEnded = (e: unknown) => e instanceof ApiError && (e.status === 410 || e.status === 404);
// What happened, where the server knows it (`reason` of its 410).
export function endedText(e: unknown, t: ReturnType<typeof useT>) {
  switch (e instanceof ApiError ? (e.data?.reason as EndReason | undefined) : undefined) {
    case "stopped":
      return t("Du hast diese Präsentation auf einem anderen Gerät oder in einem anderen Fenster beendet.", "You ended this presentation on another device or in another window.");
    case "restarted":
      return t("Diese Präsentation ist beendet, weil du eine neue gestartet hast.", "This presentation has ended because you started a new one.");
    case "taken":
      return t("Jemand anderes präsentiert jetzt auf dem Bildschirm. Deine Präsentation ist beendet.", "Somebody else is presenting on the display now. Your presentation has ended.");
    default:
      return t("Die Präsentation auf dem Bildschirm ist beendet.", "The presentation on the display has ended.");
  }
}
