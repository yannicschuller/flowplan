"use client";
// One display (#1473): its name, kind, room and look, its content, its
// times, and what an administrator does to the screen right now (message,
// identify, reload, remove). General, content and times are saved together
// with the dialog's button; the actions work at once. A member's own display
// (`view.own`, #1516) has no kind, no room and no presenting.
import { useId, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, CalendarBlank, PencilSimple, PlayCircle, Plus, SlidersHorizontal, Trash, WarningCircle, Wrench } from "@phosphor-icons/react";
import type { AdminDisplay, AdminDisplayItem, AdminDisplays } from "@/lib/displays/admin";
import type { DisplayWindow } from "@/lib/displays/schedule";
import { newIdempotencyKey } from "@/lib/idempotency-key";
import { LANGUAGES, LOCALES } from "@/lib/i18n";
import { ConfirmButton } from "../../../confirm-button";
import { useAfterMove } from "../../../focus-after";
import { useT } from "../../../i18n";
import { confirmDanger, confirmDiscard } from "../../../confirm-dialog";
import { Select } from "../../../select";
import { Segmented, SettingsBlock, SettingsDialog, SettingsFooter, SettingsGroup, SettingsRow, SettingsSection, SettingsToggle } from "../../../settings-dialog";
import { useReportDirty } from "../../../settings-draft";
import { SaveState, StatusBadge, useSaveState, confirmOf, useSaveButton } from "../../../settings-ui";
import { showNotice } from "../../../ui";
import { ItemForm, type ItemDraft } from "./item-form";
import { itemName, kindNames, roomOpenTo, typeNames } from "./names";

type Post = (body: Record<string, unknown>) => Promise<unknown>;
type Tab = "general" | "content" | "times" | "actions";
type General = { name: string; kind: AdminDisplay["kind"]; roomId: string; appearance: AdminDisplay["appearance"]; lang: string; zone: string; screenShare: boolean; present: boolean; receiveCalls: boolean };
// `assign`: "show as me"; `fresh`: not stored yet.
type Item = AdminDisplayItem & { assign?: boolean; fresh?: boolean };
type Content = { rotateSeconds: number; items: Item[]; schedule: AdminDisplay["schedule"] };

const generalOf = (d: AdminDisplay): General => ({ name: d.name, kind: d.kind, roomId: d.room?.id ?? "", appearance: d.appearance, lang: d.lang ?? "", zone: d.zone, screenShare: d.screenShare, present: d.present, receiveCalls: d.receiveCalls });
const contentOf = (d: AdminDisplay): Content => ({ rotateSeconds: d.rotateSeconds, items: d.items, schedule: d.schedule });
const WORKDAYS = [1, 2, 3, 4, 5];

