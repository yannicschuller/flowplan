"use client";
// Settings → Instance → Displays (#1473, lib/displays/admin.ts): the
// switch, pairing with the code a screen shows (also from its QR code:
// …/displays/pair/<code>), and the paired displays with their state, room
// and content. A display opens in components/settings/admin/displays/edit.tsx.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Monitor } from "@phosphor-icons/react";
import type { AdminDisplay, AdminDisplays } from "@/lib/displays/admin";
import type { PendingDisplay } from "@/lib/displays/pairing";
import { clockOptions } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { parseSettingsHash, settingsHash } from "@/lib/settings-sections";
import { useT } from "../../i18n";
import { Select } from "../../select";
import { EmptyState, SaveState, SettingGroup, SettingRow, StatusBadge, useSaveState } from "../../settings-ui";
import { api, showNotice } from "../../ui";
import { useAdminData } from "../admin-context";
import { AdminLoading } from "../shell";
import { AdminStatus, FixLink, InstanceSwitch, useDocs, type StatusItem } from "./parts";
import { DisplayEditor } from "./displays/edit";
import { itemName, kindNames, platformNames, roomOpenTo, showingName, typeNames } from "./displays/names";

// The code in the address, once: "K7QM2WPD" of …/displays/pair/K7QM2WPD.
function linkedCode() {
  if (typeof location === "undefined") return "";
  const route = parseSettingsHash(location.hash);
  if (route?.section !== "displays" || route.anchor !== "pair" || !route.tail) return "";
  try {
    return spaced(decodeURIComponent(route.tail));
  } catch {
    return "";
  }
}
// As the display shows it: "K7QM 2WPD".
const plain = (code: string) => code.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 8);
const spaced = (code: string) => plain(code).replace(/^(.{4})(.+)$/, "$1 $2");

export default function DisplaysSection() {
  const t = useT();
  const docs = useDocs();
  const { data: admin, onError } = useAdminData();
  const [view, setView] = useState<AdminDisplays | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const load = useCallback(async () => {
    try {
      setView(await api<AdminDisplays>("/api/admin/displays"));
    } catch (e) {
      errorRef.current((e as Error).message);
    }
  }, []);
  const switched = admin?.settings.displays;
  useEffect(() => {
    void load();
  }, [load, switched]);
  // Who is online changes without anybody clicking here.
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && void load(), 30_000);
    return () => clearInterval(timer);
  }, [load]);
  if (!view || !admin) return <AdminLoading />;

  const post = async (body: Record<string, unknown>) => {
    const next = await api<AdminDisplays & { paired?: string }>("/api/admin/displays", body);
    if (next.displays) setView(next);
    return next;
  };
  const online = view.displays.filter((d) => d.status === "online").length;
  const away = view.displays.filter((d) => d.status === "offline").length;
  const items: StatusItem[] = [view.enabled ? { tone: "ok", label: t("Displays an", "Displays on") } : { tone: "off", label: t("Displays aus", "Displays off") }];
  if (view.enabled && view.displays.length) items.push({ tone: online ? "ok" : "off", label: t(`${online} online`, `${online} online`) });
  if (view.enabled && away) items.push({ tone: "warn", label: t(`${away} offline`, `${away} offline`) });
  const chosen = view.displays.find((d) => d.id === open) ?? null;
  return (
    <>
      <AdminStatus items={items} action={<FixLink href={docs("displays")}>{t("Anleitung", "Guide")}</FixLink>}>
        {t("Ein Display ist ein Gerät, keine Person: Es zeigt nur, was ihm hier zugewiesen ist.", "A display is a device, not a person: it only shows what is assigned to it here.")}{" "}
        <a href="#settings/instance/rooms">{t("Räume verwalten", "Manage rooms")}</a>
      </AdminStatus>
      <SettingGroup id="displays-switch" title={t("Displays", "Displays")}>
        <InstanceSwitch
          field="displays"
          label={t("Displays erlauben", "Allow displays")}
          description={t(
            "Aus: Nichts lässt sich koppeln, und gekoppelte Displays bekommen keine Inhalte mehr. Ihre Einstellungen bleiben.",
            "Off: nothing can be paired, and paired displays get no content any more. Their settings stay.",
          )}
        />
      </SettingGroup>
      {view.enabled && (
        <PairDisplay
          view={view}
          post={post}
          onPaired={(id) => {
            showNotice(t("Display gekoppelt. Lege jetzt fest, was es zeigt.", "Display paired. Now choose what it shows."));
            setOpen(id);
          }}
        />
      )}
      <SettingGroup
        id="display-list"
        title={t("Gekoppelte Displays", "Paired displays")}
        description={t("Ein Display ohne Kontakt seit drei Minuten gilt als offline.", "A display without contact for three minutes counts as offline.")}
      >
        {view.displays.length ? (
          <ul className="display-list">
            {view.displays.map((d) => (
              <DisplayRow key={d.id} display={d} onOpen={() => setOpen(d.id)} />
            ))}
          </ul>
        ) : (
          <EmptyState icon={<Monitor size={18} />} title={t("Noch kein Display", "No display yet")}>
            {t("Öffne Flowplan auf dem Fernseher und gib den Code, den er zeigt, oben ein.", "Open Flowplan on the TV and enter the code it shows above.")}
          </EmptyState>
        )}
      </SettingGroup>
      {chosen && <DisplayEditor key={chosen.id} display={chosen} view={view} post={post} onClose={() => setOpen(null)} />}
    </>
  );
}

function useStatusText() {
  const t = useT();
  return {
    online: { tone: "ok", label: t("Online", "Online") },
    offline: { tone: "warn", label: t("Offline", "Offline") },
    waiting: { tone: "info", label: t("Verbindet sich …", "Connecting …") },
    signedOut: { tone: "off", label: t("Abgemeldet", "Signed out") },
  } as const;
}

