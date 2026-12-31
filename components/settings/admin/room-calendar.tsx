"use client";
// Administration → Räume → Externer Kalender (#1472, lib/rooms/external.ts,
// POST /api/rooms/calendar): connects a room to a calendar outside Flowplan –
// an iCal link (read only) or a calendar on a CalDAV server – and shows how
// that is going: the last read, what could not be read or written, and the
// bookings both calendars have at the same time. Addresses and passwords
// only go in, they never come back.
import { useState } from "react";
import { ArrowsClockwise, LinkBreak } from "@phosphor-icons/react";
import type { AdminRoom, AdminRoomCalendar } from "@/lib/rooms/types";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useT } from "../../i18n";
import { confirmDanger } from "../../confirm-dialog";
import { formatMoment, formatWhen } from "../../scheduling/meeting-format";
import { Select } from "../../select";
import { DialogFooter, Segmented, SettingsBlock, SettingsGroup, SettingsRow, SettingsToggle } from "../../settings-dialog";
import { useReportDirty } from "../../settings-draft";
import { SaveState, useSaveState } from "../../settings-ui";
import { Modal, api } from "../../ui";

type T = (de: string, en: string) => string;
type Found = { url: string; name: string; writable: boolean };

const errorText = (t: T, error: NonNullable<AdminRoomCalendar["error"]>) =>
  ({
    auth: t("Der Server lehnt die Anmeldung ab. Verbinde den Kalender neu.", "The server refuses the sign-in. Connect the calendar again."),
    unreachable: t("Der Kalenderserver antwortet nicht.", "The calendar server doesn't answer."),
    not_calendar: t("Unter der Adresse liegt kein Kalender mehr.", "There is no calendar at the address any more."),
    too_large: t("Der Kalender ist zu groß.", "The calendar is too large."),
    address: t("Die Adresse ist nicht mehr erlaubt, zum Beispiel weil sie in ein internes Netz führt.", "The address is no longer allowed, for example because it leads into an internal network."),
    gone: t("Den Kalender gibt es dort nicht mehr.", "The calendar no longer exists there."),
    forbidden: t("Der Server erlaubt den Zugriff nicht mehr.", "The server no longer allows access."),
    write: t("Flowplan darf in diesen Kalender nicht schreiben. Neue Buchungen fehlen dort.", "Flowplan may not write to this calendar. New bookings are missing there."),
  })[error];
