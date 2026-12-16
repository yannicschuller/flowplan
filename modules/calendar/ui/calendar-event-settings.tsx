"use client";
import { cn } from "@/modules/ui/cn";
import { useState } from "react";
import { DotsSixVertical, Plus, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import type { CellLabelContext } from "@/modules/database-model/cell-label";
import {
  ATTENDEE_SOURCES,
  attendeeChoices,
  eventTextChoices,
  locationChoices,
  eventTitle,
  eventValues,
  titleAffix,
  type EventTextConfig,
} from "@/modules/database-model/calendar-event-text";
import type { Field } from "@/modules/shared/types";

// "Termine in Kalender-Apps" in the settings of a calendar or timeline view
// (#844): which properties go into the title of the events (and how) and
// which into their description – for the subscription, CalDAV and the
// calendar sync alike (modules/database-model/calendar-event-text.ts). Below, for the sync
// with a CalDAV calendar only (#1035): a property as the event's location
// and – off until switched on – properties whose addresses are invited.
export function CalendarEventSettings({
  fields,
  value,
  disabled,
  sample,
  labels,
  onChange,
}: {
  fields: Field[];
  value: EventTextConfig | undefined;
  disabled: boolean;
  // A record of the view for the preview: its title and (computed) cells.
  sample: { title: string; cells: Record<string, unknown> } | null;
  labels: CellLabelContext;
  onChange: (next: EventTextConfig | undefined) => void;
}) {
  const t = useT();
  const config = value || {};
  const choices = eventTextChoices(fields);
  const update = (patch: Partial<EventTextConfig>) => {
    const next: EventTextConfig = { ...config, ...patch };
    if (!next.title?.length) delete next.title;
    if (!next.description?.length) delete next.description;
    if (!next.text) delete next.text;
    if (!next.title) delete next.style;
    if (!next.location) delete next.location;
    if (!next.attendees?.length) delete next.attendees;
    onChange(Object.keys(next).length ? next : undefined);
  };
  const places = locationChoices(fields);
  const guestChoices = attendeeChoices(fields);
  // Attendees are off by default; the switch only shows the choice.
  const [inviting, setInviting] = useState(!!config.attendees?.length);
  const invite = inviting || !!config.attendees?.length;
  const style = config.style || "brackets";
  const titleFields = (config.title || []).flatMap((id) => choices.filter((f) => f.id === id));
  // The sample record's values, or the properties' names when it has none.
  const sampleValues = sample ? titleFields.flatMap((f) => eventValues(f, sample.cells[f.id], labels)) : [];
  const preview = eventTitle(
    sample?.title || t("Titel", "Title"),
    titleAffix(style, sampleValues.length ? sampleValues : titleFields.map((f) => f.name.toUpperCase())),
  );
  return (
    <div className="settings-section event-text-settings">
      <h3>{t("Termine in Kalender-Apps", "Events in calendar apps")}</h3>
      <p className="muted small">
        {t(
          "Was Termine neben dem Titel zeigen – im Abo, über CalDAV und in der Kalender-Synchronisierung. Jede Person sieht nur Eigenschaften, die sie lesen darf.",
          "What events show besides the title – in the subscription, over CalDAV and in the calendar sync. Everyone only sees properties they may read.",
        )}
      </p>
      <PropertyPicker
        label={t("Im Termin-Titel", "In the event title")}
        ids={config.title || []}
        choices={choices}
        disabled={disabled}
        onChange={(title) => update({ title })}
      />
      {titleFields.length > 0 && (
        <>
          <label>
            {t("Darstellung im Titel", "Style in the title")}
            <Select
              aria-label={t("Darstellung im Titel", "Style in the title")}
              disabled={disabled}
              value={style}
              onChange={(e) => {
                const value = e.target.value;
                if (value === "brackets" || value === "hash" || value === "suffix") update({ style: value });
              }}
            >
              <option value="brackets">{t("[POST] Titel", "[POST] Title")}</option>
              <option value="hash">{t("#POST Titel", "#POST Title")}</option>
              <option value="suffix">{t("Titel (POST)", "Title (POST)")}</option>
            </Select>
          </label>
          <p className="muted small wrap-anywhere" role="status">
            {t(`Beispiel: ${preview}`, `Example: ${preview}`)}
          </p>
        </>
      )}
      <PropertyPicker
        label={t("In der Beschreibung", "In the description")}
        ids={config.description || []}
        choices={choices}
        disabled={disabled}
        onChange={(description) => update({ description })}
      />
      <label className="checkbox-label">
        <input type="checkbox" disabled={disabled} checked={!!config.text} onChange={(e) => update({ text: e.target.checked })} />
        {t("Text des Eintrags in der Beschreibung (Abo und CalDAV; gekürzt)", "The record's text in the description (subscription and CalDAV; shortened)")}
      </label>
      <div className="mt-4" role="group" aria-label={t("Ort und Teilnehmer", "Location and attendees")}>
        <h4 className="mx-0 mt-3 mb-1.5 text-sm">{t("Ort und Teilnehmer (Synchronisierung mit CalDAV)", "Location and attendees (sync with CalDAV)")}</h4>
        <p className="muted small">
          {t(
            "Nur für die Kalender-Synchronisierung mit einem CalDAV-Kalender. Ein Ort, der im Kalender geändert wird, kommt in die Eigenschaft zurück.",
            "Only for the calendar sync with a CalDAV calendar. A location changed in the calendar comes back into the property.",
          )}
        </p>
        <label>
          {t("Ort", "Location")}
          <Select
            aria-label={t("Ort", "Location")}
            disabled={disabled}
            value={config.location && places.some((f) => f.id === config.location) ? config.location : ""}
            onChange={(e) => update({ location: e.target.value || undefined })}
          >
            <option value="">{t("Kein Ort", "No location")}</option>
            {places.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            disabled={disabled || !guestChoices.length}
            checked={invite}
            onChange={(e) => {
              setInviting(e.target.checked);
              if (!e.target.checked) update({ attendees: undefined });
            }}
          />
          {t("Teilnehmer eintragen", "Add attendees")}
        </label>
        {!guestChoices.length && (
          <p className="muted small">
            {t("Dafür braucht die Datenbank eine E-Mail-, Personen- oder Relations-Eigenschaft.", "This needs an e-mail, person or relation property in the database.")}
          </p>
        )}
        {invite && guestChoices.length > 0 && (
          <>
            <p className="callout warning mx-0 my-2" role="note">
              {t(
                "Der Kalender-Server kann Einladungen an diese Adressen verschicken.",
                "Your calendar server may send invitations to these addresses.",
              )}
            </p>
            <p className="muted small">
              {t(
                "K-Note trägt die Adressen als Teilnehmer ein und dein Kalender-Konto als Organisator, wenn der Server dessen Adresse nennt. Nur dann verschickt ein Server mit Terminplanung (RFC 6638) Einladungen und Änderungen – sonst stehen die Teilnehmer nur im Termin. Personen zählen mit ihrer E-Mail-Adresse, wenn du die Adressen der Mitglieder sehen darfst; Relationen mit der ersten E-Mail-Eigenschaft des verknüpften Eintrags. Höchstens 100 Teilnehmer, ungültige Adressen werden übersprungen. Antworten der Eingeladenen ändern die Liste nicht; im Kalender hinzugefügte oder entfernte Adressen kommen in die erste E-Mail-Eigenschaft zurück.",
                "K-Note adds the addresses as attendees and your calendar account as the organizer when the server names its address. Only then does a server with scheduling (RFC 6638) send invitations and updates – otherwise the attendees are only listed in the event. People count with their e-mail address if you may see members' addresses; relations with the first e-mail property of the linked record. At most 100 attendees; invalid addresses are skipped. Replies of the invitees do not change the list; addresses added or removed in the calendar come back into the first e-mail property.",
              )}
            </p>
            <PropertyPicker
              label={t("Teilnehmer aus", "Attendees from")}
              ids={config.attendees || []}
              choices={guestChoices}
              disabled={disabled}
              max={ATTENDEE_SOURCES}
              onChange={(attendees) => update({ attendees })}
            />
          </>
        )}
      </div>
    </div>
  );
}

// The chosen properties in order – drag them or use the arrows – and the
// others to add with a click.
function PropertyPicker({
  label,
  ids,
  choices,
  disabled,
  max = 10,
  onChange,
}: {
  label: string;
  ids: string[];
  choices: Field[];
  disabled: boolean;
  max?: number;
  onChange: (ids: string[]) => void;
}) {
  const t = useT();
  const [dragged, setDragged] = useState<string | null>(null);
  const chosen = ids.flatMap((id) => choices.filter((f) => f.id === id));
  const rest = choices.filter((f) => !ids.includes(f.id));
  const order = chosen.map((f) => f.id);
  const move = (id: string, to: number) => {
    const next = order.filter((x) => x !== id);
    next.splice(Math.max(0, Math.min(to, next.length)), 0, id);
    onChange(next);
  };
  return (
    <div role="group" aria-label={label}>
      <h4 className="mx-0 mt-3 mb-1.5 text-sm">{label}</h4>
      {chosen.length > 0 && (
        <ol className="mx-0 mt-0 mb-2 list-none p-0">
          {chosen.map((f, i) => (
            <li
              key={f.id}
              className={cn("flex items-center gap-1.5 px-0 py-1", dragged === f.id && "opacity-50")}
              draggable={!disabled}
              onDragStart={(e) => {
                setDragged(f.id);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", f.id);
              }}
              onDragOver={(e) => {
                if (dragged && dragged !== f.id) e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragged && dragged !== f.id) move(dragged, i);
                setDragged(null);
              }}
              onDragEnd={() => setDragged(null)}
            >
              <DotsSixVertical size={14} aria-hidden="true" className="flex-none cursor-grab text-muted-foreground" />
              <span className="min-w-0 flex-1 wrap-anywhere">{f.name}</span>
              <button
                type="button"
                className="icon-button"
                aria-label={t(`${f.name}: nach vorne`, `${f.name}: move up`)}
                disabled={disabled || i === 0}
                onClick={() => move(f.id, i - 1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={t(`${f.name}: nach hinten`, `${f.name}: move down`)}
                disabled={disabled || i === chosen.length - 1}
                onClick={() => move(f.id, i + 1)}
              >
                ↓
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label={t(`${f.name}: entfernen`, `${f.name}: remove`)}
                disabled={disabled}
                onClick={() => onChange(order.filter((x) => x !== f.id))}
              >
                <X size={14} />
              </button>
            </li>
          ))}
        </ol>
      )}
      {rest.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {rest.map((f) => (
            <button
              type="button"
              key={f.id}
              className="button compact"
              disabled={disabled || order.length >= max}
              aria-label={t(`${f.name} hinzufügen`, `Add ${f.name}`)}
              onClick={() => onChange([...order, f.id])}
            >
              <Plus size={13} aria-hidden="true" /> {f.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
