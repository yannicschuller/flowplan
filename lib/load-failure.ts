// What a view says in place of content that did not come
// (components/load-state.tsx): offline and not kept on this device, no
// answer, a server error – or the server's own reason, where trying again
// does not help.
import { classifyError, describeError, type Translate } from "./error-kinds";

export type LoadFailure = {
  offline: boolean;
  headline: string;
  advice?: string;
  // Trying again can help.
  again: boolean;
};

// After this long without an answer a placeholder says that it takes longer.
export const SLOW_LOAD_MS = 8000;

export function loadFailure(error: unknown, deviceOffline: boolean, t: Translate): LoadFailure {
  if (deviceOffline)
    return {
      offline: true,
      headline: t("Offline, auf diesem Gerät nicht gespeichert.", "Offline, not saved on this device."),
      advice: t("Sobald du wieder verbunden bist, lädt es von selbst.", "It loads by itself once you are connected again."),
      again: true,
    };
  const failed = classifyError(error);
  const headline = t("Konnte nicht geladen werden.", "Could not be loaded.");
  if (failed.kind === "offline") return { offline: true, headline, advice: t("Der Server ist gerade nicht erreichbar.", "The server cannot be reached right now."), again: true };
  if (failed.kind === "server") {
    const id = failed.requestId ? ` ${t(`Fehler-ID: ${failed.requestId}`, `Error ID: ${failed.requestId}`)}` : "";
    return { offline: false, headline, advice: t("Auf dem Server ist etwas schiefgelaufen.", "Something went wrong on the server.") + id, again: true };
  }
  const status = (error as { status?: unknown } | null)?.status;
  const said = failed.kind === "unknown" ? failed.detail : (failed.detail ?? describeError(failed, t).title);
  return { offline: false, headline, ...(said ? { advice: said } : {}), again: status !== 403 && status !== 404 };
}