export function DisplayEditor({ display, view, endpoint, post, onClose }: { display: AdminDisplay; view: AdminDisplays; endpoint: string; post: Post; onClose: () => void }) {
  const t = useT();
  const [tab, setTab] = useState<Tab>(display.items.length ? "general" : "content");
  const [general, setGeneral] = useState<General | null>(null);
  const [content, setContent] = useState<Content | null>(null);
  // Something the open section holds that is not in the drafts yet.
  const [typed, setTyped] = useState(false);
  const [status, run] = useSaveButton();
  const shownGeneral = general ?? generalOf(display);
  const shownContent = content ?? contentOf(display);
  const dirty = !!general || !!content;
  const differs = (draft: object | null, stored: object) => !!draft && JSON.stringify(draft) !== JSON.stringify(stored);
  const save = () =>
    run(async () => {
      if (general) {
        await post({ action: "save", id: display.id, ...general, name: general.name.trim(), roomId: general.roomId || null, lang: general.lang || null });
        setGeneral(null);
      }
      if (content) {
        await post({
          action: "content",
          id: display.id,
          rotateSeconds: content.rotateSeconds,
          schedule: content.schedule,
          items: content.items.map((i) => ({ ...(i.fresh ? {} : { id: i.id }), type: i.type, config: i.config, seconds: i.seconds, slot: i.slot, assign: !!i.assign })),
        });
        setContent(null);
      }
    });
  return (
    <SettingsDialog
      title={display.name}
      subtitle={[view.own ? "" : kindNames(t)[display.kind], display.workspace?.name].filter(Boolean).join(" · ")}
      onClose={onClose}
      dirty={typed || differs(general, generalOf(display)) || differs(content, contentOf(display))}
      section={tab}
      onSection={async (next) => {
        if (next !== tab && (!typed || (await confirmDiscard()))) setTab(next);
      }}
      sections={[
        { id: "general", label: t("Allgemein", "General"), icon: SlidersHorizontal },
        { id: "content", label: t("Inhalte", "Content"), icon: PlayCircle },
        { id: "times", label: t("Zeiten", "Times"), icon: CalendarBlank },
        { id: "actions", label: t("Aktionen", "Actions"), icon: Wrench },
      ]}
      footer={
        dirty || status.state !== "idle" ? (
          <SettingsFooter text={status.state === "idle" ? t("Ungespeicherte Änderungen", "Unsaved changes") : <SaveState status={status} errorOnly />}>
            {dirty && (
              <button
                type="button"
                className="button"
                onClick={() => {
                  setGeneral(null);
                  setContent(null);
                }}
              >
                {t("Verwerfen", "Discard")}
              </button>
            )}
            {(dirty || status.state !== "error") && (
              <ConfirmButton className="button primary" state={confirmOf(status)} done={t("Gespeichert", "Saved")} disabled={status.state === "saving" || !shownGeneral.name.trim()} onClick={() => void (dirty && save())}>
                {t("Speichern", "Save")}
              </ConfirmButton>
            )}
          </SettingsFooter>
        ) : undefined
      }
    >
      {tab === "general" && <GeneralTab value={shownGeneral} onChange={(patch) => setGeneral({ ...shownGeneral, ...patch })} display={display} view={view} />}
      {tab === "content" && <ContentTab value={shownContent} onChange={(patch) => setContent({ ...shownContent, ...patch })} display={display} view={view} endpoint={endpoint} onTyped={setTyped} />}
      {tab === "times" && <TimesTab value={shownContent} zone={shownGeneral.zone} onChange={(patch) => setContent({ ...shownContent, ...patch })} />}
      {tab === "actions" && <ActionsTab display={display} post={post} onClose={onClose} onTyped={setTyped} />}
    </SettingsDialog>
  );
}

