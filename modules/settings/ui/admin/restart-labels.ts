// The reasons of a restart (modules/platform/restarts/tracker.ts) as words: the
// Restarts card (monitoring-restarts.tsx, loaded when it comes into view)
// and the monitoring's event list (monitoring.tsx) share them.
type T = (de: string, en: string) => string;

export function reasonLabel(reason: string, t: T) {
  const labels = {
    clean: t("Sauber beendet", "Clean"),
    crash: t("Absturz", "Crash"),
    oom: t("Vermutlich Speicher voll", "Likely out of memory"),
    killed: t("Ohne Spur beendet", "Killed without trace"),
  };
  const known = (value: string): value is keyof typeof labels => value in labels;
  return (known(reason) && labels[reason]) || reason;
}
export const restartTitle = (reason: string, t: T) => t(`Unerwarteter Neustart: ${reasonLabel(reason, t)}`, `Unexpected restart: ${reasonLabel(reason, t)}`);
