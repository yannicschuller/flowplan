"use client";
import { useT } from "@/modules/i18n/ui/i18n";
import { calendarError } from "./calendar-error";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useCallback, useRef, useState } from "react";
import { CalendarPlus, Copy } from "@phosphor-icons/react";
import { Modal, api } from "@/modules/ui/ui/ui";
import { canInstallProfile, installProfile } from "./caldav-profile-install";
import { copyRefusedText, copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { moduleShownIn } from "@/modules/instance/feature-modules";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";

// "Abonnieren": a personal secret link for Apple, Google or Outlook
// calendars (modules/calendar/calendar-feed.ts). The link is shown once; a new one
// replaces it, "Abo beenden" stops it.
// Hidden with the calendar block (#836, modules/feature-modules/feature-blocks.ts).
export function CalendarSubscribe(props: { pageId: string; viewId: string }) {
  const hidden = useHiddenModules();
  return moduleShownIn(hidden, "calendar") ? <Subscribe {...props} /> : null;
}
// Whether "Abonnieren" is offered here (the calendar block is on).
export function useCalendarSubscribeShown() {
  return moduleShownIn(useHiddenModules(), "calendar");
}

function Subscribe({ pageId, viewId }: { pageId: string; viewId: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="button compact" data-calendar-subscribe onClick={() => setOpen(true)}>
        <CalendarPlus size={15} /> {t("Abonnieren", "Subscribe")}
      </button>
      <SubscribeDialog pageId={pageId} viewId={viewId} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

// The same dialog opened from elsewhere, e.g. the view's menu.
export function SubscribeDialog({ pageId, viewId, open, onClose }: { pageId: string; viewId: string; open: boolean; onClose: () => void }) {
  const t = useT();
  return (
    <Modal sheet open={open} onClose={onClose} title={t("Kalender abonnieren", "Subscribe to calendar")}>
      {open && <Subscription key={JSON.stringify([pageId, viewId])} pageId={pageId} viewId={viewId} />}
    </Modal>
  );
}

function Subscription({ pageId, viewId }: { pageId: string; viewId: string }) {
  const t = useT();
  const [active, setActive] = useState<boolean>();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [caldav, setCaldav] = useState<boolean>();
  const linkField = useRef<HTMLInputElement>(null);
  const readFeed = useCallback((signal: AbortSignal) =>
    api<{ active: boolean; caldav?: boolean }>(`/api/calendar-feed?page=${pageId}&view=${encodeURIComponent(viewId)}`, undefined, {}, signal), [pageId, viewId]);
  useAbortableTask(readFeed, {
    onSuccess: (r) => {
      setActive((current) => current ?? r.active);
      setCaldav((current) => current ?? !!r.caldav);
    },
    onError: (e) => setMessage(calendarError(e)),
  });
  const act = async (action: string) => {
    setBusy(true);
    setMessage("");
    try {
      const r = await api<{ url?: string }>("/api/command", { action, pageId, viewId });
      setUrl(r.url || "");
      setActive(action === "calendar.feed");
    } catch (e) {
      setMessage(calendarError(e instanceof Error ? e : undefined));
    }
    setBusy(false);
  };
  return (
    <div className="display-grid gap-3.5">
      <p className="muted">
        {t("Dein persönlicher Link zeigt die Einträge dieser Ansicht in Apple Kalender, Google Kalender oder Outlook – nur, was du sehen darfst, mit Wiederholungen. Kalender-Apps holen Änderungen je nach Anbieter alle 30 Minuten bis einige Stunden.", "Your personal link shows the records of this view in Apple Calendar, Google Calendar or Outlook – only what you may see, with recurrences. Calendar apps fetch changes every 30 minutes to a few hours, depending on the provider.")}
      </p>
      {url ? (
        <>
          <label className="display-grid gap-1.5 text-[0.8125rem] font-semibold">
            {t("Abo-Link (nur jetzt sichtbar)", "Subscription link (visible only now)")}
            <input className="font-code text-[0.75rem]" ref={linkField} readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label={t("Abo-Link", "Subscription link")} />
          </label>
          <div className="calendar-subscribe-actions flex flex-wrap gap-fixed-8">
            <button
              className="button primary"
              onClick={async () => {
                // Success only when it was copied (#747); otherwise the
                // link is selected in its field to copy by hand.
                if (await copyToClipboard(url)) setMessage(t("Link kopiert.", "Link copied."));
                else {
                  linkField.current?.focus();
                  setMessage(copyRefusedText(t));
                }
              }}
            >
              <Copy size={15} /> {t("Kopieren", "Copy")}
            </button>
            <a className="button" href={url.replace(/^https?:/, "webcal:")}>
              {t("In Kalender-App öffnen", "Open in calendar app")}
            </a>
          </div>
          <p className="muted small">
            {t("Google Kalender: „Weitere Kalender → Per URL“ und den Link einfügen. Der Link ist geheim – wer ihn hat, sieht diese Termine.", "Google Calendar: “Other calendars → From URL” and paste the link. The link is secret – whoever has it sees these events.")}
          </p>
        </>
      ) : (
        <div className="calendar-subscribe-actions flex flex-wrap gap-fixed-8">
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
      <CalDavSync pageId={pageId} viewId={viewId} active={!!caldav} onChange={setCaldav} />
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
  const run = async (action: string) => {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ server: string; calendar: string; username: string; password: string }>("/api/command", { action, pageId, viewId });
      setAccess(action === "calendar.caldav" ? r : null);
      onChange(action === "calendar.caldav");
    } catch (e) {
      setError(calendarError(e instanceof Error ? e : undefined));
    }
    setBusy(false);
  };
  // A configuration profile with this calendar (modules/calendar/ui/caldav-profile.tsx).
  const profile = async () => {
    setBusy(true);
    setError("");
    try {
      await installProfile([{ pageId, viewId }]);
      onChange(true);
    } catch (e) {
      setError(calendarError(e instanceof Error ? e : undefined));
    }
    setBusy(false);
  };
  const field = (label: string, value: string) => (
    <label className="display-grid gap-1 text-[0.8125rem] font-semibold">
      {label}
      <span className="copy-field flex gap-fixed-6">
        <input readOnly value={value} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="button compact" onClick={async (event) => {
          const input = event.currentTarget.previousElementSibling;
          setError("");
          if (!(await copyToClipboard(value))) {
            if (input instanceof HTMLInputElement) {
              input.focus();
              input.select();
            }
            setError(copyRefusedText(t));
          }
        }}>
          <Copy size={14} /> {t("Kopieren", "Copy")}
        </button>
      </span>
    </label>
  );
  return (
    <section className="mt-4.5 display-grid gap-2.5 border-t border-border pt-4">
      <h3 className="m-0 text-[0.9375rem]">{t("In beide Richtungen synchronisieren (CalDAV)", "Sync both ways (CalDAV)")}</h3>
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
        <div className="calendar-subscribe-actions flex flex-wrap gap-fixed-8">
          <button className="button" disabled={busy} onClick={() => run("calendar.caldav")}>
            {active ? t("Neues Passwort erzeugen", "Create new password") : t("Zugang einrichten", "Set up access")}
          </button>
          {active && (
            <button className="button" disabled={busy} onClick={() => run("calendar.caldav.revoke")}>
              {t("Zugang beenden", "End access")}
            </button>
          )}
          {canInstallProfile() && (
            <button className="button" disabled={busy} onClick={profile}>
              {t("In Apple Kalender einrichten", "Set up in Apple Calendar")}
            </button>
          )}
        </div>
      )}
      {error && <p role="alert" className="error">{error}</p>}
    </section>
  );
}
