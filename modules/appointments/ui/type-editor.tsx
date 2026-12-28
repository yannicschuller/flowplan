"use client";
// One appointment type (#1655): what it is, when it can be booked, where it
// takes place, what visitors are asked and the rules of booking. Everything
// is saved together; what is already booked keeps its length and place.
import { useId, useState } from "react";
import { CalendarBlank, ChatCircleDots, HandHeart, MapPin, Plus, SlidersHorizontal, Timer, Trash, UsersThree } from "@phosphor-icons/react";
import type { Question, TimeRange, TypeConfig } from "@/modules/appointments/config";
import type { OwnAppointments, OwnType, TypeOpen } from "@/modules/appointments/manage";
import type { TeamMember, TeamType } from "@/modules/appointments/team";
import { APPOINTMENT_LIMITS, PLACE_KINDS, QUESTION_KINDS, WEEKDAYS, type PlaceKind, type QuestionKind, type Weekday } from "@/modules/appointments/shared";
import { newIdempotencyKey } from "@/modules/platform/idempotency-key";
import { OPTION_COLORS, isOptionColor } from "@/modules/shared/option-colors";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { colorLabel } from "@/modules/document-model/ui/color-label";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { DateField, deviceToday } from "@/modules/ui/ui/date-picker";
import { useT } from "@/modules/i18n/ui/i18n";
import { timeZones } from "@/modules/ui/ui/meeting-format";
import { Select } from "@/modules/ui/ui/select";
import { ChoiceCards, SettingsBlock, SettingsDialog, SettingsFooter, SettingsGroup, SettingsRow, SettingsSection, SettingsToggle } from "@/modules/settings-kit/ui/settings-dialog";
import { confirmOf, NumberField, SaveState, useSaveButton } from "@/modules/ui/ui/form-primitives";
import { api } from "@/modules/ui/ui/ui";
import { AfterTab } from "./after-settings";
import { HolidaySettings } from "./holiday-settings";
import { durationLabel } from "./labels";
import { ROW, ROW_NOTE, ROW_TEXT, TICK } from "./styles";

type Hosts = { together: boolean; hosts: TeamType["hosts"] };
type Draft = { name: string; slug: string; enabled: TypeOpen; config: TypeConfig } & Partial<Hosts>;
type Tab = "general" | "team" | "times" | "place" | "questions" | "booking" | "after";
type TabProps = { config: TypeConfig; set: (patch: Partial<TypeConfig>) => void };
const DURATIONS = [15, 20, 30, 45, 60, 90, 120];
const REMINDERS = [7 * 1440, 2 * 1440, 1440, 180, 60, 30, 15];
const WORKDAY: TimeRange = ["09:00", "17:00"];