function GeneralTab({ value, onChange, display, view }: { value: General; onChange: (patch: Partial<General>) => void; display: AdminDisplay; view: AdminDisplays }) {
  const t = useT();
  const id = useId();
  const kinds = kindNames(t);
  const rooms = view.rooms.filter((r) => roomOpenTo(r, display.workspace?.id));
  const zones = useMemo(() => [...new Set([value.zone, "UTC", ...Intl.supportedValuesOf("timeZone")])], [value.zone]);
  return (
    <SettingsSection title={t("Allgemein", "General")}>
      <SettingsGroup>
        <SettingsRow label={t("Name", "Name")} htmlFor={`${id}-name`} hint={t("Steht auf dem Display, solange es nichts anderes zeigt.", "Shown on the display while it shows nothing else.")}>
          <input id={`${id}-name`} maxLength={80} value={value.name} onChange={(e) => onChange({ name: e.target.value })} />
        </SettingsRow>
        {!view.own && (
          <SettingsRow label={t("Art", "Kind")} htmlFor={`${id}-kind`}>
            <Select id={`${id}-kind`} value={value.kind} onChange={(e) => onChange({ kind: e.target.value as General["kind"] })}>
              {(["wall", "room", "door"] as const).map((k) => (
                <option key={k} value={k}>
                  {kinds[k]}
                </option>
              ))}
            </Select>
          </SettingsRow>
        )}
        {(rooms.length > 0 || value.roomId) && (
          <SettingsRow label={t("Raum", "Room")} htmlFor={`${id}-room`} hint={t("Buchungen, Check-in und Raumansicht.", "Bookings, check-in and the room view.")}>
            <Select id={`${id}-room`} value={value.roomId} onChange={(e) => onChange({ roomId: e.target.value })}>
              <option value="">{t("Kein Raum", "No room")}</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </SettingsRow>
        )}
      </SettingsGroup>
      {value.kind === "room" && (
        <SettingsGroup title={t("Bildschirm teilen", "Share screen")}>
          <SettingsToggle
            label={t("Laptops dürfen auf dieses Display teilen", "Laptops may share to this display")}
            hint={
              view.mediaServer
                ? t("Wer im Raum den Code auf dem Display eingibt, teilt seinen Bildschirm, auch ohne Konto. Der Code gilt einmal und höchstens 15 Minuten.", "Whoever enters the code on the display shares their screen, also without an account. The code works once and for 15 minutes at most.")
                : t("Dafür braucht die Instanz einen Medienserver (LiveKit).", "The instance needs a media server (LiveKit) for this.")
            }
            checked={value.screenShare}
            disabled={!view.mediaServer && !value.screenShare}
            onChange={(screenShare) => onChange({ screenShare })}
          />
        </SettingsGroup>
      )}
      {value.kind === "room" && !view.own && (
        <SettingsGroup title={t("Anrufe", "Calls")}>
          <SettingsToggle
            label={t("Anrufe dürfen an dieses Display gesendet werden", "Calls may be sent to this display")}
            hint={
              view.mediaServer
                ? t("Wer in einem Anruf ist und den Raum buchen darf, holt ihn mit einem Klick dazu, wenn er frei ist. Mikrofon und Kamera schaltet nur jemand im Raum ein.", "Whoever is in a call and may book the room brings it in with one click when it is free. Only somebody in the room switches the microphone and the camera on.")
                : t("Dafür braucht die Instanz einen Medienserver (LiveKit).", "The instance needs a media server (LiveKit) for this.")
            }
            checked={value.receiveCalls}
            disabled={!view.mediaServer}
            onChange={(receiveCalls) => onChange({ receiveCalls })}
          />
        </SettingsGroup>
      )}
      {!view.own && (
        <SettingsGroup title={t("Präsentieren", "Presenting")}>
          <SettingsToggle
            label={t("Zum Präsentieren freigeben", "Open for presenting")}
            hint={t("Mitglieder des Arbeitsbereichs dürfen ihre Dokumente und Whiteboards hier zeigen, mit ihren eigenen Rechten. Gäste nicht.", "Members of the workspace may show their documents and whiteboards here, with their own rights. Guests may not.")}
            checked={value.present}
            onChange={(present) => onChange({ present })}
          />
        </SettingsGroup>
      )}
      <SettingsGroup title={t("Darstellung", "Appearance")}>
        <SettingsRow label={t("Farbschema", "Colour scheme")}>
          <Segmented
            name={`${id}-look`}
            label={t("Farbschema", "Colour scheme")}
            value={value.appearance}
            options={[
              { value: "dark", title: t("Dunkel", "Dark") },
              { value: "light", title: t("Hell", "Light") },
              { value: "auto", title: t("Automatisch", "Automatic") },
            ]}
            onPick={(appearance) => onChange({ appearance })}
          />
        </SettingsRow>
        <SettingsRow label={t("Sprache", "Language")} htmlFor={`${id}-lang`}>
          <Select id={`${id}-lang`} value={value.lang} onChange={(e) => onChange({ lang: e.target.value })}>
            <option value="">{t("Wie das Gerät", "As the device")}</option>
            {LOCALES.map((l) => (
              <option key={l} value={l}>
                {LANGUAGES[l].name}
              </option>
            ))}
          </Select>
        </SettingsRow>
        <SettingsRow label={t("Zeitzone", "Time zone")} htmlFor={`${id}-zone`} hint={t("Für Uhrzeiten und den Zeitplan.", "For times and the schedule.")}>
          <Select id={`${id}-zone`} value={value.zone} onChange={(e) => onChange({ zone: e.target.value })}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </Select>
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  );
}

