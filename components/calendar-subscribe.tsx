"use client";
import { CopyButton } from "./confirm-button";
import { useT } from "./i18n";
import { useState } from "react";
import { CalendarPlus } from "@phosphor-icons/react";
import { LoadState } from "./load-state";
import { ListSkeleton } from "./skeleton";
import { Modal, api } from "./ui";
import { useLoad } from "./use-load";
import { confirmDanger } from "./confirm-dialog";
import { canInstallProfile, installProfile } from "./caldav-profile-install";
import { moduleShownIn } from "@/lib/feature-modules";
import { useHiddenModules } from "@/lib/feature-modules-client";

// "Abonnieren": a personal secret link for Apple, Google or Outlook
// calendars (lib/calendar-feed.ts). The link is shown once; a new one
// replaces it, "Abo beenden" stops it.
// Hidden with the calendar block (#836, lib/feature-blocks.ts).
export function CalendarSubscribe(props: { pageId: string; viewId: string }) {
  const hidden = useHiddenModules();
  return moduleShownIn(hidden, "calendar") ? <Subscribe {...props} /> : null;
}

function Subscribe({ pageId, viewId }: { pageId: string; viewId: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="button compact" onClick={() => setOpen(true)}>
        <CalendarPlus size={15} /> {t("Abonnieren", "Subscribe")}
      </button>
      <Modal sheet open={open} onClose={() => setOpen(false)} title={t("Kalender abonnieren", "Subscribe to calendar")}>
        <Subscription pageId={pageId} viewId={viewId} />
      </Modal>
    </>
  );
}

