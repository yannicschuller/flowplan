"use client";
// Administration → Räume (#1472, modules/rooms/admin.ts, /api/rooms/admin): the
// instance's meeting rooms – name, seats, equipment, where they are, which
// workspaces book them, the check-in and booking at the display.
import { useState } from "react";
import { ArrowDown, ArrowUp, CalendarBlank, MapPin, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import type { AdminRoom } from "@/modules/rooms/types";
import { useT } from "@/modules/i18n/ui/i18n";
import type { JsonMembers } from "@/modules/shared/json-value";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { equipmentLabel, roomDetails, seats } from "@/modules/rooms/ui/room-data";
import { browserZone, timeZones } from "@/modules/ui/ui/meeting-format";
import { Select } from "@/modules/ui/ui/select";
import { DialogFooter, SettingsBlock, SettingsGroup, SettingsRow, SettingsToggle } from "@/modules/settings-kit/ui/settings-dialog";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState, NumberField, SaveState, useSaveState } from "@/modules/ui/ui/form-primitives";
import { Modal, api } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useAdmin } from "../admin-context";
import { AdminLoading } from "../shell";
import { AdminStatus, FixLink, useDocs } from "./parts";
import { RoomCalendarDialog, calendarLine, calendarNote } from "./room-calendar";
import { QrCodes, qrReady } from "./qr-codes";
import "@/modules/rooms/ui/rooms.css";

type Data = { rooms: AdminRoom[]; workspaces: { id: string; name: string }[]; equipment: string[] };
type Draft = Omit<AdminRoom, "id" | "upcoming" | "source" | "calendar"> & { id: string | null };
const MAX_MINUTES = [0, 15, 30, 60, 90, 120, 240];

const draftOf = ({ upcoming: _upcoming, source: _source, calendar: _calendar, ...room }: AdminRoom): Draft => room;

const loadRoomsAdmin = async (signal: AbortSignal) => await api<Data>("/api/rooms/admin", undefined, undefined, signal);

