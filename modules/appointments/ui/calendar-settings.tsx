"use client";
// Settings → Terminbuchung → "Deine Kalender" (#1666,
// modules/appointments/calendars.ts): the connected accounts with the calendars
// that count as busy, the one bookings are entered in, and connecting an
// account for it without a database view. Google and Microsoft are asked
// for as little as the choice needs: more when bookings are to be entered.
import { useCallback, useState } from "react";
import { CalendarBlank, GoogleLogo, LinkBreak, MicrosoftOutlookLogo, Plus, WarningCircle } from "@phosphor-icons/react";
import type { AccountCalendar } from "@/modules/appointments/calendar-api";
import type { AppointmentCalendars } from "@/modules/appointments/shared";
import { caldavAddress } from "@/modules/calendar/calendar-connect";
import { providerName, sameCalendar } from "@/modules/calendar/calendar-sync-view";
import { RowMenu } from "@/modules/calendar/ui/calendar-list";
import { errorText } from "@/modules/platform/error-message";
import { confirmAsk, confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState, StatusBadge, useSaveState } from "@/modules/ui/ui/form-primitives";
import { api } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { ACTIONS, PROBLEM, SETTING_BLOCK, TICK } from "./styles";

type Account = AppointmentCalendars["accounts"][number];
type Place = { connection: string; calendar: string };
type Listed = { calendars: AccountCalendar[] | null; error: string };
const icon = (provider: string) => (provider === "google" ? <GoogleLogo size={18} aria-hidden /> : provider === "microsoft" ? <MicrosoftOutlookLogo size={18} aria-hidden /> : <CalendarBlank size={18} aria-hidden />);
// To the provider's page and back to these settings.
const signIn = (provider: string, query: Record<string, string>) => {
  window.location.href = `/api/calendar-sync/connect/${provider}?${new URLSearchParams(query)}`;
};