function ContentTab({ value, onChange, onTyped, display, view, endpoint }: { endpoint: string; onTyped: (typed: boolean) => void; value: Content; onChange: (patch: Partial<Content>) => void; display: AdminDisplay; view: AdminDisplays }) {
  const t = useT();
  const id = useId();
  const names = typeNames(t);
  // The form: a new item for a playlist, or a stored one's new content.
  const [editing, setEditing] = useState<{ slot: string; item: Item | null } | null>(null);
  const known = new Set(value.schedule.slots.map((s) => s.id));
  const slotOf = (item: Item) => (known.has(item.slot) ? item.slot : "");
  const playlists = [{ id: "", name: value.schedule.slots.length ? t("Sonst", "Otherwise") : t("Playlist", "Playlist") }, ...value.schedule.slots.map((s) => ({ id: s.id, name: `${s.name} · ${s.from}–${s.to}` }))];
  const put = (item: Item, patch: Partial<Item>) => onChange({ items: value.items.map((i) => (i.id === item.id ? { ...i, ...patch } : i)) });
  const moved = useAfterMove();
  // Among the items of the same playlist.
  const move = (item: Item, by: 1 | -1, pressed: Element) => {
    const peers = value.items.filter((i) => slotOf(i) === slotOf(item));
    const at = peers.indexOf(item) + by;
    const other = peers[at];
    if (!other) return;
    onChange({ items: value.items.map((i) => (i === item ? other : i === other ? item : i)) });
    moved(pressed, itemName(item, names, t), at, peers.length);
  };
  if (editing)
    return (
      <SettingsSection title={editing.item ? t("Inhalt ändern", "Change content") : t("Inhalt hinzufügen", "Add content")}>
        <ItemForm
          endpoint={endpoint}
          workspaceId={display.workspace?.id ?? ""}
          rooms={view.rooms.filter((r) => roomOpenTo(r, display.workspace?.id))}
          initial={editing.item}
          onTyped={onTyped}
          onCancel={() => setEditing(null)}
          onDone={(draft: ItemDraft) => {
            const item = editing.item;
            if (item) put(item, { ...draft, mine: true, sharedBy: null, unavailable: false });
            else onChange({ items: [...value.items, { ...draft, id: newIdempotencyKey(), fresh: true, seconds: null, slot: editing.slot, sharedBy: null, mine: true, unavailable: false }] });
            setEditing(null);
          }}
        />
      </SettingsSection>
    );
  return (
    <SettingsSection
      title={t("Inhalte", "Content")}
      hint={t(
        "Du gibst Inhalte mit deinen Leserechten frei: Verlierst du den Zugriff, verschwinden sie vom Display. Verschlüsselte und geschützte Seiten lassen sich nicht zeigen.",
        "You share content with your own read rights: if you lose access, it disappears from the display. Encrypted and protected pages can't be shown.",
      )}
    >
      {display.workspace && !display.workspace.member && (
        <p className="sd-note" role="note">
          {t(`Du bist kein Mitglied von „${display.workspace.name}“ und kannst nur Reihenfolge und Zeiten ändern.`, `You are not a member of “${display.workspace.name}” and can only change order and times.`)}
        </p>
      )}
      {playlists.map((playlist) => {
        const items = value.items.filter((i) => slotOf(i) === playlist.id);
        return (
          <SettingsGroup key={playlist.id} title={playlist.name} labelled>
            {items.map((item, index) => {
              const name = itemName(item, names, t);
              return (
                <SettingsBlock key={item.id} className="display-item">
                  <span className="display-item-text">
                    <strong>{name}</strong>
                    <small>
                      {names[item.type]}
                      {item.sharedBy && !item.mine ? ` · ${t(`geteilt von ${item.sharedBy.name}`, `shared by ${item.sharedBy.name}`)}` : ""}
                    </small>
                  </span>
                  {item.unavailable && !item.assign && <StatusBadge tone="warn">{t("Nicht verfügbar", "Unavailable")}</StatusBadge>}
                  {!item.mine && item.title !== null && display.workspace?.member && (
                    <button type="button" className="button compact display-add" aria-pressed={!!item.assign} onClick={() => put(item, { assign: !item.assign })}>
                      {t("Mit meinen Rechten zeigen", "Show with my rights")}
                    </button>
                  )}
                  <span className="display-item-tools">
                    <span className="number-field">
                      <input
                        type="number"
                        inputMode="numeric"
                        min={5}
                        max={3600}
                        aria-label={t(`Sekunden für ${name}`, `Seconds for ${name}`)}
                        placeholder={String(value.rotateSeconds)}
                        value={item.seconds ?? ""}
                        onChange={(e) => put(item, { seconds: e.target.value === "" ? null : Math.min(3600, Math.max(1, Math.round(Number(e.target.value)) || 1)) })}
                        onBlur={() => item.seconds !== null && item.seconds < 5 && put(item, { seconds: 5 })}
                      />
                      <span aria-hidden>{t("Sek.", "sec")}</span>
                    </span>
                    <button type="button" className="icon-button" aria-label={t(`${name} nach oben`, `Move ${name} up`)} disabled={!index} onClick={(e) => move(item, -1, e.currentTarget)}>
                      <ArrowUp size={16} aria-hidden />
                    </button>
                    <button type="button" className="icon-button" aria-label={t(`${name} nach unten`, `Move ${name} down`)} disabled={index === items.length - 1} onClick={(e) => move(item, 1, e.currentTarget)}>
                      <ArrowDown size={16} aria-hidden />
                    </button>
                    <button type="button" className="icon-button" aria-label={t(`${name} ändern`, `Change ${name}`)} disabled={!display.workspace?.member} onClick={() => setEditing({ slot: playlist.id, item })}>
                      <PencilSimple size={16} aria-hidden />
                    </button>
                    <button type="button" className="icon-button" aria-label={t(`${name} entfernen`, `Remove ${name}`)} onClick={() => onChange({ items: value.items.filter((i) => i !== item) })}>
                      <Trash size={16} aria-hidden />
                    </button>
                  </span>
                </SettingsBlock>
              );
            })}
            <SettingsBlock>
              {!items.length && <small>{playlist.id ? t("Leer: Dann läuft die andere Playlist.", "Empty: the other playlist runs instead.") : t("Noch keine Inhalte.", "No content yet.")}</small>}
              <button type="button" className="button compact display-add" disabled={!display.workspace?.member} onClick={() => setEditing({ slot: playlist.id, item: null })}>
                <Plus size={16} aria-hidden />
                {t("Inhalt hinzufügen", "Add content")}
              </button>
            </SettingsBlock>
          </SettingsGroup>
        );
      })}
      <SettingsGroup>
        <SettingsRow label={t("Wechsel", "Rotation")} htmlFor={`${id}-rotate`} hint={t("Wie lange ein Inhalt ohne eigene Zeit steht.", "How long an item without a time of its own stays.")}>
          <span className="number-field">
            <input
              id={`${id}-rotate`}
              type="number"
              inputMode="numeric"
              min={5}
              max={3600}
              defaultValue={value.rotateSeconds}
              onChange={(e) => onTyped(e.target.value !== String(value.rotateSeconds))}
              onBlur={(e) => {
                onTyped(false);
                const seconds = Math.min(3600, Math.max(5, Math.round(Number(e.target.value)) || 30));
                e.target.value = String(seconds);
                if (seconds !== value.rotateSeconds) onChange({ rotateSeconds: seconds });
              }}
            />
            <span aria-hidden>{t("Sek.", "sec")}</span>
          </span>
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  );
}