export default function RoomsSection() {
  const t = useT();
  const docs = useDocs();
  const { onError } = useAdmin();
  const [data, setData] = useState<Data | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [calendarRoom, setCalendarRoom] = useState<string | null>(null);
  const [saveState, run] = useSaveState();
  useAbortableTask(loadRoomsAdmin, { onSuccess: setData, onError: (e) => onError(e.message) });
  if (!data) return <AdminLoading />;
  const post = (body: JsonMembers) => run(async () => setData(await api<Data>("/api/rooms/admin", body)));
  const add = () =>
    setDraft({ id: null, name: "", capacity: 6, equipment: ["screen"], building: "", floor: "", allWorkspaces: true, workspaces: [], timeZone: browserZone(), checkin: false, checkinMin: 10, spontaneousMax: 60, guestQr: [] });
  const move = (index: number, by: number) => {
    const ids = data.rooms.map((r) => r.id);
    [ids[index], ids[index + by]] = [ids[index + by], ids[index]];
    return post({ action: "order", ids });
  };
  const n = data.rooms.length;
  const troubled = data.rooms.filter((r) => r.calendar && calendarNote(t, r.calendar)).length;
  const calendarOf = data.rooms.find((r) => r.id === calendarRoom);
  return (
    <>
      <AdminStatus
        items={[
          ...(troubled ? [{ tone: "warn" as const, label: troubled === 1 ? t("1 Raumkalender prüfen", "Check 1 room calendar") : t(`${troubled} Raumkalender prüfen`, `Check ${troubled} room calendars`) }] : []),
          n ? { tone: "ok", label: n === 1 ? t("1 Raum", "1 room") : t(`${n} Räume`, `${n} rooms`) } : { tone: "off", label: t("Keine Räume", "No rooms") },
        ]}
        action={<FixLink href={docs("rooms")}>{t("Anleitung", "Guide")}</FixLink>}
      >
        {t("Mitglieder buchen Räume in Meetings und Kalendereinträgen. Jeder Raum ist zur selben Zeit nur einmal vergeben.", "Members book rooms in meetings and calendar records. Each room is given out only once at a time.")}
        {" "}
        <a href="#settings/instance/displays">{t("Raum-Displays koppeln", "Pair room displays")}</a>
      </AdminStatus>
      <SettingGroup
        id="list"
        title={t("Räume", "Rooms")}
        description={t("In dieser Reihenfolge stehen sie bei der Auswahl.", "They are offered in this order.")}
        actions={
          <>
            <SaveState status={saveState} />
            {n > 0 && (
              <button type="button" className="button primary" onClick={add}>
                <Plus size={16} aria-hidden /> {t("Raum hinzufügen", "Add a room")}
              </button>
            )}
          </>
        }
      >
        {n ? (
          <ul className="ws-list display-grid m-0 p-0 list-none" aria-label={t("Räume", "Rooms")}>
            {data.rooms.map((r, i) => (
              <li className="ws-item border-t border-t-border" key={r.id}>
                <span className="ws-item-icon display-grid place-items-center rounded-fixed-10 bg-surface text-secondary-text" aria-hidden>
                  <MapPin size={18} />
                </span>
                <div className="ws-item-text display-grid gap-fixed-3 min-w-0 text-md-plus">
                  <strong>{r.name}</strong>
                  <small>{[seats(t, r.capacity), roomDetails(t, r), r.allWorkspaces ? "" : r.workspaces.length === 1 ? t("1 Arbeitsbereich", "1 workspace") : t(`${r.workspaces.length} Arbeitsbereiche`, `${r.workspaces.length} workspaces`)].filter(Boolean).join(" · ")}</small>
                  {r.calendar && <small>{calendarLine(t, r.calendar)}</small>}
                  {r.calendar && calendarNote(t, r.calendar) && <small className="room-taken">{calendarNote(t, r.calendar)}</small>}
                </div>
                <div className="ws-item-controls min-w-0">
                  <button type="button" className="icon-button" disabled={i === 0} aria-label={t(`${r.name} nach oben`, `Move ${r.name} up`)} onClick={() => move(i, -1)}>
                    <ArrowUp size={16} aria-hidden />
                  </button>
                  <button type="button" className="icon-button" disabled={i === n - 1} aria-label={t(`${r.name} nach unten`, `Move ${r.name} down`)} onClick={() => move(i, 1)}>
                    <ArrowDown size={16} aria-hidden />
                  </button>
                  <button type="button" className="icon-button" aria-label={t(`Externer Kalender von ${r.name}`, `External calendar of ${r.name}`)} title={t("Externer Kalender", "External calendar")} onClick={() => setCalendarRoom(r.id)}>
                    <CalendarBlank size={16} aria-hidden />
                  </button>
                  <button type="button" className="icon-button" aria-label={t(`${r.name} bearbeiten`, `Edit ${r.name}`)} onClick={() => setDraft(draftOf(r))}>
                    <PencilSimple size={16} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="icon-button ws-danger-icon"
                    aria-label={t(`${r.name} löschen`, `Delete ${r.name}`)}
                    onClick={async () => {
                      const text = r.upcoming
                        ? t(`Kommende Buchungen: ${r.upcoming}. Die Termine bleiben ohne Raum bestehen, wer sie organisiert, bekommt eine Nachricht.`, `Upcoming bookings: ${r.upcoming}. The events stay without a room, their organizers are told.`)
                        : t("Der Raum hat keine kommenden Buchungen.", "The room has no upcoming bookings.");
                      if (await confirmDanger(text, t("Raum löschen", "Delete room"))) await post({ action: "delete", id: r.id });
                    }}
                  >
                    <Trash size={16} aria-hidden />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={<MapPin size={32} aria-hidden />}
            title={t("Noch keine Räume", "No rooms yet")}
            action={
              <button type="button" className="button primary" onClick={add}>
                <Plus size={16} aria-hidden /> {t("Raum hinzufügen", "Add a room")}
              </button>
            }
          >
            {t("Sobald es einen Raum gibt, erscheint die Auswahl in Meetings und Kalendereinträgen.", "Once there is a room, it can be chosen in meetings and calendar records.")}
          </EmptyState>
        )}
      </SettingGroup>
      {calendarOf && <RoomCalendarDialog key={calendarOf.id} room={calendarOf} onChange={(rooms) => setData({ ...data, rooms })} onClose={() => setCalendarRoom(null)} />}
      {draft && (
        <RoomDialog
          draft={draft}
          data={data}
          onClose={() => setDraft(null)}
          onSave={async ({ id, ...room }) => {
            setData(await api<Data>("/api/rooms/admin", id ? { action: "update", id, room } : { action: "create", room }));
            setDraft(null);
          }}
        />
      )}
    </>
  );
}

function RoomDialog({ draft, data, onClose, onSave }: { draft: Draft; data: Data; onClose: () => void; onSave: (draft: Draft) => Promise<void> }) {
  const t = useT();
  const [d, setD] = useState(draft);
  const [own, setOwn] = useState(draft.equipment.filter((e) => !data.equipment.includes(e)).join(", "));
  const [status, run] = useSaveState();
  const change = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const toggle = (list: string[], item: string, on: boolean) => (on ? [...list, item] : list.filter((x) => x !== item));
  const valid = d.name.trim() && d.capacity >= 1 && (d.allWorkspaces || d.workspaces.length > 0) && d.guestQr.every(qrReady);
  const save = () =>
    run(async () => {
      const words = own.split(",").map((w) => w.trim()).filter(Boolean);
      await onSave({ ...d, name: d.name.trim(), equipment: [...data.equipment.filter((e) => d.equipment.includes(e)), ...words] });
    });
  return (
    <Modal open onClose={onClose} title={d.id ? t("Raum bearbeiten", "Edit room") : t("Raum hinzufügen", "Add a room")} className="room-dialog">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (valid) await save();
        }}
      >
        <SettingsGroup title={t("Raum", "Room")}>
          <SettingsRow label={t("Name", "Name")} htmlFor="room-name">
            <input id="room-name" className="input" value={d.name} maxLength={80} required autoFocus onChange={(e) => change({ name: e.target.value })} />
          </SettingsRow>
          <SettingsRow label={t("Plätze", "Seats")} htmlFor="room-capacity">
            <NumberField id="room-capacity" label={t("Plätze", "Seats")} value={d.capacity} min={1} max={10000} required onChange={(v) => change({ capacity: v ?? 0 })} />
          </SettingsRow>
          <SettingsRow label={t("Gebäude", "Building")} htmlFor="room-building">
            <input id="room-building" className="input" value={d.building} maxLength={80} onChange={(e) => change({ building: e.target.value })} />
          </SettingsRow>
          <SettingsRow label={t("Stockwerk", "Floor")} htmlFor="room-floor">
            <input id="room-floor" className="input" value={d.floor} maxLength={80} onChange={(e) => change({ floor: e.target.value })} />
          </SettingsRow>
          <SettingsRow label={t("Zeitzone", "Time zone")} hint={t("Wo der Raum ist: danach endet sein Tag am Display.", "Where the room is: its day on the display ends by it.")}>
            <Select value={d.timeZone} aria-label={t("Zeitzone", "Time zone")} onChange={(e) => change({ timeZone: e.target.value })}>
              {[...new Set([d.timeZone, ...timeZones()])].map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </Select>
          </SettingsRow>
        </SettingsGroup>
        <SettingsGroup title={t("Ausstattung", "Equipment")} labelled>
          <SettingsBlock className="room-equipment">
            {data.equipment.map((e) => (
              <label key={e} className="room-check">
                <input type="checkbox" checked={d.equipment.includes(e)} onChange={(x) => change({ equipment: toggle(d.equipment, e, x.target.checked) })} />
                {equipmentLabel(t, e)}
              </label>
            ))}
          </SettingsBlock>
          <SettingsRow label={t("Weiteres", "Anything else")} hint={t("Mit Komma getrennt.", "Separated by commas.")} htmlFor="room-own">
            <input id="room-own" className="input" value={own} maxLength={400} onChange={(e) => setOwn(e.target.value)} />
          </SettingsRow>
        </SettingsGroup>
        <SettingsGroup title={t("Buchen", "Booking")} labelled>
          <SettingsToggle label={t("Alle Arbeitsbereiche dürfen buchen", "Every workspace may book it")} checked={d.allWorkspaces} onChange={(allWorkspaces) => change({ allWorkspaces })} />
          {!d.allWorkspaces && (
            <SettingsBlock className="room-workspaces">
              {data.workspaces.map((w) => (
                <label key={w.id} className="room-check">
                  <input type="checkbox" checked={d.workspaces.includes(w.id)} onChange={(x) => change({ workspaces: toggle(d.workspaces, w.id, x.target.checked) })} />
                  {w.name}
                </label>
              ))}
            </SettingsBlock>
          )}
          <SettingsToggle
            label={t("Einchecken nötig", "Check-in required")}
            hint={t("Checkt niemand ein, wird der Raum wieder frei. Der Termin bleibt.", "If nobody checks in, the room is released. The event stays.")}
            checked={d.checkin}
            onChange={(checkin) => change({ checkin })}
          />
          {d.checkin && (
            <SettingsRow label={t("Zeit zum Einchecken", "Time to check in")} htmlFor="room-checkin">
              <NumberField id="room-checkin" label={t("Zeit zum Einchecken", "Time to check in")} unit={t("Min.", "min")} value={d.checkinMin} min={5} max={60} required onChange={(v) => change({ checkinMin: v ?? 10 })} />
            </SettingsRow>
          )}
          <SettingsRow label={t("Spontan am Display buchen", "Book on the spot at the display")}>
            <Select value={d.spontaneousMax} aria-label={t("Spontan am Display buchen", "Book on the spot at the display")} onChange={(e) => change({ spontaneousMax: Number(e.target.value) })}>
              {[...new Set([...MAX_MINUTES, d.spontaneousMax])].sort((a, b) => a - b).map((m) => (
                <option key={m} value={m}>
                  {m ? t(`Höchstens ${m} Minuten`, `At most ${m} minutes`) : t("Nicht erlaubt", "Not allowed")}
                </option>
              ))}
            </Select>
          </SettingsRow>
        </SettingsGroup>
        <SettingsGroup title={t("QR-Codes am Raum-Display", "QR codes on the room display")} labelled>
          <SettingsBlock>
            <small>{t("Zum Beispiel das Gäste-WLAN. Alle im Raum können sie scannen.", "For example the guest Wi-Fi. Everyone in the room can scan them.")}</small>
          </SettingsBlock>
          <QrCodes codes={d.guestQr} onChange={(guestQr) => change({ guestQr })} min={0} />
        </SettingsGroup>
        <DialogFooter text={<SaveState status={status} />}>
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="submit" className="button primary" disabled={!valid || status.state === "saving"}>
            {t("Speichern", "Save")}
          </button>
        </DialogFooter>
      </form>
    </Modal>
  );
}