export function AppointmentCalendarSettings({ value, onChanged }: { value: AppointmentCalendars; onChanged: () => Promise<void> }) {
  const t = useT();
  const [status, run] = useSaveState();
  const [lists, setLists] = useState<Record<string, Listed>>({});
  const [form, setForm] = useState(false);
  const readable = value.accounts.filter((a) => a.reads && !a.ended && !value.off).map((a) => a.id).join(" ");
  const list = useCallback(async (id: string, signal?: AbortSignal) => {
    let next: Listed;
    try {
      next = { calendars: (await api<{ calendars: AccountCalendar[] }>(`/api/calendar-sync/account?connection=${encodeURIComponent(id)}`, undefined, {}, signal)).calendars, error: "" };
    } catch (e) {
      next = { calendars: null, error: errorText(e) };
    }
    if (signal?.aborted) return;
    setLists((all) => ({ ...all, [id]: next }));
  }, []);
  const listAll = useCallback((signal: AbortSignal) => Promise.all(readable.split(" ").filter(Boolean).map((id) => list(id, signal))), [readable, list]);
  useAbortableTask(listAll, { onError: console.error });
  const save = (patch: { busy?: Place[]; target?: Place | null }) =>
    run(async () => {
      await api("/api/command", { action: "appointments.calendars", ...patch });
      await onChanged();
      return true;
    });
  const busyNow = value.calendars.filter((c) => c.busy).map((c) => ({ connection: c.connection, calendar: c.calendar }));
  const tick = (connection: string, calendar: string, on: boolean) => {
    const rest = busyNow.filter((c) => !(c.connection === connection && sameCalendar(c.calendar, calendar)));
    return save({ busy: on ? [...rest, { connection, calendar }] : rest });
  };
  const disconnect = async (a: Account) => {
    const text = a.synced
      ? t("Verbindung trennen? K-Note vergisst die belegten Zeiten dieses Kontos, und die Synchronisierung seiner Ansichten endet.", "Disconnect? K-Note forgets this account's busy times, and the sync of its views ends.")
      : t("Verbindung trennen? K-Note vergisst die belegten Zeiten dieses Kontos.", "Disconnect? K-Note forgets this account's busy times.");
    if (!(await confirmDanger(text, t("Trennen", "Disconnect")))) return;
    await run(async () => {
      await api("/api/command", { action: "calendarSync.disconnect", connectionId: a.id });
      await onChanged();
      return true;
    });
  };
  // What an account offers; what was chosen in it as long as it cannot be asked.
  const calendarsIn = (a: Account): AccountCalendar[] =>
    lists[a.id]?.calendars ?? value.calendars.filter((c) => c.connection === a.id).map((c) => ({ id: c.calendar, name: c.name, writable: c.target }));
  const chosen = (a: Account, id: string) => value.calendars.find((c) => c.connection === a.id && sameCalendar(c.calendar, id));
  const target = value.calendars.find((c) => c.target);
  const targets = value.accounts.flatMap((a) => calendarsIn(a).filter((c) => (c.writable && !a.ended) || chosen(a, c.id)?.target).map((c) => ({ account: a, calendar: c })));
  const key = (connection: string, calendar: string) => `${connection} ${calendar.replace(/\/+$/, "")}`;
  const enterIn = async (wanted: string) => {
    const found = targets.find((x) => key(x.account.id, x.calendar.id) === wanted);
    if (!found || found.account.enters) {
      await save({ target: found ? { connection: found.account.id, calendar: found.calendar.id } : null });
      return;
    }
    const { account, calendar } = found;
    const name = providerName(account.provider);
    if (await confirmAsk(t(`Dafür braucht K-Note die Erlaubnis, Termine einzutragen. Du meldest dich noch einmal bei ${name} an.`, `For this K-Note needs permission to enter events. You sign in with ${name} once more.`), t("Weiter", "Continue")))
      signIn(account.provider, { for: "enter", connection: account.id, calendar: calendar.id });
  };
  const closed = value.calendars.some((c) => c.closed);
  const saving = status.state === "saving";
  return (
    <SettingGroup
      id="appointment-calendars"
      title={t("Deine Kalender", "Your calendars")}
      description={t("Was in den angehakten Kalendern belegt ist, kann niemand buchen. K-Note liest nur, von wann bis wann du belegt bist, nie Titel oder Inhalte. Die Auswahl gilt in allen Arbeitsbereichen.", "Nobody can book what is busy in the ticked calendars. K-Note only reads from when to when you are busy, never titles or contents. The choice holds in every workspace.")}
      actions={<SaveState status={status} />}
    >
      {value.off && <p className="setting-note">{t("Kalenderverbindungen sind auf dieser Instanz ausgeschaltet.", "Calendar connections are switched off on this instance.")}</p>}
      {closed && (
        <p className="setting-note flex items-start gap-2 text-warn" role="note">
          <WarningCircle size={16} className="mt-1 flex-none" aria-hidden /> {t("Ein Kalender ist seit über einer Stunde nicht erreichbar. Solange kann niemand bei dir buchen. Verbinde ihn neu oder nimm den Haken weg.", "A calendar could not be reached for more than an hour. Until it can, nobody can book with you. Connect it again or untick it.")}
        </p>
      )}
      {value.accounts.map((a) => (
        <div key={a.id} className={`${SETTING_BLOCK} border-t border-border first:border-t-0`}>
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-md">
            {icon(a.provider)}
            <strong className="min-w-0 flex-[1_1_12rem] font-medium wrap-anywhere">{a.account || providerName(a.provider)}</strong>
            {a.ended && <StatusBadge tone="error">{t("Getrennt", "Disconnected")}</StatusBadge>}
            {a.provider !== "caldav" && !value.off && (a.ended || !a.reads) && (
              <button type="button" className="button" onClick={() => signIn(a.provider, { for: "busy", connection: a.id })}>
                {a.ended ? t("Neu verbinden", "Connect again") : t("Zugriff erlauben", "Allow access")}
              </button>
            )}
            {a.provider === "caldav" && a.ended && !value.off && (
              <button type="button" className="button" onClick={() => setForm(true)}>
                {t("Neu verbinden", "Connect again")}
              </button>
            )}
            <RowMenu label={t(`Aktionen für ${a.account || providerName(a.provider)}`, `Actions for ${a.account || providerName(a.provider)}`)} disabled={saving} items={[{ icon: <LinkBreak size={16} />, label: t("Trennen", "Disconnect"), danger: true, run: () => { disconnect(a).catch(console.error); } }]} />
          </div>
          <ul className="mx-0 mt-1 mb-0 list-none p-0" aria-label={t("Zählt als belegt", "Counts as busy")}>
            {calendarsIn(a).map((c) => {
              const mine = chosen(a, c.id);
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-2">
                  <label className={TICK}>
                    <input type="checkbox" checked={!!mine?.busy} disabled={saving} onChange={(e) => tick(a.id, mine?.calendar ?? c.id, e.target.checked)} />
                    <span>{c.name}</span>
                  </label>
                  {mine?.failing && <StatusBadge tone="warn">{t("Gerade nicht erreichbar", "Can't be reached right now")}</StatusBadge>}
                </li>
              );
            })}
          </ul>
          {!lists[a.id] && readable.split(" ").includes(a.id) && <p className="setting-note">{t("Lädt …", "Loading …")}</p>}
          {lists[a.id]?.error && (
            <p className={PROBLEM} role="alert">
              {lists[a.id].error}
            </p>
          )}
        </div>
      ))}
      {targets.length > 0 && (
        <SettingRow id="appointment-target" label={t("Buchungen eintragen in", "Enter bookings in")} description={t("K-Note trägt sie direkt ein, verschiebt und löscht sie mit dem Meeting. Ohne Kalender kommen sie per E-Mail mit Kalenderdatei.", "K-Note enters them directly, and moves and deletes them with the meeting. Without a calendar they come by e-mail with a calendar file.")}>
          <Select id="appointment-target" value={target ? key(target.connection, target.calendar) : ""} disabled={saving || value.off} onChange={(e) => enterIn(e.target.value)}>
            <option value="">{t("Keinen, per E-Mail", "None, by e-mail")}</option>
            {targets.map(({ account, calendar }) => (
              <option key={key(account.id, calendar.id)} value={key(account.id, calendar.id)}>
                {`${calendar.name} · ${account.account || providerName(account.provider)}`}
              </option>
            ))}
          </Select>
        </SettingRow>
      )}
      {!value.off && (
        <div className={`${SETTING_BLOCK} ${ACTIONS}`}>
          {value.providers.map((p) => (
            <button key={p} type="button" className="button compact max-w-full whitespace-normal hover-none:min-h-11" aria-expanded={p === "caldav" ? form : undefined} onClick={() => (p === "caldav" ? setForm((open) => !open) : signIn(p, { for: "busy" }))}>
              <Plus size={16} aria-hidden /> {p === "caldav" ? t("CalDAV verbinden", "Connect CalDAV") : t(`${providerName(p)} verbinden`, `Connect ${providerName(p)}`)}
            </button>
          ))}
        </div>
      )}
      {form && !value.off && (
        <CalDavForm
          onDone={async (id) => {
            setForm(false);
            await onChanged();
            await list(id);
          }}
          onClose={() => setForm(false)}
        />
      )}
    </SettingGroup>
  );
}