function DisplayRow({ display: d, onOpen }: { display: AdminDisplay; onOpen: () => void }) {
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
  const sharers = [...new Map(d.items.filter((i) => i.sharedBy).map((i) => [i.sharedBy!.id, i.sharedBy!.name])).values()];
  const lost = d.items.filter((i) => i.unavailable).length;
  return (
    <li>
      <Monitor size={20} aria-hidden />
      <span className="display-list-text">
        <strong>{d.name}</strong>
        <small>{[kindNames(t)[d.kind], d.room?.name, d.workspace?.name, d.model || platformNames(t)[d.platform]].filter(Boolean).join(" · ")}</small>
        <small>{shows}</small>
        {sharers.length > 0 && <small>{t(`Mit den Leserechten von ${sharers.join(", ")}`, `With the read rights of ${sharers.join(", ")}`)}</small>}
        {d.status === "offline" && seen && <small>{t(`Zuletzt gesehen: ${seen}`, `Last seen: ${seen}`)}</small>}
      </span>
      <span className="display-list-side">
        {lost > 0 && <StatusBadge tone="warn">{lost === 1 ? t("1 Inhalt nicht verfügbar", "1 item unavailable") : t(`${lost} Inhalte nicht verfügbar`, `${lost} items unavailable`)}</StatusBadge>}
        <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
        <button type="button" className="button compact" aria-label={t(`${d.name} bearbeiten`, `Edit ${d.name}`)} onClick={onOpen}>
          {t("Bearbeiten", "Edit")}
        </button>
      </span>
    </li>
  );
}

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

function PairDisplay({ view, post, onPaired }: { view: AdminDisplays; post: (body: Record<string, unknown>) => Promise<{ paired?: string }>; onPaired: (id: string) => void }) {
  const t = useT();
  const fieldId = useId();
  const [code, setCode] = useState(linkedCode);
  const [device, setDevice] = useState<PendingDisplay | null>(null);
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
    if (linkedCode()) history.replaceState(history.state, "", `${location.pathname}${location.search}${settingsHash({ area: "admin", section: "displays" })}`);
  };
  return (
    <SettingGroup
      id="pair"
      title={t("Display koppeln", "Pair a display")}
      description={t("Der Fernseher oder das Tablet zeigt einen Code mit acht Zeichen, zehn Minuten lang gültig.", "The TV or tablet shows a code of eight characters, valid for ten minutes.")}
      actions={status.state === "error" && <SaveState status={status} />}
    >
      {!device ? (
        <form
          className="setting-row"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => setDevice((await api<{ device: PendingDisplay }>("/api/admin/displays", { action: "pair.check", code: plain(code) })).device));
          }}
        >
          <div className="setting-text">
            <label htmlFor={fieldId}>{t("Code auf dem Display", "Code on the display")}</label>
            <small>{t("Oder scanne den QR-Code auf dem Display mit deinem Handy.", "Or scan the QR code on the display with your phone.")}</small>
          </div>
          <div className="setting-control">
            <input id={fieldId} className="control-sm display-code" autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="K7QM 2WPD" value={code} onChange={(e) => setCode(spaced(e.target.value))} />
            <button className="button primary" disabled={plain(code).length !== 8 || status.state === "saving"}>
              {t("Weiter", "Continue")}
            </button>
          </div>
        </form>
      ) : (
        <PairForm
          view={view}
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
      )}
    </SettingGroup>
  );
}

function PairForm({ view, device, busy, onPair, onDecline, onCancel }: { view: AdminDisplays; device: PendingDisplay; busy: boolean; onPair: (fields: Record<string, unknown>) => void; onDecline: () => void; onCancel: () => void }) {
  const t = useT();
  const id = useId();
  // This device was here before: its entry is suggested, so name, room and
  // playlist stay – the administrator decides.
  const before = view.displays.find((d) => d.id === device.knownAs && d.workspace?.member) ?? null;
  const [workspaceId, setWorkspace] = useState(before?.workspace?.id ?? view.workspaces[0]?.id ?? "");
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
        <button type="button" className="button" disabled={busy} onClick={onDecline}>
          {t("Ablehnen", "Decline")}
        </button>
      </SettingRow>
      <SettingRow id={`${id}-workspace`} label={t("Arbeitsbereich", "Workspace")} description={t("Aus ihm kommen Räume und Inhalte.", "Its rooms and content are the ones to choose from.")}>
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
        <SettingRow id={`${id}-entry`} label={t("Eintrag", "Entry")} description={
            displayId && displayId === before?.id
              ? t("Dieses Gerät war schon gekoppelt. Name, Raum, Playlist und Zeitplan bleiben; seine alte Anmeldung endet.", "This device was paired before. Name, room, playlist and schedule stay; its old sign-in ends.")
              : t("Ein abgemeldetes Display weiterverwenden: Playlist und Zeitplan bleiben.", "Reuse a display that signed out: its playlist and schedule stay.")
          }>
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
        <input id={`${id}-name`} className="control-md" required maxLength={80} placeholder={t("z. B. Empfang", "e.g. Reception")} value={name} onChange={(e) => setName(e.target.value)} />
      </SettingRow>
      <SettingRow id={`${id}-kind`} label={t("Art", "Kind")}>
        <Select id={`${id}-kind`} className="control-md" value={kind} onChange={(e) => setKind(e.target.value as AdminDisplay["kind"])}>
          {(["wall", "room", "door"] as const).map((k) => (
            <option key={k} value={k}>
              {kinds[k]}
            </option>
          ))}
        </Select>
      </SettingRow>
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