// Of a team's type (#1656) also with whom it is: `members` of its page.
type EditorData = Pick<OwnAppointments, "base" | "rooms" | "calls" | "targets"> & { page: { slug: string } };
// `fresh`: just made with "Terminart hinzufügen" and still off: "Speichern"
// opens it for booking, closing without saving takes it away again.
export function TypeEditor({ type, data, members, fresh, onClose, onSaved }: { type: OwnType | TeamType; data: EditorData; members?: TeamMember[]; fresh?: boolean; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useT();
  const id = useId();
  const [tab, setTab] = useState<Tab>("general");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [isNew, setIsNew] = useState(!!fresh);
  const [status, run] = useSaveButton();
  const value: Draft = draft ?? { name: type.name, slug: type.slug, enabled: isNew || type.enabled, config: type.config, together: "hosts" in type ? type.together : undefined, hosts: "hosts" in type ? type.hosts : undefined };
  const change = (patch: Partial<Draft>) => setDraft({ ...value, ...patch });
  const set = (patch: Partial<TypeConfig>) => change({ config: { ...value.config, ...patch } });
  const save = () =>
    run(async () => {
      const { config, ...rest } = value;
      await api("/api/command", { action: "appointments.update", typeId: type.id, ...rest, name: rest.name.trim(), ...config });
      setIsNew(false);
      await onSaved();
      setDraft(null);
    });
  const drop = async () => {
    await api("/api/command", { action: "appointments.delete", typeId: type.id });
    await onSaved();
  };
  // Escape, the X, a click beside it, and "Verwerfen" of a new one.
  const close = async () => {
    if (draft && status.state !== "saving" && !(await confirmDanger(isNew ? t("Diese Terminart verwerfen? Sie ist noch nicht gespeichert.", "Discard this appointment type? It is not saved yet.") : t("Ungespeicherte Änderungen verwerfen?", "Discard unsaved changes?"), t("Verwerfen", "Discard")))) return;
    if (isNew && status.state !== "saving" && !(await run(async () => (await drop(), true)))) return;
    onClose();
  };
  const remove = async () => {
    if (!(await confirmDanger(t(`„${type.name}“ löschen? Was schon gebucht ist, bleibt gebucht.`, `Delete “${type.name}”? What is already booked stays booked.`), t("Löschen", "Delete")))) return;
    const gone = await run(async () => {
      await drop();
      return true;
    });
    if (gone) onClose();
  };
  return (
    <SettingsDialog
      title={value.name || type.name}
      subtitle={t("Terminart", "Appointment type")}
      onClose={() => close()}
      section={tab}
      onSection={setTab}
      sections={[
        { id: "general", label: t("Allgemein", "General"), icon: SlidersHorizontal },
        ...(members ? [{ id: "team" as const, label: t("Team", "Team"), icon: UsersThree }] : []),
        { id: "times", label: t("Zeiten", "Times"), icon: CalendarBlank },
        { id: "place", label: t("Ort", "Place"), icon: MapPin },
        { id: "questions", label: t("Fragen", "Questions"), icon: ChatCircleDots },
        { id: "booking", label: t("Buchen", "Booking"), icon: Timer },
        { id: "after", label: t("Danach", "Afterwards||appointment"), icon: HandHeart },
      ]}
      footer={
        draft || isNew || status.state !== "idle" ? (
          <SettingsFooter text={status.state === "idle" ? isNew ? t("Noch nicht gespeichert, erst danach buchbar", "Not saved yet, bookable only afterwards") : t("Ungespeicherte Änderungen", "Unsaved changes") : <SaveState status={status} errorOnly />}>
            {(draft || isNew) && (
              <button type="button" className="button" onClick={() => (isNew ? close() : setDraft(null))}>
                {t("Verwerfen", "Discard")}
              </button>
            )}
            {(draft || isNew || status.state !== "error") && (
              <ConfirmButton className="button primary" state={confirmOf(status)} done={t("Gespeichert", "Saved")} disabled={status.state === "saving" || !value.name.trim()} onClick={() => (draft || isNew ? save() : undefined)}>
                {t("Speichern", "Save")}
              </ConfirmButton>
            )}
          </SettingsFooter>
        ) : undefined
      }
    >
      {tab === "general" && (
        <SettingsSection title={t("Allgemein", "General")}>
          <SettingsGroup title={t("Wer sie buchen kann", "Who can book it")}>
            <SettingsBlock>
              <ChoiceCards
                name={`${id}-open`}
                label={t("Wer sie buchen kann", "Who can book it")}
                value={value.enabled === "link" ? "link" : value.enabled ? "on" : "off"}
                options={[
                  { value: "on", title: t("Alle mit der Adresse", "Everyone with the address"), hint: t("Die Terminart steht auf der Buchungsseite.", "The type is on the booking page.") },
                  { value: "link", title: t("Nur mit Einmal-Link", "One-time link only"), hint: t("Sie steht nicht auf der Buchungsseite, und ihre Adresse gibt es für andere nicht.", "It is not on the booking page, and its address does not exist for others.") },
                  { value: "off", title: t("Niemand", "Nobody"), hint: t("Auch Einmal-Links gehen dann nicht. Was gebucht ist, bleibt.", "One-time links don't work then either. What is booked stays.") },
                ]}
                onPick={(open) => change({ enabled: open === "link" ? "link" : open === "on" })}
              />
            </SettingsBlock>
          </SettingsGroup>
          <SettingsGroup>
            <SettingsRow label={t("Name", "Name")} htmlFor={`${id}-name`}>
              <input id={`${id}-name`} maxLength={120} value={value.name} onChange={(e) => change({ name: e.target.value })} />
            </SettingsRow>
            <SettingsRow label={t("Beschreibung", "Description")} htmlFor={`${id}-text`} wide>
              <textarea id={`${id}-text`} rows={3} maxLength={APPOINTMENT_LIMITS.description} value={value.config.description} onChange={(e) => set({ description: e.target.value })} />
            </SettingsRow>
            <SettingsRow label={t("Dauer", "Duration")} htmlFor={`${id}-length`}>
              <Select id={`${id}-length`} value={String(value.config.duration)} onChange={(e) => set({ duration: Number(e.target.value) })}>
                {[...new Set([...DURATIONS, value.config.duration])]
                  .sort((a, b) => a - b)
                  .map((m) => (
                    <option key={m} value={m}>
                      {durationLabel(m, t)}
                    </option>
                  ))}
              </Select>
            </SettingsRow>
            <SettingsRow label={t("Farbe", "Colour")} htmlFor={`${id}-color`}>
              <Select id={`${id}-color`} value={value.config.color} onChange={(e) => isOptionColor(e.target.value) && set({ color: e.target.value })}>
                {OPTION_COLORS.map((c) => (
                  <option key={c} value={c}>
                    {colorLabel(c, t)}
                  </option>
                ))}
              </Select>
            </SettingsRow>
            <SettingsRow label={t("Ende der Adresse", "End of the address")} htmlFor={`${id}-slug`} hint={value.enabled === "link" ? t("Gilt, sobald die Terminart auf der Buchungsseite steht.", "Applies once the type is on the booking page.") : <span className="wrap-anywhere">{`${data.base}${data.page.slug}/${value.slug}`}</span>}>
              <input id={`${id}-slug`} maxLength={60} autoComplete="off" spellCheck={false} value={value.slug} onChange={(e) => change({ slug: e.target.value })} />
            </SettingsRow>
          </SettingsGroup>
          <SettingsGroup danger>
            <SettingsRow label={t("Terminart löschen", "Delete appointment type")} hint={t("Was schon gebucht ist, bleibt gebucht.", "What is already booked stays booked.")}>
              <button type="button" className="button danger" onClick={remove}>
                {t("Löschen", "Delete")}
              </button>
            </SettingsRow>
          </SettingsGroup>
        </SettingsSection>
      )}
      {tab === "team" && members && <TeamTab together={!!value.together} hosts={value.hosts ?? []} members={members} change={change} />}
      {tab === "times" && <TimesTab config={value.config} set={set} />}
      {tab === "place" && <PlaceTab config={value.config} set={set} data={data} />}
      {tab === "questions" && <QuestionsTab config={value.config} set={set} address={type.enabled === "link" ? `${data.base}link/…` : `${data.base}${data.page.slug}/${type.slug}`} />}
      {tab === "booking" && <BookingTab targets={data.targets} config={value.config} set={set} />}
      {tab === "after" && <AfterTab config={value.config} set={set} />}
    </SettingsDialog>
  );
}

// A team's type: together or in turn, and with whom (#1656).
function TeamTab({ together, hosts, members, change }: Hosts & { members: TeamMember[]; change: (patch: Partial<Hosts>) => void }) {
  const t = useT();
  const id = useId();
  const people = members.filter((m) => m.hosts);
  return (
    <SettingsSection title={t("Team", "Team")} hint={t("Ob ein Mitglied frei ist, prüft K-Note selbst. Niemand sieht hier, wann oder warum jemand keine Zeit hat.", "K-Note checks by itself whether a member is free. Nobody sees here when or why somebody has no time.")}>
      <SettingsGroup title={t("Mit wem der Termin ist", "Whom the appointment is with")}>
        <SettingsBlock>
          <ChoiceCards
            name={`${id}-mode`}
            label={t("Mit wem der Termin ist", "Whom the appointment is with")}
            value={together ? "together" : "turn"}
            options={[
              { value: "turn", title: t("Reihum", "In turn"), hint: t("Buchbar, wenn mindestens ein Mitglied frei ist. K-Note verteilt gleichmäßig.", "Bookable when at least one member is free. K-Note spreads the bookings evenly.") },
              { value: "together", title: t("Gemeinsam", "Together||appointment"), hint: t("Buchbar, wenn alle ausgewählten Mitglieder frei sind.", "Bookable when all chosen members are free.") },
            ]}
            onPick={(mode) => change({ together: mode === "together" })}
          />
        </SettingsBlock>
      </SettingsGroup>
      <SettingsGroup title={t("Mitglieder", "Members")}>
        <SettingsBlock>
          {people.length ? (
            <ul className="m-0 list-none p-0">
              {people.map((m) => {
                const host = hosts.find((h) => h.id === m.id);
                return (
                  <li key={m.id} className={ROW}>
                    <label className={`${TICK} flex-[1_1_12rem]`}>
                      <input type="checkbox" checked={!!host} onChange={(e) => change({ hosts: e.target.checked ? [...hosts, { id: m.id, priority: 1 }] : hosts.filter((h) => h.id !== m.id) })} />
                      <span className={ROW_TEXT}>
                        {m.name}
                        {!m.agreed && <small className={ROW_NOTE}>{t("Hat noch nicht zugestimmt", "Has not agreed yet")}</small>}
                      </span>
                    </label>
                    {host && !together && (
                      <Select aria-label={t(`Vorrang: ${m.name}`, `Priority: ${m.name}`)} value={String(host.priority)} onChange={(e) => change({ hosts: hosts.map((h) => (h.id === m.id ? { ...h, priority: Number(e.target.value) } : h)) })}>
                        <option value="2">{t("Zuerst", "First||priority")}</option>
                        <option value="1">{t("Normal", "Normal")}</option>
                        <option value="0">{t("Nur wenn sonst niemand kann", "Only if nobody else can")}</option>
                      </Select>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="muted">{t("Füge zuerst auf der Teamseite Mitglieder hinzu.", "Add members on the team page first.")}</p>
          )}
        </SettingsBlock>
      </SettingsGroup>
    </SettingsSection>
  );
}

// "Von 09:00 bis 12:00", several a day. From, to and the bin stay on one line:
// the fields give way, on a phone without the clock, which would cut off "AM"
// (a tap on the field opens the picker).
const TIME = "w-auto min-w-0 flex-[0_1_auto] px-2 ldap-narrow:[&::-webkit-calendar-picker-indicator]:hidden";
function Ranges({ label, value, onChange }: { label: string; value: TimeRange[]; onChange: (next: TimeRange[]) => void }) {
  const t = useT();
  const add = () => {
    const last = value.at(-1);
    const from = last && last[1] < "22:00" ? last[1] : "";
    onChange([...value, last ? [from || "22:00", from ? `${String(Math.min(23, Number(from.slice(0, 2)) + 2)).padStart(2, "0")}:${from.slice(3)}` : "23:00"] : WORKDAY]);
  };
  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2" role="group" aria-label={label}>
      {value.map((r, i) => (
        <span key={i} className="flex max-w-full items-center gap-1">
          <input type="time" className={TIME} aria-label={t("Von", "From")} value={r[0]} onChange={(e) => e.target.value && onChange(value.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} />
          <span aria-hidden>–</span>
          {/* Midnight as an end is 24:00; the field knows 00:00 only. */}
          <input type="time" className={TIME} aria-label={t("Bis", "To||range")} value={r[1] === "24:00" ? "00:00" : r[1]} onChange={(e) => e.target.value && onChange(value.map((x, j) => (j === i ? [x[0], e.target.value === "00:00" ? "24:00" : e.target.value] : x)))} />
          <button type="button" className="icon-button" aria-label={t("Zeit entfernen", "Remove time")} title={t("Zeit entfernen", "Remove time")} onClick={() => onChange(value.filter((_, j) => j !== i))}>
            <Trash size={16} aria-hidden />
          </button>
        </span>
      ))}
      {!value.length && <span className="muted">{t("Nichts frei", "Nothing free")}</span>}
      {value.length < APPOINTMENT_LIMITS.ranges && (
        <button type="button" className="icon-button" aria-label={t(`Zeit hinzufügen: ${label}`, `Add time: ${label}`)} title={t("Zeit hinzufügen", "Add time")} onClick={add}>
          <Plus size={16} aria-hidden />
        </button>
      )}
    </div>
  );
}

function TimesTab({ config, set }: TabProps) {
  const t = useT();
  const id = useId();
  const names = [t("Montag", "Monday"), t("Dienstag", "Tuesday"), t("Mittwoch", "Wednesday"), t("Donnerstag", "Thursday"), t("Freitag", "Friday"), t("Samstag", "Saturday"), t("Sonntag", "Sunday")];
  const zones = [...new Set([config.timeZone, ...timeZones()])];
  const day = (d: Weekday, ranges: TimeRange[]) => set({ weekly: { ...config.weekly, [d]: ranges } });
  return (
    <SettingsSection title={t("Zeiten", "Times")} hint={t("Wann du grundsätzlich Zeit hast. Was in deinen Kalendern steht, fällt von selbst weg.", "When you generally have time. Whatever is in your calendars drops out by itself.")}>
      <SettingsGroup title={t("Jede Woche", "Every week")}>
        {WEEKDAYS.map((d, i) => (
          <SettingsRow key={d} label={names[i]} wide>
            <Ranges label={names[i]} value={config.weekly[d] ?? []} onChange={(ranges) => day(d, ranges)} />
          </SettingsRow>
        ))}
        <SettingsRow label={t("Zeitzone", "Time zone")} htmlFor={`${id}-zone`}>
          <Select id={`${id}-zone`} value={config.timeZone} onChange={(e) => set({ timeZone: e.target.value })}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </Select>
        </SettingsRow>
      </SettingsGroup>
      <HolidaySettings config={config} set={set} />
      <SettingsGroup title={t("Einzelne Tage", "Single days")}>
        {config.exceptions.map((e, i) => {
          const put = (patch: Partial<typeof e>) => set({ exceptions: config.exceptions.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
          return (
            <SettingsBlock key={i} className="flex flex-wrap items-center gap-2">
              <DateField label={t("Tag", "Day")} value={e.date} onChange={(date) => date && put({ date })} />
              <Ranges label={e.date} value={e.ranges} onChange={(ranges) => put({ ranges })} />
              <button type="button" className="text-button" onClick={() => set({ exceptions: config.exceptions.filter((_, j) => j !== i) })}>
                {t("Tag entfernen", "Remove day")}
              </button>
            </SettingsBlock>
          );
        })}
        <SettingsBlock>
          <small>{t("Für einen Tag andere Zeiten, oder gar keine: zum Beispiel Urlaub.", "Other times for one day, or none at all: a holiday, for example.")}</small>
          {config.exceptions.length < APPOINTMENT_LIMITS.exceptions && (
            <button type="button" className="button compact justify-self-start" onClick={() => set({ exceptions: [...config.exceptions, { date: deviceToday(), ranges: [] }] })}>
              <Plus size={16} aria-hidden /> {t("Tag hinzufügen", "Add day")}
            </button>
          )}
        </SettingsBlock>
      </SettingsGroup>
    </SettingsSection>
  );
}

function PlaceTab({ config, set, data }: TabProps & { data: EditorData }) {
  const t = useT();
  const id = useId();
  const { kind, value } = config.place;
  const titles = {
    call: { title: t("Anruf in K-Note", "Call in K-Note"), hint: data.calls ? t("Mit einem eigenen Gastlink je Termin.", "With a guest link of its own for each appointment.") : t("Dafür müssen Anrufe und Gastlinks in diesem Arbeitsbereich an sein.", "Calls and guest links must be on in this workspace for this.") },
    link: { title: t("Eigener Link", "Your own link"), hint: t("Zum Beispiel dein fester Videoraum.", "Your permanent video room, for example.") },
    phone: { title: t("Telefon", "Phone"), hint: t("Du rufst an, oder du wirst angerufen.", "You call, or you are called.") },
    address: { title: t("Vor Ort", "In person"), hint: t("Eine Adresse.", "An address.") },
  } satisfies { [kind in PlaceKind]: { title: string; hint: string } };
  return (
    <SettingsSection title={t("Ort", "Place")} hint={t("Auf der Seite steht nur die Art des Ortes. Link, Nummer oder Adresse stehen in der E-Mail, sobald der Termin fest ist.", "The page only shows which kind of place it is. The link, number or address is in the e-mail once the appointment is firm.")}>
      <ChoiceCards
        name={`${id}-kind`}
        label={t("Ort", "Place")}
        compact
        value={kind}
        options={PLACE_KINDS.map((k) => ({ value: k, ...titles[k], disabled: k === "call" && !data.calls && kind !== "call" }))}
        onPick={(k) => set({ place: { kind: k, value: k === kind ? value : "" } })}
      />
      {kind !== "call" && (
        <SettingsGroup>
          <SettingsRow
            wide
            htmlFor={`${id}-value`}
            label={kind === "link" ? t("Link", "Link") : kind === "phone" ? t("Deine Nummer", "Your number") : t("Adresse", "Address")}
            hint={kind === "phone" ? t("Leer: Du rufst an, und die Seite fragt nach der Nummer.", "Empty: you call, and the page asks for the number.") : undefined}
          >
            <input id={`${id}-value`} type={kind === "link" ? "url" : kind === "phone" ? "tel" : "text"} maxLength={500} autoComplete="off" placeholder={kind === "link" ? "https://" : undefined} value={value} onChange={(e) => set({ place: { kind, value: e.target.value } })} />
          </SettingsRow>
        </SettingsGroup>
      )}
      {(data.rooms.length > 0 || config.roomId) && (
        <SettingsGroup>
          <SettingsRow label={t("Raum", "Room")} htmlFor={`${id}-room`} hint={t("Wird mitgebucht. Frei ist dann nur, wann auch der Raum frei ist.", "Booked along with it. Only times when the room is free too are offered.")}>
            <Select id={`${id}-room`} value={config.roomId ?? ""} onChange={(e) => set({ roomId: e.target.value || null })}>
              <option value="">{t("Kein Raum", "No room")}</option>
              {data.rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </SettingsRow>
        </SettingsGroup>
      )}
    </SettingsSection>
  );
}

function QuestionsTab({ config, set, address }: TabProps & { address: string }) {
  const t = useT();
  const id = useId();
  const kinds = { short: t("Kurzer Text", "Short text"), long: t("Langer Text", "Long text"), choice: t("Auswahl", "Choice"), phone: t("Telefonnummer", "Phone number") } satisfies { [kind in QuestionKind]: string };
  const put = (i: number, patch: Partial<Question>) => set({ questions: config.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) });
  return (
    <SettingsSection title={t("Fragen", "Questions")} hint={t("Nach Name und E-Mail-Adresse fragt die Seite immer.", "The page always asks for a name and an e-mail address.")}>
      {config.questions.map((q, i) => (
        <SettingsGroup key={q.id} title={t(`Frage ${i + 1}`, `Question ${i + 1}`)}>
          <SettingsRow label={t("Frage", "Question")} htmlFor={`${id}-${q.id}-label`} wide>
            <input id={`${id}-${q.id}-label`} maxLength={200} value={q.label} onChange={(e) => put(i, { label: e.target.value })} />
          </SettingsRow>
          <SettingsRow label={t("Antwort", "Answer")} htmlFor={`${id}-${q.id}-kind`}>
            <Select id={`${id}-${q.id}-kind`} value={q.kind} onChange={(e) => put(i, { kind: QUESTION_KINDS.find((k) => k === e.target.value) ?? q.kind, options: e.target.value === "choice" && !q.options.length ? [t("Ja", "Yes"), t("Nein", "No")] : q.options })}>
              {QUESTION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {kinds[k]}
                </option>
              ))}
            </Select>
          </SettingsRow>
          {q.kind === "choice" && (
            <SettingsRow label={t("Antworten, eine je Zeile", "Answers, one per line")} htmlFor={`${id}-${q.id}-options`} wide>
              <OptionLines id={`${id}-${q.id}-options`} value={q.options} onChange={(options) => put(i, { options })} />
            </SettingsRow>
          )}
          <SettingsToggle label={t("Muss beantwortet werden", "Must be answered")} checked={q.required} onChange={(required) => put(i, { required })} />
          <SettingsBlock>
            <button type="button" className="text-button justify-self-start" onClick={() => set({ questions: config.questions.filter((_, j) => j !== i) })}>
              {t("Frage entfernen", "Remove question")}
            </button>
          </SettingsBlock>
        </SettingsGroup>
      ))}
      {config.questions.length < APPOINTMENT_LIMITS.questions && (
        <button type="button" className="button self-start justify-self-start" onClick={() => set({ questions: [...config.questions, { id: newIdempotencyKey().slice(0, 40), label: t("Worum geht es?", "What is it about?"), kind: "short", required: false, options: [] }] })}>
          <Plus size={16} aria-hidden /> {t("Frage hinzufügen", "Add question")}
        </button>
      )}
      <SettingsGroup title={t("Im Link schon ausfüllen", "Fill in through the link")}>
        <SettingsBlock>
          <small>{t("Hänge an, was du schon weißt. q1 ist die erste Frage. Alles steht im Formular und lässt sich dort ändern.", "Add what you already know. q1 is the first question. Everything is in the form and can be changed there.")}</small>
          <code className="wrap-anywhere">{`${address}#name=Eva&email=eva@example.com${config.questions.length ? "&q1=…" : ""}`}</code>
        </SettingsBlock>
      </SettingsGroup>
    </SettingsSection>
  );
}
// The lines as typed – empty ones too – while the list gets the real ones.
function OptionLines({ id, value, onChange }: { id: string; value: string[]; onChange: (options: string[]) => void }) {
  const [text, setText] = useState(value.join("\n"));
  return (
    <textarea
      id={id}
      rows={4}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange([...new Set(e.target.value.split("\n").map((l) => l.trim().slice(0, 200)).filter(Boolean))].slice(0, APPOINTMENT_LIMITS.options));
      }}
    />
  );
}

function BookingTab({ config, set, targets }: TabProps & { targets: OwnAppointments["targets"] }) {
  const t = useT();
  const id = useId();
  const before = (m: number) => (m % 1440 === 0 ? (m === 1440 ? t("1 Tag vorher", "1 day before") : t(`${m / 1440} Tage vorher`, `${m / 1440} days before`)) : t(`${durationLabel(m, t)} vorher`, `${durationLabel(m, t)} before`));
  const minutes = t("Min.", "min");
  const number = (label: string, hint: string, key: "bufferBefore" | "bufferAfter" | "horizon" | "perDay", unit: string, max: number, min = 0) => (
    <SettingsRow label={label} hint={hint} htmlFor={`${id}-${key}`}>
      <NumberField id={`${id}-${key}`} label={label} unit={unit} min={min} max={max} required value={config[key]} onChange={(n) => n !== null && set({ [key]: n })} />
    </SettingsRow>
  );
  return (
    <SettingsSection title={t("Buchen", "Booking")}>
      <SettingsGroup>
        <SettingsToggle
          label={t("Erst nach einem Klick in der E-Mail fest", "Firm only after a click in the e-mail")}
          hint={t("Die Zeit ist so lange reserviert, höchstens 15 Minuten. Das hält falsche Adressen und Spam ab.", "The time is held until then, for 15 minutes at most. This keeps wrong addresses and spam out.")}
          checked={config.confirm}
          onChange={(confirm) => set({ confirm })}
        />
      </SettingsGroup>
      <SettingsGroup title={t("Abstand und Grenzen", "Gaps and limits")}>
        {number(t("Pause davor", "Gap before"), t("Bleibt vor dem Termin frei.", "Stays free before the appointment."), "bufferBefore", minutes, 240)}
        {number(t("Pause danach", "Gap after"), t("Bleibt nach dem Termin frei.", "Stays free after the appointment."), "bufferAfter", minutes, 240)}
        <SettingsRow label={t("Vorlauf", "Notice||booking")} hint={t("So lange vorher muss gebucht werden.", "How long before it has to be booked.")} htmlFor={`${id}-notice`}>
          <NumberField id={`${id}-notice`} label={t("Vorlauf", "Notice||booking")} unit={t("Std.", "h")} min={0} max={1440} required value={Math.round(config.notice / 60)} onChange={(n) => n !== null && set({ notice: n * 60 })} />
        </SettingsRow>
        {number(t("Wie weit im Voraus", "How far ahead"), t("Danach bietet die Seite nichts mehr an.", "The page offers nothing after that."), "horizon", t("Tage", "days"), 365, 1)}
        {number(t("Höchstens am Tag", "At most per day"), t("0: so viele, wie passen.", "0: as many as fit."), "perDay", t("Termine", "appointments"), 100)}
      </SettingsGroup>
      <SettingsGroup title={t("Erinnerungen", "Reminders")}>
        <SettingsBlock>
          <small>{t("E-Mails an die Person, die gebucht hat.", "E-mails to the person who booked.")}</small>
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1" role="group" aria-label={t("Erinnerungen", "Reminders")}>
            {[...new Set([...REMINDERS, ...config.reminders])]
              .sort((a, b) => b - a)
              .map((m) => (
                <label key={m} className={TICK}>
                  <input type="checkbox" checked={config.reminders.includes(m)} disabled={!config.reminders.includes(m) && config.reminders.length >= APPOINTMENT_LIMITS.reminders} onChange={(e) => set({ reminders: e.target.checked ? [...config.reminders, m] : config.reminders.filter((x) => x !== m) })} />
                  {before(m)}
                </label>
              ))}
          </span>
        </SettingsBlock>
      </SettingsGroup>
      {(targets.length > 0 || config.contact) && (
        <SettingsGroup title={t("Kontakte", "Contacts")}>
          <SettingsRow label={t("Besucher eintragen in", "Enter visitors in")} htmlFor={`${id}-contact`} hint={t("Name, E-Mail-Adresse und Telefonnummer. Wer mit dieser E-Mail-Adresse schon da ist, wird nicht doppelt angelegt, nur Leeres wird ergänzt.", "Name, e-mail address and phone number. Nobody is added twice under the same e-mail address, only what is empty is filled in.")}>
            <Select id={`${id}-contact`} value={config.contact?.pageId ?? ""} onChange={(e) => set({ contact: e.target.value ? { pageId: e.target.value } : null })}>
              <option value="">{t("Nicht eintragen", "Do not enter")}</option>
              {config.contact && !targets.some((x) => x.id === config.contact?.pageId) && <option value={config.contact.pageId}>{t("Datenbank ohne Zugriff", "Database without access")}</option>}
              {targets.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.title || t("Ohne Titel", "Untitled")}
                </option>
              ))}
            </Select>
          </SettingsRow>
          {config.contact && (
            <SettingsBlock>
              <small>
                {config.confirm
                  ? t("Eingetragen wird mit den Rechten dessen, der den Termin hat. Wer in dieser Datenbank nicht schreiben darf, trägt auch niemanden ein.", "Entered with the rights of whoever has the appointment. Those who may not write to this database enter nobody.")
                  : t("Ohne den Klick in der E-Mail ist die Adresse ungeprüft. Dann kommen nur neue Besucher dazu, an vorhandenen Einträgen ändert sich nichts.", "Without the click in the e-mail the address is not checked. Then only new visitors are added and existing entries stay unchanged.")}
              </small>
            </SettingsBlock>
          )}
        </SettingsGroup>
      )}
    </SettingsSection>
  );
}