// The password goes to the server once and stays in this form's memory only.
function CalDavForm({ onDone, onClose }: { onDone: (connectionId: string) => Promise<void>; onClose: () => void }) {
  const t = useT();
  const [server, setServer] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      method="post"
      action="/api/auth/no-script"
      onSubmit={async (e) => {
        e.preventDefault();
        const address = caldavAddress(server);
        if (address.problem) return setError(t("Bitte gib die Adresse deines Kalenderservers ein.", "Please enter the address of your calendar server."));
        setBusy(true);
        setError("");
        try {
          const made = await api<{ id: string }>("/api/calendar-sync/caldav", { url: address.url, username: username.trim(), password });
          await onDone(made.id);
        } catch (x) {
          setError(errorText(x));
          setBusy(false);
        }
      }}
    >
      <SettingRow id="appointment-dav-server" label={t("Server-Adresse", "Server address")} description={t("Zum Beispiel caldav.icloud.com oder die Adresse deiner Nextcloud.", "For example caldav.icloud.com or the address of your Nextcloud.")}>
        <input id="appointment-dav-server" required inputMode="url" autoComplete="url" spellCheck={false} maxLength={2000} value={server} onChange={(e) => setServer(e.target.value)} />
      </SettingRow>
      <SettingRow id="appointment-dav-user" label={t("Benutzername", "Username")}>
        <input id="appointment-dav-user" required autoComplete="username" spellCheck={false} maxLength={300} value={username} onChange={(e) => setUsername(e.target.value)} />
      </SettingRow>
      <SettingRow id="appointment-dav-password" label={t("App-Passwort", "App password")} description={t("Erstelle beim Anbieter ein eigenes App-Passwort. K-Note speichert es verschlüsselt.", "Create an app password of its own at your provider. K-Note stores it encrypted.")}>
        <input id="appointment-dav-password" required type="password" autoComplete="new-password" maxLength={1000} value={password} onChange={(e) => setPassword(e.target.value)} />
      </SettingRow>
      {error && (
        <p className="setting-note text-danger" role="alert">
          {error}
        </p>
      )}
      <div className={`${SETTING_BLOCK} ${ACTIONS}`}>
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? t("Verbinde …", "Connecting …") : t("Verbinden", "Connect")}
        </button>
        <button type="button" className="button" disabled={busy} onClick={onClose}>
          {t("Abbrechen", "Cancel")}
        </button>
      </div>
    </form>
  );
}
