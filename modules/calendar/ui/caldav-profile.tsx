"use client";
// Settings → Kalender & Issues → "Auf iPhone, iPad und Mac": the person
// picks calendar views and gets a configuration profile with a CalDAV
// account for each (modules/calendar/caldav-profile.ts). A section of its own, folded
// (the summary says how many are chosen); inside, one row per view grouped
// by workspace – database, view and space – with a filter once the list is
// long. In the app the profile opens in
// Safari (window.FlowplanApp.openInBrowser), on Apple devices the link
// downloads it, elsewhere a QR code carries it to the phone.
import { calendarError } from "./calendar-error";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, useState } from "react";
import { DeviceMobile, DownloadSimple, MagnifyingGlass } from "@phosphor-icons/react";
import { nativeApp } from "@/modules/ui/native-app";
import { qrModules, qrPath } from "@/modules/shared/qr";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState } from "@/modules/ui/ui/form-primitives";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { useDocsLink } from "./calendar-list";

type Calendar = { pageId: string; viewId: string; page: string; view: string; workspace: string; space?: string; syncing: boolean };
// A filter field once there are more than this many views.
const FILTER_FROM = 8;
const key = (c: Pick<Calendar, "pageId" | "viewId">) => `${c.pageId}|${c.viewId}`;
export { canInstallProfile, installProfile } from "./caldav-profile-install";
import { installProfile } from "./caldav-profile-install";