function Subscription({ pageId, viewId }: { pageId: string; viewId: string }) {
  const t = useT();
  const [url, setUrl] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const { data: feed, error, reload, set: setFeed } = useLoad(() => api<{ active: boolean; caldav?: boolean }>(`/api/calendar-feed?page=${pageId}&view=${encodeURIComponent(viewId)}`), { key: `${pageId}:${viewId}` });
  const active = !!feed?.active;
  const act = async (action: "calendar.feed" | "calendar.feed.revoke") => {
    if (
      active &&
      !(action === "calendar.feed"
        ? await confirmDanger(t("Neuen Link erzeugen? Der bisherige gilt dann nicht mehr: Jeder Kalender, der ihn abonniert hat, braucht den neuen.", "Create a new link? The current one stops working: every calendar subscribed to it needs the new one."), t("Neuen Link erzeugen", "Create new link"))
        : await confirmDanger(t("Abo beenden? Kalender, die den Link abonniert haben, bekommen nichts mehr.", "End the subscription? Calendars subscribed to the link get nothing any more."), t("Abo beenden", "End subscription")))
    )
      return;
    setBusy(true);
    setMessage("");
    try {
      const r = await api<{ url?: string }>("/api/command", { action, pageId, viewId });
      setUrl(r.url || "");
      setFeed((f) => ({ ...f, active: action === "calendar.feed" }));
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="calendar-subscribe">
      <p className="muted">
        {t("Dein persönlicher Link zeigt die Einträge dieser Ansicht in Apple Kalender, Google Kalender oder Outlook – nur, was du sehen darfst, mit Wiederholungen. Kalender-Apps holen Änderungen je nach Anbieter alle 30 Minuten bis einige Stunden.", "Your personal link shows the records of this view in Apple Calendar, Google Calendar or Outlook – only what you may see, with recurrences. Calendar apps fetch changes every 30 minutes to a few hours, depending on the provider.")}
      </p>
      {/* Until it is known whether there is a link, none is offered: a new one ends the old. */}
      {!feed ? (
        <LoadState error={error} onRetry={() => void reload()} size="sm">
          <ListSkeleton rows={2} />
        </LoadState>
      ) : url ? (
        <>
          <label>
            {t("Abo-Link (nur jetzt sichtbar)", "Subscription link (visible only now)")}
            <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label={t("Abo-Link", "Subscription link")} />
          </label>
          <div className="calendar-subscribe-actions">
            {/* Refused by the browser (#747): the link is selected in its
                field to copy by hand. */}
            <CopyButton className="button primary" value={url} onRefused={setMessage} />
            <a className="button" href={url.replace(/^https?:/, "webcal:")}>
              {t("In Kalender-App öffnen", "Open in calendar app")}
            </a>
          </div>
          <p className="muted small">
            {t("Google Kalender: „Weitere Kalender → Per URL“ und den Link einfügen. Der Link ist geheim – wer ihn hat, sieht diese Termine.", "Google Calendar: “Other calendars → From URL” and paste the link. The link is secret – whoever has it sees these events.")}
          </p>
        </>
      ) : (
        <div className="calendar-subscribe-actions">
          <button className="button primary" disabled={busy} onClick={() => act("calendar.feed")}>
            {active ? t("Neuen Link erzeugen", "Create new link") : t("Link erzeugen", "Create link")}
          </button>
          {active && (
            <button className="button" disabled={busy} onClick={() => act("calendar.feed.revoke")}>
              {t("Abo beenden", "End subscription")}
            </button>
          )}
        </div>
      )}
      {active && !url && (
        <p className="muted small">{t("Ein Abo ist aktiv. Ein neuer Link macht den alten ungültig.", "A subscription is active. A new link makes the old one invalid.")}</p>
      )}
      {message && <p role="status">{message}</p>}
      {feed && <CalDavSync pageId={pageId} viewId={viewId} active={!!feed.caldav} onChange={(caldav) => setFeed((f) => ({ ...f, caldav }))} />}
    </div>
  );
}

// Two-way sync (CalDAV): an account for Apple Calendar, Thunderbird or
// DAVx⁵. The password is shown once; a new one replaces the old access.
function CalDavSync({ pageId, viewId, active, onChange }: { pageId: string; viewId: string; active: boolean; onChange: (on: boolean) => void }) {
  const t = useT();
  const [access, setAccess] = useState<{ server: string; calendar: string; username: string; password: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (action: "calendar.caldav" | "calendar.caldav.revoke") => {
    if (
      active &&
      !(action === "calendar.caldav"
        ? await confirmDanger(t("Neues Passwort erzeugen? Das bisherige gilt dann nicht mehr: Jedes Gerät mit diesem Kalender braucht das neue.", "Create a new password? The current one stops working: every device with this calendar needs the new one."), t("Neues Passwort erzeugen", "Create new password"))
        : await confirmDanger(t("Zugang beenden? Jedes Gerät mit diesem Kalender verliert die Verbindung.", "End the access? Every device with this calendar loses its connection."), t("Zugang beenden", "End access")))
    )
      return;
    setBusy(true);
    setError("");
    try {
      const r = await api<{ server: string; calendar: string; username: string; password: string }>("/api/command", { action, pageId, viewId });
      setAccess(action === "calendar.caldav" ? r : null);
      onChange(action === "calendar.caldav");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // A configuration profile with this calendar (components/caldav-profile.tsx).
  const profile = async () => {
    setBusy(true);
    setError("");
    try {
      await installProfile([{ pageId, viewId }]);
      onChange(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const field = (label: string, value: string) => (
    <label>
      {label}
      <span className="copy-field">
        <input readOnly value={value} onFocus={(e) => e.currentTarget.select()} />
        <CopyButton className="button compact" value={value} />
      </span>
    </label>
  );
  return (
    <section className="caldav-sync">
      <h3>{t("In beide Richtungen synchronisieren (CalDAV)", "Sync both ways (CalDAV)")}</h3>
      <p className="muted small">
        {t(
          "Termine erscheinen in Apple Kalender, Thunderbird oder DAVx⁵ (Android) – und was du dort verschiebst, umbenennst, erstellst oder löschst, landet in dieser Datenbank. Google Kalender unterstützt CalDAV-Konten nicht; dafür bleibt das Abo oben.",
          "Events appear in Apple Calendar, Thunderbird or DAVx⁵ (Android) – and what you move, rename, add or delete there lands in this database. Google Calendar does not support CalDAV accounts; use the subscription above for it.",
        )}
      </p>
      {access ? (
        <>
          {field(t("Server", "Server"), access.server)}
          {field(t("Benutzername", "Username"), access.username)}
          {field(t("Passwort (nur jetzt sichtbar)", "Password (visible only now)"), access.password)}
          {field(t("Kalender-Adresse (Thunderbird, DAVx⁵)", "Calendar address (Thunderbird, DAVx⁵)"), access.calendar)}
          <p className="muted small">
            {t(
              "Apple: Einstellungen → Kalender → Accounts → Account hinzufügen → Andere → CalDAV-Account, Typ „Manuell“.",
              "Apple: Settings → Calendar → Accounts → Add account → Other → CalDAV account, type “Manual”.",
            )}
          </p>
        </>
      ) : (
        <div className="calendar-subscribe-actions">
          <button className="button" disabled={busy} onClick={() => void run("calendar.caldav")}>
            {active ? t("Neues Passwort erzeugen", "Create new password") : t("Zugang einrichten", "Set up access")}
          </button>
          {active && (
            <button className="button" disabled={busy} onClick={() => void run("calendar.caldav.revoke")}>
              {t("Zugang beenden", "End access")}
            </button>
          )}
          {canInstallProfile() && (
            <button className="button" disabled={busy} onClick={() => void profile()}>
              {t("In Apple Kalender einrichten", "Set up in Apple Calendar")}
            </button>
          )}
        </div>
      )}
      {error && <p role="alert" className="error">{error}</p>}
    </section>
  );
}