function WindowFields({ value, label, onChange }: { value: DisplayWindow; label: string; onChange: (patch: Partial<DisplayWindow>) => void }) {
  const t = useT();
  const days = [t("Mo", "Mon"), t("Di", "Tue"), t("Mi", "Wed"), t("Do", "Thu"), t("Fr", "Fri"), t("Sa", "Sat"), t("So", "Sun")];
  return (
    <div className="display-window" role="group" aria-label={label}>
      <span className="sla-days">
        {days.map((day, i) => (
          <label key={i} className="sla-day">
            <input
              type="checkbox"
              checked={value.days.includes(i + 1)}
              // At least one day: a window without any would never apply.
              disabled={value.days.length === 1 && value.days[0] === i + 1}
              onChange={(e) => onChange({ days: e.target.checked ? [...value.days, i + 1].sort((a, b) => a - b) : value.days.filter((d) => d !== i + 1) })}
            />
            <span>{day}</span>
          </label>
        ))}
      </span>
      <span className="display-window-times">
        <input type="time" aria-label={t("Von", "From")} value={value.from} onChange={(e) => e.target.value && onChange({ from: e.target.value })} />
        <span aria-hidden>–</span>
        <input type="time" aria-label={t("Bis", "To||range")} value={value.to} onChange={(e) => e.target.value && onChange({ to: e.target.value })} />
        {value.to <= value.from && <small>{t("bis zum nächsten Tag", "until the next day")}</small>}
      </span>
    </div>
  );
}