export function CalDavProfile({ onError }: { onError: (message: string) => void }) {
  const t = useT();
  const [calendars, setCalendars] = useState<Calendar[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const [query, setQuery] = useState("");
  const docs = useDocsLink();
  const load = useCallback((signal: AbortSignal) => api<{ calendars: Calendar[] }>("/api/calendar-profile", undefined, {}, signal), []);
  useAbortableTask(load, {
    onSuccess: (r) => {
      setCalendars(r.calendars);
      // Calendars synced already are chosen to begin with.
      setChosen(new Set(r.calendars.filter((c) => c.syncing).map(key)));
    },
    onError: (e) => onError(calendarError(e)),
  });
  const qr = (() => {
    if (!link) return null;
    try {
      const modules = qrModules(link);
      return { size: modules.length, path: qrPath(modules) };
    } catch {
      return null;
    }
  })();
  if (!calendars) return null;
  const app = nativeApp();
  const create = async () => {
    setBusy(true);
    setLink("");
    try {
      setLink((await installProfile(calendars.filter((c) => chosen.has(key(c))).map(({ pageId, viewId }) => ({ pageId, viewId })))) || "");
    } catch (e) {
      onError(calendarError(e instanceof Error ? e : undefined));
    }
    setBusy(false);
  };
  const toggle = (calendar: Calendar, on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(key(calendar));
      else next.delete(key(calendar));
      return next;
    });
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle ? calendars.filter((c) => [c.page, c.view, c.space, c.workspace].some((v) => v?.toLocaleLowerCase().includes(needle))) : calendars;
  const workspaces = [...new Set(calendars.map((c) => c.workspace))];
  const groups = workspaces.map((w) => ({ workspace: w, items: shown.filter((c) => c.workspace === w) })).filter((g) => g.items.length);
  return (
    <SettingGroup
      id="caldav-profile"
      title={t("Auf iPhone, iPad und Mac", "On iPhone, iPad and Mac")}
      description={
        <>
          {t("Kalenderansichten als CalDAV-Konten in Apple Kalender, mit einem Konfigurationsprofil.", "Calendar views as CalDAV accounts in Apple Calendar, with a configuration profile.")}{" "}
          <a href={docs("views", "kalender-abonnieren", "subscribe-to-a-calendar")} target="_blank" rel="noopener noreferrer">
            {t("Mehr dazu", "Learn more")}
          </a>
        </>
      }
    >
      {!calendars.length ? (
        <div className="setting-row wide">
          <EmptyState icon={<DeviceMobile size={20} />} title={t("Keine Kalenderansicht", "No calendar view")}>
            {t("Erstelle in einer Datenbank eine Kalenderansicht, um sie hier einzurichten.", "Create a calendar view in a database to set it up here.")}
          </EmptyState>
        </div>
      ) : (
        <div className="setting-row wide">
          <details>
            <summary className="cursor-pointer font-medium wrap-anywhere [[open]>&]:mb-3">
              {t("Kalenderansichten wählen", "Choose calendar views")} <span className="muted">({t(`${chosen.size} gewählt`, `${chosen.size} chosen`)})</span>
            </summary>
            <div className="setting-control min-w-0 display-grid justify-items-start gap-3">
              {calendars.length > FILTER_FROM && (
                <div className="flex w-80 max-w-full items-center gap-1.5 rounded-md border border-border px-2 text-muted-foreground">
                  <MagnifyingGlass size={14} aria-hidden />
                  <input
                    type="search"
                    className="min-w-0 flex-1 border-0 bg-transparent py-1.5 px-0"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t("Filtern …", "Filter …")}
                    aria-label={t("Kalenderansichten filtern", "Filter calendar views")}
                  />
                </div>
              )}
              {!groups.length && <p className="muted small">{t("Keine Ansicht passt.", "No view matches.")}</p>}
              {groups.map((g) => (
                <fieldset key={g.workspace} className="m-0 display-grid w-full min-w-0 gap-0.5 border-0 p-0">
                  <legend className={workspaces.length > 1 ? "mb-1 p-0 text-xs font-semibold text-muted-foreground" : "sr-only"}>{g.workspace || t("Arbeitsbereich", "Workspace")}</legend>
                  {g.items.map((c) => (
                    // A row, not the global label's column with its gap below.
                    <label key={key(c)} className="mb-0 flex min-w-0 flex-row items-start gap-2.5 rounded-(--radius-sm) px-1 py-1.5 text-md hover:bg-hover">
                      <input type="checkbox" className="mt-0.5 flex-none" checked={chosen.has(key(c))} onChange={(e) => toggle(c, e.target.checked)} />
                      <span className="display-grid min-w-0 wrap-anywhere">
                        <span>{c.page || t("Ohne Titel", "Untitled")}</span>
                        <small className="muted text-xs">{[c.view, c.space].filter(Boolean).join(" · ")}</small>
                      </span>
                    </label>
                  ))}
                </fieldset>
              ))}
              <button type="button" className="button primary" disabled={busy || !chosen.size} onClick={create}>
                <DownloadSimple size={15} /> {app ? t("In Apple Kalender einrichten", "Set up in Apple Calendar") : t("Profil laden", "Download profile")}
              </button>
              <p className="muted small">
                {t(
                  "Danach in den Einstellungen des Geräts unter „Profil geladen“ installieren. Jedes Profil bekommt eigene Zugänge; „Zugang beenden“ im Abo-Dialog eines Kalenders beendet sie alle. Android: DAVx⁵ mit den Zugangsdaten aus diesem Dialog.",
                  "Then install it in the device's Settings under “Profile Downloaded”. Each profile gets accesses of its own; “End access” in a calendar's subscribe dialog ends them all. Android: DAVx⁵ with the credentials from that dialog.",
                )}
              </p>
              {link && (
                <div className="flex flex-wrap items-center gap-4" role="status">
                  {qr && (
                    <svg className="totp-qr w-fixed-200 h-fixed-200 max-w-full" role="img" aria-label={t("QR-Code für das Profil", "QR code for the profile")} viewBox={`-4 -4 ${qr.size + 8} ${qr.size + 8}`} shapeRendering="crispEdges">
                      <rect x={-4} y={-4} width={qr.size + 8} height={qr.size + 8} className="fill-white" />
                      <path d={qr.path} className="fill-black" />
                    </svg>
                  )}
                  <p className="muted small m-0 flex-[1_1_12.5rem]">
                    {t(
                      "Mit der Kamera des iPhones oder iPads scannen und in Safari öffnen. Der Link gilt zehn Minuten und nur einmal.",
                      "Scan with the camera of the iPhone or iPad and open it in Safari. The link works for ten minutes and only once.",
                    )}{" "}
                    <a href={link}>{t("Auf diesem Gerät laden", "Download on this device")}</a>
                  </p>
                </div>
              )}
            </div>
          </details>
        </div>
      )}
    </SettingGroup>
  );
}
