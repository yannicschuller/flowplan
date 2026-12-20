"use client";
// Settings → Kalender & Issues → "Auf iPhone, iPad und Mac": the person
// picks calendar views and gets a configuration profile with a CalDAV
// account for each (lib/caldav-profile.ts). A section of its own, folded
// (the summary says how many are chosen); inside, one row per view grouped
// by workspace – database, view and space – with a filter once the list is
// long. In the app the profile opens in
// Safari (window.FlowplanApp.openInBrowser), on Apple devices the link
// downloads it, elsewhere a QR code carries it to the phone.
import { useEffect, useMemo, useState } from "react";
import { DeviceMobile, DownloadSimple, MagnifyingGlass } from "@phosphor-icons/react";
import { nativeApp } from "@/lib/native-app";
import { qrModules, qrPath } from "@/lib/qr";
import { EmptyState, SettingGroup } from "./settings-ui";
import { useT } from "./i18n";
import { api } from "./ui";
import { useDocsLink } from "./calendar-connections";

type Calendar = { pageId: string; viewId: string; page: string; view: string; workspace: string; space?: string; syncing: boolean };
// A filter field once there are more than this many views.
const FILTER_FROM = 8;
const key = (c: Pick<Calendar, "pageId" | "viewId">) => `${c.pageId}|${c.viewId}`;
const appleDevice = () =>
  typeof navigator !== "undefined" && (/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
// Whether this device can take the profile directly (the app, Safari, a Mac).
export const canInstallProfile = () => !!nativeApp()?.openInBrowser || appleDevice();

// A profile link for these calendars, opened where it installs; the link
// itself when this device cannot install it (shown as QR code).
export async function installProfile(calendars: Pick<Calendar, "pageId" | "viewId">[]) {
  const { url } = await api<{ url: string }>("/api/calendar-profile", { calendars });
  const app = nativeApp();
  // Profiles install from Safari only, not from the app's web view.
  if (app?.openInBrowser) app.openInBrowser(url);
  else if (appleDevice()) location.assign(url);
  else return url;
  return null;
}

export function CalDavProfile({ onError }: { onError: (message: string) => void }) {
  const t = useT();
  const [calendars, setCalendars] = useState<Calendar[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const [query, setQuery] = useState("");
  const docs = useDocsLink();
  useEffect(() => {
    void api<{ calendars: Calendar[] }>("/api/calendar-profile")
      .then((r) => {
        setCalendars(r.calendars);
        // Calendars synced already are chosen to begin with.
        setChosen(new Set(r.calendars.filter((c) => c.syncing).map(key)));
      })
      .catch(() => setCalendars(null));
  }, []);
  const qr = useMemo(() => {
    if (!link) return null;
    try {
      const modules = qrModules(link);
      return { size: modules.length, path: qrPath(modules) };
    } catch {
      return null;
    }
  }, [link]);
  if (!calendars) return null;
  const app = nativeApp();
  const create = async () => {
    setBusy(true);
    setLink("");
    try {
      setLink((await installProfile(calendars.filter((c) => chosen.has(key(c))).map(({ pageId, viewId }) => ({ pageId, viewId })))) || "");
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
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
          <details className="caldav-profile-details">
            <summary>
              {t("Kalenderansichten wählen", "Choose calendar views")} <span className="muted">({t(`${chosen.size} gewählt`, `${chosen.size} chosen`)})</span>
            </summary>
            <div className="setting-control caldav-profile">
              {calendars.length > FILTER_FROM && (
                <div className="caldav-profile-filter">
                  <MagnifyingGlass size={14} aria-hidden />
                  <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Filtern …", "Filter …")} aria-label={t("Kalenderansichten filtern", "Filter calendar views")} />
                </div>
              )}
              {!groups.length && <p className="muted small">{t("Keine Ansicht passt.", "No view matches.")}</p>}
              {groups.map((g) => (
                <fieldset key={g.workspace}>
                  <legend className={workspaces.length > 1 ? "caldav-profile-workspace" : "sr-only"}>{g.workspace || t("Arbeitsbereich", "Workspace")}</legend>
                  {g.items.map((c) => (
                    <label key={key(c)} className="caldav-profile-row">
                      <input type="checkbox" checked={chosen.has(key(c))} onChange={(e) => toggle(c, e.target.checked)} />
                      <span className="caldav-profile-name">
                        <span>{c.page || t("Ohne Titel", "Untitled")}</span>
                        <small className="muted">{[c.view, c.space].filter(Boolean).join(" · ")}</small>
                      </span>
                    </label>
                  ))}
                </fieldset>
              ))}
              <button type="button" className="button primary" disabled={busy || !chosen.size} onClick={() => void create()}>
                <DownloadSimple size={15} /> {app ? t("In Apple Kalender einrichten", "Set up in Apple Calendar") : t("Profil laden", "Download profile")}
              </button>
              <p className="muted small">
                {t(
                  "Danach in den Einstellungen des Geräts unter „Profil geladen“ installieren. Jedes Profil bekommt eigene Zugänge; „Zugang beenden“ im Abo-Dialog eines Kalenders beendet sie alle. Android: DAVx⁵ mit den Zugangsdaten aus diesem Dialog.",
                  "Then install it in the device's Settings under “Profile Downloaded”. Each profile gets accesses of its own; “End access” in a calendar's subscribe dialog ends them all. Android: DAVx⁵ with the credentials from that dialog.",
                )}
              </p>
              {link && (
                <div className="caldav-profile-link" role="status">
                  {qr && (
                    <svg className="totp-qr" role="img" aria-label={t("QR-Code für das Profil", "QR code for the profile")} viewBox={`-4 -4 ${qr.size + 8} ${qr.size + 8}`} shapeRendering="crispEdges">
                      <rect x={-4} y={-4} width={qr.size + 8} height={qr.size + 8} fill="#fff" />
                      <path d={qr.path} fill="#000" />
                    </svg>
                  )}
                  <p className="muted small">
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