// "Externer Kalender: Räume (cloud.example.org), gelesen 22. Dez., 14:05"
export function calendarLine(t: T, c: AdminRoomCalendar) {
  const name = c.label && c.label !== c.host ? `${c.label} (${c.host})` : c.host;
  const at = c.syncedAt && formatMoment(c.syncedAt, LOCALE_TAG);
  return at ? t(`Externer Kalender: ${name}, zuletzt gelesen ${at}`, `External calendar: ${name}, last read ${at}`) : t(`Externer Kalender: ${name}, noch nicht gelesen`, `External calendar: ${name}, not read yet`);
}
// What an administrator should look at, or nothing.
export function calendarNote(t: T, c: AdminRoomCalendar) {
  const n = c.conflicts.length;
  return [
    c.error && (c.staleSince || !["unreachable"].includes(c.error)) ? errorText(t, c.error) : "",
    n ? (n === 1 ? t("1 Buchung überschneidet sich.", "1 booking overlaps.") : t(`${n} Buchungen überschneiden sich.`, `${n} bookings overlap.`)) : "",
    c.skipped ? (c.skipped === 1 ? t("1 Termin ist nicht lesbar.", "1 event can't be read.") : t(`${c.skipped} Termine sind nicht lesbar.`, `${c.skipped} events can't be read.`)) : "",
    c.unwritten ? (c.unwritten === 1 ? t("1 Buchung wird dort immer wieder geändert.", "1 booking keeps being changed there.") : t(`${c.unwritten} Buchungen werden dort immer wieder geändert.`, `${c.unwritten} bookings keep being changed there.`)) : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function RoomCalendarDialog({ room, onChange, onClose }: { room: AdminRoom; onChange: (rooms: AdminRoom[]) => void; onClose: () => void }) {
  const t = useT();
  const [again, setAgain] = useState(false);
  const connected = room.calendar && !again;
  const [typed, setTyped] = useState(false);
  return (
    <Modal open onClose={onClose} dirty={typed} title={t(`Externer Kalender: ${room.name}`, `External calendar: ${room.name}`)} className="room-dialog">
      {connected ? (
        <Connected room={room} calendar={room.calendar!} onChange={onChange} onAgain={() => setAgain(true)} onClose={onClose} />
      ) : (
        <Connect
          room={room}
          onTyped={setTyped}
          onCancel={room.calendar ? () => setAgain(false) : onClose}
          onDone={(rooms) => {
            setAgain(false);
            onChange(rooms);
          }}
        />
      )}
    </Modal>
  );
}

const post = async (body: Record<string, unknown>) => (await api<{ rooms: AdminRoom[] }>("/api/rooms/calendar", body)).rooms;
const DetailsToggle = ({ checked, onChange, disabled }: { checked: boolean; onChange: (on: boolean) => void; disabled?: boolean }) => {
  const t = useT();
  return (
    <SettingsToggle
      label={t("Titel und Organisator am Raum-Display zeigen", "Show title and organiser on the room display")}
      hint={t("Für Termine aus dem externen Kalender. Sonst steht dort nur „Belegt“. Als privat markierte Termine bleiben immer verborgen.", "For events from the external calendar. Otherwise it only says “Busy”. Events marked as private always stay hidden.")}
      checked={checked}
      disabled={disabled}
      onChange={onChange}
    />
  );
};
const WritesToggle = ({ checked, onChange, disabled }: { checked: boolean; onChange: (on: boolean) => void; disabled?: boolean }) => {
  const t = useT();
  return (
    <SettingsToggle
      label={t("Buchungen aus Flowplan dort eintragen", "Enter Flowplan's bookings there")}
      hint={t("Mit Titel nur, wenn die Buchung ihn im Raum zeigen darf, sonst als „Belegt“.", "With their title only when the booking may show it in the room, otherwise as “Busy”.")}
      checked={checked}
      disabled={disabled}
      onChange={onChange}
    />
  );
};

function Connected({ room, calendar, onChange, onAgain, onClose }: { room: AdminRoom; calendar: AdminRoomCalendar; onChange: (rooms: AdminRoom[]) => void; onAgain: () => void; onClose: () => void }) {
  const t = useT();
  const [status, run] = useSaveState();
  const send = (body: Record<string, unknown>) => run(async () => onChange(await post({ room: room.id, ...body })));
  const saving = status.state === "saving";
  const note = calendarNote(t, calendar);
  return (
    <div className="room-calendar">
      <SettingsGroup title={t("Verbindung", "Connection")}>
        <SettingsBlock>
          <p className="room-calendar-name">
            <strong>{calendar.label || calendar.host}</strong>
            <small>{[calendar.kind === "ics" ? t("iCal-Link", "iCal link") : "CalDAV", calendar.label !== calendar.host ? calendar.host : "", calendar.syncedAt ? t(`gelesen ${formatMoment(calendar.syncedAt, LOCALE_TAG)}`, `read ${formatMoment(calendar.syncedAt, LOCALE_TAG)}`) : t("noch nicht gelesen", "not read yet")].filter(Boolean).join(" · ")}</small>
          </p>
          {(note || calendar.staleSince) && (
            <p className="room-taken" role="status">
              {[note, calendar.staleSince ? t("Bis der Kalender wieder antwortet, gelten die zuletzt gelesenen Zeiten.", "Until the calendar answers again, the times last read count.") : ""].filter(Boolean).join(" ")}
            </p>
          )}
          <div className="room-calendar-actions">
            <button type="button" className="button compact" disabled={saving} onClick={() => void send({ action: "read" })}>
              <ArrowsClockwise size={16} aria-hidden /> {t("Jetzt lesen", "Read now")}
            </button>
            <button type="button" className="button compact" disabled={saving} onClick={onAgain}>
              {t("Neu verbinden", "Connect again")}
            </button>
            <button
              type="button"
              className="button compact danger"
              disabled={saving}
              onClick={async () => {
                if (
                  await confirmDanger(
                    calendar.writes
                      ? t("Die Zeiten von dort halten den Raum nicht mehr. Die Buchungen, die Flowplan dort eingetragen hat, werden dort gelöscht.", "Its times no longer hold the room. The bookings Flowplan entered there are deleted there.")
                      : t("Die Zeiten von dort halten den Raum nicht mehr.", "Its times no longer hold the room."),
                    t("Kalender trennen", "Disconnect calendar"),
                  )
                )
                  void send({ action: "disconnect" });
              }}
            >
              <LinkBreak size={16} aria-hidden /> {t("Trennen", "Disconnect")}
            </button>
          </div>
        </SettingsBlock>
        {calendar.kind === "caldav" && <WritesToggle checked={calendar.writes} disabled={saving} onChange={(writes) => void send({ action: "update", writes, showDetails: calendar.showDetails })} />}
        <DetailsToggle checked={calendar.showDetails} disabled={saving} onChange={(showDetails) => void send({ action: "update", writes: calendar.writes, showDetails })} />
      </SettingsGroup>
      {calendar.conflicts.length > 0 && (
        <SettingsGroup title={t("Doppelt vergeben", "Given out twice")} labelled>
          <SettingsBlock>
            <small>{t("Der externe Kalender hat Vorrang. Wer in Flowplan gebucht hat, wurde benachrichtigt.", "The external calendar comes first. Whoever booked in Flowplan has been told.")}</small>
            <ul className="room-conflicts">
              {calendar.conflicts.slice(0, 20).map((c) => (
                <li key={`${c.start}-${c.organizer}`}>
                  <span>{formatWhen(c.start, Math.round((c.end - c.start) / 60_000), room.timeZone, LOCALE_TAG)}</span>
                  <small>{[c.organizer ?? t("Am Display gebucht", "Booked at the display"), c.running ? t("läuft, behält den Raum bis zum Ende", "running, keeps the room to its end") : t("hat dann keinen Raum", "has no room then")].join(" · ")}</small>
                </li>
              ))}
            </ul>
          </SettingsBlock>
        </SettingsGroup>
      )}
      <DialogFooter text={<SaveState status={status} />}>
        <button type="button" className="button" onClick={onClose}>
          {t("Schließen", "Close")}
        </button>
      </DialogFooter>
    </div>
  );
}

function Connect({ room, onTyped, onCancel, onDone }: { room: AdminRoom; onTyped: (typed: boolean) => void; onCancel: () => void; onDone: (rooms: AdminRoom[]) => void }) {
  const t = useT();
  const [kind, setKind] = useState<"caldav" | "ics">(room.calendar?.kind ?? "caldav");
  const [account, setAccount] = useState({ url: "", username: "", password: "" });
  useReportDirty(!!(account.url || account.username || account.password), onTyped);
  const [found, setFound] = useState<Found[] | null>(null);
  const [calendar, setCalendar] = useState("");
  const [writes, setWrites] = useState(room.calendar?.writes ?? true);
  const [showDetails, setShowDetails] = useState(room.calendar?.showDetails ?? false);
  const [status, run] = useSaveState();
  const type = (patch: Partial<typeof account>) => {
    setAccount((a) => ({ ...a, ...patch }));
    setFound(null);
  };
  const chosen = found?.find((c) => c.url === calendar);
  const search = kind === "caldav" && !found;
  const valid = account.url.trim() && (kind === "ics" || (account.username.trim() && account.password)) && (search || kind === "ics" || chosen);
  const saving = status.state === "saving";
  const submit = () =>
    void run(async () => {
      if (search) {
        const { calendars } = await api<{ calendars: Found[] }>("/api/rooms/calendar", { action: "test", kind, ...account });
        setFound(calendars);
        setCalendar((calendars.find((c) => c.writable) ?? calendars[0]).url);
        return;
      }
      onDone(await post({ action: "connect", room: room.id, kind, ...account, calendar, writes: kind === "caldav" && writes && !!chosen?.writable, showDetails }));
    });
  return (
    <form
      method="post"
      action="/api/auth/no-script"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !saving) submit();
      }}
    >
      <SettingsGroup title={t("Kalender", "Calendar")}>
        <SettingsBlock>
          <small>
            {t(
              "Der Raum gilt als belegt, wenn er dort vergeben ist. Bei Überschneidungen hat der externe Kalender Vorrang; wer in Flowplan gebucht hat, bekommt eine Nachricht.",
              "The room counts as taken whenever it is given out there. Where both overlap, the external calendar comes first; whoever booked in Flowplan gets a notification.",
            )}
          </small>
        </SettingsBlock>
        <SettingsRow label={t("Art", "Type")} wide>
          <Segmented
            name="room-calendar-kind"
            label={t("Art", "Type")}
            value={kind}
            options={[
              { value: "caldav", title: "CalDAV" },
              { value: "ics", title: t("iCal-Link", "iCal link") },
            ]}
            onPick={(value) => {
              setKind(value as "caldav" | "ics");
              setFound(null);
            }}
          />
        </SettingsRow>
        <SettingsRow
          label={kind === "ics" ? t("iCal-Link", "iCal link") : t("Server-Adresse", "Server address")}
          hint={kind === "ics" ? t("Nur lesen: Buchungen aus Flowplan sieht dort niemand.", "Read only: nobody there sees Flowplan's bookings.") : t("Zum Beispiel cloud.example.org bei Nextcloud.", "For example cloud.example.org for Nextcloud.")}
          htmlFor="room-calendar-url"
          wide
        >
          <input id="room-calendar-url" className="input" value={account.url} maxLength={2000} required autoFocus autoComplete="off" spellCheck={false} onChange={(e) => type({ url: e.target.value })} />
        </SettingsRow>
        {kind === "caldav" && (
          <>
            <SettingsRow label={t("Benutzername", "Username")} htmlFor="room-calendar-user">
              <input id="room-calendar-user" className="input" value={account.username} maxLength={300} required autoComplete="off" onChange={(e) => type({ username: e.target.value })} />
            </SettingsRow>
            <SettingsRow label={t("App-Passwort", "App password")} hint={t("Verschlüsselt gespeichert und nie wieder angezeigt.", "Stored encrypted and never shown again.")} htmlFor="room-calendar-password">
              <input id="room-calendar-password" className="input" type="password" value={account.password} maxLength={1000} required autoComplete="new-password" onChange={(e) => type({ password: e.target.value })} />
            </SettingsRow>
          </>
        )}
        {found && (
          <SettingsRow label={t("Kalender des Raums", "The room's calendar")}>
            <Select value={calendar} aria-label={t("Kalender des Raums", "The room's calendar")} onChange={(e) => setCalendar(e.target.value)}>
              {found.map((c) => (
                <option key={c.url} value={c.url}>
                  {c.writable ? c.name : t(`${c.name} (nur lesen)`, `${c.name} (read only)`)}
                </option>
              ))}
            </Select>
          </SettingsRow>
        )}
        {found && <WritesToggle checked={writes && !!chosen?.writable} disabled={!chosen?.writable} onChange={setWrites} />}
        {(kind === "ics" || found) && <DetailsToggle checked={showDetails} onChange={setShowDetails} />}
      </SettingsGroup>
      <DialogFooter text={<ConnectState status={status} />}>
        <button type="button" className="button" onClick={onCancel}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button type="submit" className="button primary" disabled={!valid || saving}>
          {search ? t("Kalender suchen", "Find calendars") : t("Verbinden", "Connect")}
        </button>
      </DialogFooter>
    </form>
  );
}
// "Gespeichert" after a search would promise too much.
const ConnectState = ({ status }: { status: Parameters<typeof SaveState>[0]["status"] }) => {
  const t = useT();
  return status.state === "saving" ? <span role="status">{t("Verbindet …", "Connecting …")}</span> : <SaveState status={status.state === "saved" ? { state: "idle" } : status} />;
};