function TimesTab({ value, zone, onChange }: { value: Content; zone: string; onChange: (patch: Partial<Content>) => void }) {
  const t = useT();
  const id = useId();
  const { power, slots } = value.schedule;
  const setPower = (next: typeof power) => onChange({ schedule: { power: next, slots } });
  const setSlots = (next: typeof slots) => onChange({ schedule: { power, slots: next } });
  const window = { days: WORKDAYS, from: "07:00", to: "19:00" };
  return (
    <SettingsSection title={t("Zeiten", "Times")} hint={t(`Alle Zeiten in der Zeitzone ${zone}.`, `All times in the time zone ${zone}.`)}>
      <SettingsGroup title={t("Eingeschaltet", "Switched on")}>
        <SettingsToggle
          label={t("Immer an", "Always on")}
          hint={t("Sonst wird der Bildschirm außerhalb der Zeiten schwarz. Den Fernseher selbst schaltet Flowplan nicht aus.", "Otherwise the screen goes black outside these times. Flowplan doesn't switch the TV itself off.")}
          checked={!power.length}
          onChange={(always) => setPower(always ? [] : [window])}
        />
        {power.map((w, i) => (
          <SettingsBlock key={i}>
            <WindowFields value={w} label={t(`Zeitfenster ${i + 1}`, `Time window ${i + 1}`)} onChange={(patch) => setPower(power.map((x, j) => (j === i ? { ...x, ...patch } : x)))} />
            {power.length > 1 && (
              <button type="button" className="text-button display-add" onClick={() => setPower(power.filter((_, j) => j !== i))}>
                {t("Zeitfenster entfernen", "Remove time window")}
              </button>
            )}
          </SettingsBlock>
        ))}
        {power.length > 0 && power.length < 14 && (
          <SettingsBlock>
            <button type="button" className="button compact display-add" onClick={() => setPower([...power, { ...window, days: [6, 7] }])}>
              <Plus size={16} aria-hidden />
              {t("Zeitfenster hinzufügen", "Add time window")}
            </button>
          </SettingsBlock>
        )}
      </SettingsGroup>
      <SettingsGroup title={t("Playlists nach Tageszeit", "Playlists by time of day")}>
        {slots.map((slot, i) => (
          <SettingsBlock key={slot.id}>
            <input aria-label={t("Name der Playlist", "Playlist name")} id={`${id}-${slot.id}`} maxLength={60} value={slot.name} onChange={(e) => setSlots(slots.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            <WindowFields value={slot} label={slot.name} onChange={(patch) => setSlots(slots.map((x, j) => (j === i ? { ...x, ...patch } : x)))} />
            <button type="button" className="text-button display-add" onClick={() => setSlots(slots.filter((_, j) => j !== i))}>
              {t("Playlist entfernen", "Remove playlist")}
            </button>
          </SettingsBlock>
        ))}
        <SettingsBlock>
          <small>{t("Zum Beispiel morgens Ankündigungen, sonst das Dashboard. Die Inhalte legst du unter „Inhalte“ fest.", "For example announcements in the morning, the dashboard otherwise. Choose what each one shows under “Content”.")}</small>
          {slots.length < 10 && (
            <button type="button" className="button compact display-add" onClick={() => setSlots([...slots, { id: newIdempotencyKey(), name: t("Morgens", "Morning"), days: WORKDAYS, from: "07:00", to: "10:00" }])}>
              <Plus size={16} aria-hidden />
              {t("Playlist hinzufügen", "Add playlist")}
            </button>
          )}
        </SettingsBlock>
      </SettingsGroup>
    </SettingsSection>
  );
}

function ActionsTab({ display, post, onClose, onTyped }: { display: AdminDisplay; post: Post; onClose: () => void; onTyped: (typed: boolean) => void }) {
  const t = useT();
  const id = useId();
  const [text, setText] = useState("");
  useReportDirty(!!text.trim(), onTyped);
  const [level, setLevel] = useState<"info" | "urgent">("info");
  const [minutes, setMinutes] = useState("10");
  const [status, run] = useSaveState();
  const away = display.status !== "online";
  const remove = async () => {
    if (!(await confirmDanger(t(`${display.name} entfernen? Das Display meldet sich ab; Playlist und Zeitplan gehen mit.`, `Remove ${display.name}? The display signs out; its playlist and schedule go with it.`), t("Entfernen", "Remove")))) return;
    if ((await run(() => post({ action: "remove", id: display.id }))) !== undefined) onClose();
  };
  return (
    <SettingsSection title={t("Aktionen", "Actions")} status={status}>
      {away && (
        <p className="sd-note" role="note">
          <WarningCircle size={14} aria-hidden /> {t("Das Display ist gerade nicht erreichbar. Eine Nachricht sieht man, sobald es wieder da ist.", "The display can't be reached right now. A message shows once it is back.")}
        </p>
      )}
      <SettingsGroup
        title={t("Nachricht", "Message")}
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await post({ action: "message", id: display.id, text, level, minutes: Number(minutes) });
            setText("");
          });
        }}
      >
        {display.message && (
          <SettingsRow label={display.message.text} hint={t("Steht gerade auf dem Display.", "On the display right now.")}>
            <button type="button" className="button compact" onClick={() => void run(() => post({ action: "message.clear", id: display.id }))}>
              {t("Ausblenden", "Hide")}
            </button>
          </SettingsRow>
        )}
        <SettingsRow label={t("Text", "Text")} htmlFor={`${id}-text`} wide>
          <textarea id={`${id}-text`} rows={2} maxLength={300} required value={text} onChange={(e) => setText(e.target.value)} />
        </SettingsRow>
        <SettingsRow label={t("Dringlichkeit", "Urgency")} hint={t("Dringend liegt über allem, auch über einem laufenden Anruf.", "Urgent is above everything, even a running call.")}>
          <Segmented
            name={`${id}-level`}
            label={t("Dringlichkeit", "Urgency")}
            value={level}
            options={[
              { value: "info", title: t("Hinweis", "Notice") },
              { value: "urgent", title: t("Dringend", "Urgent") },
            ]}
            onPick={setLevel}
          />
        </SettingsRow>
        <SettingsRow label={t("Dauer", "Duration")} htmlFor={`${id}-minutes`}>
          <Select id={`${id}-minutes`} value={minutes} onChange={(e) => setMinutes(e.target.value)}>
            <option value="10">{t("10 Minuten", "10 minutes")}</option>
            <option value="60">{t("1 Stunde", "1 hour")}</option>
            <option value="240">{t("4 Stunden", "4 hours")}</option>
            <option value="1440">{t("24 Stunden", "24 hours")}</option>
          </Select>
          <button className="button primary" disabled={!text.trim() || status.state === "saving"}>
            {t("Senden", "Send")}
          </button>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t("Gerät", "Device")}>
        <SettingsRow label={t("Identifizieren", "Identify")} hint={t("Zeigt zehn Sekunden lang groß den Namen.", "Shows its name in large letters for ten seconds.")}>
          <button type="button" className="button compact" disabled={away} onClick={() => void run(() => post({ action: "identify", id: display.id })).then((ok) => ok && showNotice(t("Der Name steht jetzt auf dem Display.", "The name is on the display now.")))}>
            {t("Identifizieren", "Identify")}
          </button>
        </SettingsRow>
        <SettingsRow label={t("Neu laden", "Reload")} hint={t("Verwirft alles Zwischengespeicherte und beginnt von vorn.", "Drops everything cached and starts over.")}>
          <button type="button" className="button compact" disabled={away} onClick={() => void run(() => post({ action: "reload", id: display.id }))}>
            {t("Neu laden", "Reload")}
          </button>
        </SettingsRow>
        <SettingsRow
          label={[display.model, display.osVersion].filter(Boolean).join(" · ") || t("Unbekanntes Gerät", "Unknown device")}
          hint={[display.appVersion && t(`App ${display.appVersion}`, `App ${display.appVersion}`), display.error && t(`Letzter Fehler: ${display.error}`, `Last error: ${display.error}`)].filter(Boolean).join(" · ") || undefined}
        />
      </SettingsGroup>
      <SettingsGroup danger>
        <SettingsRow label={t("Display entfernen", "Remove display")} hint={t("Sein Zugang endet sofort.", "Its access ends at once.")}>
          <button type="button" className="button sd-danger-button" onClick={() => void remove()}>
            {t("Entfernen", "Remove")}
          </button>
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  );
}
