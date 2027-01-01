"use client";
// What Settings → Instance → Displays (../displays.tsx) and the displays a
// member paired themselves (../../user/displays.tsx, #1516) share: loading
// and changing them, pairing with the code a screen shows (also from its QR
// code), and the list. `view.own` tells the two apart.
import { useCallback, useContext, useEffect, useId, useRef, useState, type Ref } from "react";
import { Monitor } from "@phosphor-icons/react";
import type { AdminDisplay, AdminDisplays } from "@/lib/displays/admin";
import type { PendingDisplay } from "@/lib/displays/pairing";
import { clockOptions } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { parseSettingsHash, settingsHash, type SettingsArea } from "@/lib/settings-sections";
import { useInlineForm } from "../../../focus-after";
import { useT } from "../../../i18n";
import { Select } from "../../../select";
import { SaveState, SettingRow, StatusBadge, useSaveState } from "../../../settings-ui";
import { api } from "../../../ui";
import { RefreshSignal } from "../../../use-load";
import { useUserSettings } from "../../user-context";
import { itemName, kindNames, pairingWorkspace, platformNames, roomOpenTo, showingName, typeNames } from "./names";

export type DisplaysData = { view: AdminDisplays | null; post: (body: Record<string, unknown>) => Promise<AdminDisplays & { paired?: string }> };
// `fresh`: loads again when it changes.
export function useDisplays(endpoint: string, onError: (message: string) => void, fresh?: unknown): DisplaysData {
  const [view, setView] = useState<AdminDisplays | null>(null);
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const signal = useContext(RefreshSignal);
  const load = useCallback(async () => {
    try {
      setView(await api<AdminDisplays>(endpoint));
    } catch (e) {
      errorRef.current((e as Error).message);
    }
  }, [endpoint]);
  useEffect(() => {
    void load();
  }, [load, fresh, signal]);
  // Who is online changes without anybody clicking here.
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && void load(), 30_000);
    return () => clearInterval(timer);
  }, [load]);
  const post = async (body: Record<string, unknown>) => {
    const next = await api<AdminDisplays & { paired?: string }>(endpoint, body);
    if (next.displays) setView(next);
    return next;
  };
  return { view, post };
}

// The code in the address, once: "K7QM2WPD" of …/displays/pair/K7QM2WPD
// (one's own: …/devices/pair/K7QM2WPD).
export function linkedCode() {
  if (typeof location === "undefined") return "";
  const route = parseSettingsHash(location.hash);
  if (!route || !["displays", "devices"].includes(route.section ?? "") || route.anchor !== "pair" || !route.tail) return "";
  try {
    return spaced(decodeURIComponent(route.tail));
  } catch {
    return "";
  }
}
// As the display shows it: "K7QM 2WPD".
const plain = (code: string) =>
  code
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .slice(0, 8);
const spaced = (code: string) => plain(code).replace(/^(.{4})(.+)$/, "$1 $2");

function useStatusText() {
  const t = useT();
  return {
    online: { tone: "ok", label: t("Online", "Online") },
    offline: { tone: "warn", label: t("Offline", "Offline") },
    waiting: { tone: "info", label: t("Verbindet sich …", "Connecting …") },
    signedOut: { tone: "off", label: t("Abgemeldet", "Signed out") },
  } as const;
}

// The paired displays. In one's own list (#1516) without the kind; the
// administration's names whose each one is. `onRemove`: for those that only
// can go (switched off, a workspace the person has left).
export function DisplayList({ view, onOpen, onRemove }: { view: AdminDisplays; onOpen: (id: string) => void; onRemove?: (display: AdminDisplay) => void }) {
  return (
    <ul className="display-list">
      {view.displays.map((d) => (
        <DisplayRow key={d.id} display={d} own={view.own} onOpen={() => onOpen(d.id)} onRemove={onRemove && !(view.pairing && d.workspace?.member) ? () => onRemove(d) : undefined} />
      ))}
    </ul>
  );
}

function DisplayRow({ display: d, own, onOpen, onRemove }: { display: AdminDisplay; own: boolean; onOpen: () => void; onRemove?: () => void }) {
  const t = useT();
  const status = useStatusText()[d.status];
  const seen = d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString(LOCALE_TAG, clockOptions({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })) : "";
  const names = typeNames(t);
  const current = d.items.find((i) => i.id === d.showing);
  // What the screen last said it shows, else its playlist.
  const showing = d.status !== "online" ? null : current ? itemName(current, names, t) : showingName(d.showing, t);
  const shows =
    showing !== null
      ? t(`Zeigt: ${showing}`, `Shows: ${showing}`)
      : d.items.length
        ? t(`Playlist: ${d.items.map((i) => itemName(i, names, t)).join(", ")}`, `Playlist: ${d.items.map((i) => itemName(i, names, t)).join(", ")}`)
        : t("Noch keine Inhalte", "No content yet");
  const sharers = [...new Map(d.items.filter((i) => i.sharedBy && !(own && i.mine)).map((i) => [i.sharedBy!.id, i.sharedBy!.name])).values()];
  const lost = d.items.filter((i) => i.unavailable).length;
  return (
    <li>
      <Monitor size={20} aria-hidden />
      <span className="display-list-text">
        <strong>{d.name}</strong>
        <small>
          {[
            own ? "" : kindNames(t)[d.kind],
            d.room?.name,
            own && d.workspace && !d.workspace.member ? t("Arbeitsbereich ohne Zugriff", "Workspace without access") : d.workspace?.name,
            d.model || platformNames(t)[d.platform],
          ]
            .filter(Boolean)
            .join(" · ")}
        </small>
        {!own && d.owner?.name && <small>{t(`Gekoppelt von ${d.owner.name}`, `Paired by ${d.owner.name}`)}</small>}
        <small>{shows}</small>
        {sharers.length > 0 && <small>{t(`Mit den Leserechten von ${sharers.join(", ")}`, `With the read rights of ${sharers.join(", ")}`)}</small>}
        {d.status === "offline" && seen && <small>{t(`Zuletzt gesehen: ${seen}`, `Last seen: ${seen}`)}</small>}
      </span>
      <span className="display-list-side">
        {lost > 0 && <StatusBadge tone="warn">{lost === 1 ? t("1 Inhalt nicht verfügbar", "1 item unavailable") : t(`${lost} Inhalte nicht verfügbar`, `${lost} items unavailable`)}</StatusBadge>}
        <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
        {onRemove ? (
          <button type="button" className="button compact" aria-label={t(`${d.name} entfernen`, `Remove ${d.name}`)} onClick={onRemove}>
            {t("Entfernen", "Remove")}
          </button>
        ) : (
          <button type="button" className="button compact" aria-label={t(`${d.name} bearbeiten`, `Edit ${d.name}`)} onClick={onOpen}>
            {t("Bearbeiten", "Edit")}
          </button>
        )}
      </span>
    </li>
  );
}

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

// The code, then the device and its place: the rows for a group of either
// section, and the state its header shows. `anchor`: the id of the first row.
export function usePairing({ endpoint, post, home }: Pick<DisplaysData, "post"> & { endpoint: string; home: { area: SettingsArea; section: string } }) {
  const t = useT();
  const fieldId = useId();
  const [code, setCode] = useState(linkedCode);
  const [device, setDevice] = useState<PendingDisplay | null>(null);
  const inline = useInlineForm<HTMLFormElement>(!!device, () => document.getElementById(fieldId));
  const [status, run] = useSaveState();
  // Another QR code scanned while the page is open.
  useEffect(() => {
    const follow = () => {
      const linked = linkedCode();
      if (linked) {
        setCode(linked);
        setDevice(null);
      }
    };
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);
  const reset = () => {
    setCode("");
    setDevice(null);
    // The used code leaves the address.
    if (linkedCode()) history.replaceState(history.state, "", `${location.pathname}${location.search}${settingsHash(home)}`);
  };
  const rows = ({ view, anchor, onPaired }: { view: AdminDisplays; anchor?: string; onPaired: (id: string) => void }) =>
    !device ? (
      <form
        id={anchor}
        className="setting-row"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => setDevice((await api<{ device: PendingDisplay }>(endpoint, { action: "pair.check", code: plain(code) })).device));
        }}
      >
        <div className="setting-text">
          <label htmlFor={fieldId}>{t("Code auf dem Display", "Code on the display")}</label>
          <small>{t("Oder scanne den QR-Code auf dem Display mit deinem Handy.", "Or scan the QR code on the display with your phone.")}</small>
        </div>
        <div className="setting-control">
          <input
            id={fieldId}
            className="control-sm display-code"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="K7QM 2WPD"
            value={code}
            onChange={(e) => setCode(spaced(e.target.value))}
          />
          <button className="button primary" disabled={plain(code).length !== 8 || status.state === "saving"}>
            {t("Weiter", "Continue")}
          </button>
        </div>
      </form>
    ) : (
      <PairForm
        root={inline.form}
        view={view}
        code={code}
        device={device}
        busy={status.state === "saving"}
        onCancel={() => setDevice(null)}
        onDecline={() =>
          void run(async () => {
            await post({ action: "pair.decline", code: plain(code) });
            reset();
          })
        }
        onPair={(fields) =>
          void run(async () => {
            const { paired } = await post({ action: "pair", code: plain(code), ...fields });
            reset();
            if (paired) onPaired(paired);
          })
        }
      />
    );
  return { rows, error: status.state === "error" ? <SaveState status={status} /> : null };
}

function PairForm({
  root,
  view,
  code,
  device,
  busy,
  onPair,
  onDecline,
  onCancel,
}: {
  root: Ref<HTMLFormElement>;
  view: AdminDisplays;
  code: string;
  device: PendingDisplay;
  busy: boolean;
  onPair: (fields: Record<string, unknown>) => void;
  onDecline: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const id = useId();
  const { boot } = useUserSettings();
  // This device was here before: its entry is suggested, so name, room and
  // playlist stay – the administrator decides.
  const before = view.displays.find((d) => d.id === device.knownAs && d.workspace?.member) ?? null;
  const [workspaceId, setWorkspace] = useState(() => pairingWorkspace(view.workspaces, boot.workspace.id, before?.workspace?.id));
  const [displayId, setDisplay] = useState(before?.id ?? "");
  const [name, setName] = useState(before?.name ?? "");
  const [kind, setKind] = useState<AdminDisplay["kind"]>(before?.kind ?? "wall");
  const [roomId, setRoom] = useState(before?.room?.id ?? "");
  const rooms = view.rooms.filter((r) => roomOpenTo(r, workspaceId));
  // Entries whose screen signed out: a new screen may take one over.
  const free = view.displays.filter((d) => (d.status === "signedOut" || d.id === before?.id) && d.workspace?.id === workspaceId);
  const takeOver = (value: string) => {
    setDisplay(value);
    const existing = free.find((d) => d.id === value);
    if (!existing) return;
    setName(existing.name);
    setKind(existing.kind);
    setRoom(existing.room?.id ?? "");
  };
  const kinds = kindNames(t);
  return (
    <form
      ref={root}
      onSubmit={(e) => {
        e.preventDefault();
        const existing = view.displays.find((d) => d.id === displayId);
        onPair({ name, kind, workspaceId, roomId: roomId || null, zone: existing?.zone ?? browserZone(), displayId: displayId || null });
      }}
    >
      <SettingRow
        label={[platformNames(t)[device.platform], device.model].filter(Boolean).join(" · ")}
        description={t("Koppel es nur, wenn du genau diesen Code gerade auf dem Bildschirm vor dir siehst.", "Only pair it if you see exactly this code on the screen in front of you.")}
      >
        <strong className="setting-value display-code">{code}</strong>
        <button type="button" className="button" disabled={busy} onClick={onDecline}>
          {t("Ablehnen", "Decline")}
        </button>
      </SettingRow>
      <SettingRow
        id={`${id}-workspace`}
        label={t("Arbeitsbereich", "Workspace")}
        description={
          view.own ? t("Aus ihm kommen die Inhalte.", "Its content is what the display can show.") : t("Aus ihm kommen Räume und Inhalte.", "Its rooms and content are the ones to choose from.")
        }
      >
        <Select
          id={`${id}-workspace`}
          className="control-md"
          value={workspaceId}
          onChange={(e) => {
            setWorkspace(e.target.value);
            setRoom("");
            setDisplay("");
          }}
        >
          {view.workspaces.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </Select>
      </SettingRow>
      {free.length > 0 && (
        <SettingRow
          id={`${id}-entry`}
          label={t("Eintrag", "Entry")}
          description={
            displayId && displayId === before?.id
              ? t(
                  "Dieses Gerät war schon gekoppelt. Name, Raum, Playlist und Zeitplan bleiben; seine alte Anmeldung endet.",
                  "This device was paired before. Name, room, playlist and schedule stay; its old sign-in ends.",
                )
              : t("Ein abgemeldetes Display weiterverwenden: Playlist und Zeitplan bleiben.", "Reuse a display that signed out: its playlist and schedule stay.")
          }
        >
          <Select id={`${id}-entry`} className="control-md" value={displayId} onChange={(e) => takeOver(e.target.value)}>
            <option value="">{t("Neues Display", "New display")}</option>
            {free.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </SettingRow>
      )}
      <SettingRow id={`${id}-name`} label={t("Name", "Name")}>
        <input
          id={`${id}-name`}
          className="control-md"
          required
          maxLength={80}
          placeholder={view.own ? t("z. B. Wohnzimmer", "e.g. Living room") : t("z. B. Empfang", "e.g. Reception")}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </SettingRow>
      {!view.own && (
        <SettingRow id={`${id}-kind`} label={t("Art", "Kind")}>
          <Select id={`${id}-kind`} className="control-md" value={kind} onChange={(e) => setKind(e.target.value as AdminDisplay["kind"])}>
            {(["wall", "room", "door"] as const).map((k) => (
              <option key={k} value={k}>
                {kinds[k]}
              </option>
            ))}
          </Select>
        </SettingRow>
      )}
      {rooms.length > 0 && (
        <SettingRow id={`${id}-room`} label={t("Raum", "Room")}>
          <Select id={`${id}-room`} className="control-md" value={roomId} onChange={(e) => setRoom(e.target.value)}>
            <option value="">{t("Kein Raum", "No room")}</option>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </SettingRow>
      )}
      <div className="setting-row admin-form-actions">
        <button type="button" className="button" onClick={onCancel}>
          {t("Zurück", "Back")}
        </button>
        <button className="button primary" disabled={busy || !name.trim() || !workspaceId}>
          {t("Koppeln", "Pair")}
        </button>
      </div>
    </form>
  );
}
