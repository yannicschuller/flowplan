"use client";
// Settings → Netzlaufwerk (#1663, modules/webdav/webdav.ts): the address of the folders
// for Finder, Explorer and others, and the app passwords they sign in with
// (modules/webdav/webdav-passwords.ts). Only there while the administration has it on
// (modules/settings/ui/settings.tsx).
import { useCallback, useId, useState } from "react";
import { Check, Copy, HardDrives, Trash } from "@phosphor-icons/react";
import { displayDate } from "@/modules/shared/display-date";
import { WEBDAV_NAME_MAX, type WebdavPassword, type WebdavScope, type WebdavSettings } from "@/modules/webdav/webdav-shared";
import { useTimeout } from "@/modules/ui/ui/browser-effects";
import { copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { CONTROL, EmptyState, ResponsiveTable, StatusBadge } from "@/modules/ui/ui/form-primitives";
import { api } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { FixLink, useDocs } from "../admin/parts";
import { settingsError, useUserSettings } from "../user-context";

// A value to take over into another program.
function CopyValue({ label, value }: { label: string; value: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  useTimeout(() => setCopied(false), copied ? 2000 : null);
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <code className="min-w-0 text-md wrap-anywhere select-all font-code">{value}</code>
      <button
        type="button"
        className="button"
        aria-label={t(`${label} kopieren`, `Copy ${label}`)}
        onClick={async () => {
          if (await copyToClipboard(value)) setCopied(true);
        }}
      >
        {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} <span aria-live="polite">{copied ? t("Kopiert", "Copied") : t("Kopieren", "Copy")}</span>
      </button>
    </span>
  );
}

export default function DriveSection() {
  const { boot } = useUserSettings();
  return boot.instance?.webdav ? <Drive /> : null;
}

const readSettings = (signal?: AbortSignal) => api<WebdavSettings>("/api/webdav-passwords", undefined, {}, signal);

function Drive() {
  const t = useT();
  const docs = useDocs();
  const { onError } = useUserSettings();
  const [settings, setSettings] = useState<WebdavSettings | null>(null);
  const [fresh, setFresh] = useState<{ name: string; password: string } | null>(null);
  const failed = useCallback((e: Parameters<typeof settingsError>[0]) => onError(settingsError(e)), [onError]);
  useAbortableTask(readSettings, { onSuccess: setSettings, onError: failed });
  const load = async () => {
    try {
      setSettings(await readSettings());
    } catch (e) {
      failed(e);
    }
  };
  const revoke = async (password: WebdavPassword) => {
    if (!(await confirmDanger(t(`App-Passwort „${password.name}“ widerrufen? Geräte, die es verwenden, verlieren sofort die Verbindung.`, `Revoke the app password “${password.name}”? Devices that use it lose their connection at once.`), t("Widerrufen", "Revoke")))) return;
    await api("/api/command", { action: "webdav.revoke", id: password.id }).catch(failed);
    setFresh(null);
    await load();
  };
  return (
    <>
      <SettingGroup
        id="drive"
        title={t("Verbinden", "Connect")}
        description={t(
          "Deine Bereiche und Ordner in Finder, Windows-Explorer oder anderen Apps öffnen (WebDAV). Melde dich dort mit einem App-Passwort an, nie mit dem Passwort deines Kontos.",
          "Open your spaces and folders in Finder, Windows Explorer or other apps (WebDAV). Sign in there with an app password, never with your account's password.",
        )}
      >
        <SettingRow label={t("Adresse", "Address")}>
          {settings && <CopyValue label={t("Adresse", "Address")} value={settings.address} />}
        </SettingRow>
        <SettingRow label={t("Benutzername", "User name")}>
          {settings && <CopyValue label={t("Benutzername", "User name")} value={settings.username} />}
        </SettingRow>
        {settings?.address.startsWith("http:") && (
          <p className="setting-note">{t("Diese Instanz läuft ohne HTTPS. Windows verbindet sich so nicht, und App-Passwörter gehen unverschlüsselt durchs Netz.", "This instance runs without HTTPS. Windows won't connect like this, and app passwords travel through the network unencrypted.")}</p>
        )}
        <SettingRow label={t("So geht es", "How to")} description={t("Schritt für Schritt für macOS, Windows, Linux und rclone.", "Step by step for macOS, Windows, Linux and rclone.")}>
          <FixLink href={docs("network-drive")}>{t("Anleitung", "Guide")}</FixLink>
        </SettingRow>
      </SettingGroup>
      <SettingGroup
        id="drive-passwords"
        title={t("App-Passwörter", "App passwords")}
        description={t("Am besten eines pro Gerät. So kannst du ein einzelnes widerrufen, wenn ein Gerät verloren geht.", "Best one per device, so you can revoke a single one if a device gets lost.")}
      >
        {fresh && (
          <div className="setting-row wide">
            <div className="integration-secret" role="status">
              <strong>{t(`App-Passwort „${fresh.name}“ – nur jetzt sichtbar:`, `App password “${fresh.name}” – visible only now:`)}</strong>
              <CopyValue label={t("App-Passwort", "App password")} value={fresh.password} />
            </div>
          </div>
        )}
        <div className="setting-row wide">
          {settings && !settings.passwords.length ? (
            <EmptyState icon={<HardDrives size={20} />} title={t("Noch keine App-Passwörter", "No app passwords yet")}>
              {t("Erstelle unten eines, dann kannst du dich verbinden.", "Create one below, then you can connect.")}
            </EmptyState>
          ) : (
            <div className="integration-list [list-style:none] m-[0] p-[0]">
              <Passwords passwords={settings?.passwords ?? []} onRevoke={revoke} />
            </div>
          )}
        </div>
        {settings && (
          <NewPassword
            spaces={settings.spaces}
            onCreate={async (input) => {
              try {
                const made = await api<{ password: string }>("/api/command", { action: "webdav.create", ...input });
                setFresh({ name: input.name, password: made.password });
                await load();
                return true;
              } catch (e) {
                failed(e);
                return false;
              }
            }}
          />
        )}
      </SettingGroup>
    </>
  );
}

function Passwords({ passwords, onRevoke }: { passwords: WebdavPassword[]; onRevoke: (password: WebdavPassword) => Promise<void> }) {
  const t = useT();
  return (
    <ResponsiveTable
      label={t("App-Passwörter", "App passwords")}
      rows={passwords}
      rowKey={(p) => p.id}
      columns={[
        {
          key: "name",
          header: t("Name", "Name"),
          primary: true,
          render: (p) => (
            <span className="api-token-name display-grid gap-fixed-2 min-w-[0]">
              <strong>{p.name}</strong>
              <small>{p.spaces === null ? t("Alle Bereiche", "All spaces") : p.spaces.join(", ") || t("Kein Bereich mehr", "No space any more")}</small>
            </span>
          ),
        },
        {
          key: "scope",
          header: t("Rechte", "Permissions"),
          render: (p) => (
            <span className="api-token-badges inline-flex flex-wrap gap-fixed-4">
              <StatusBadge tone={p.scope === "write" ? "warn" : "info"}>{p.scope === "write" ? t("Lesen und schreiben", "Read and write") : t("Nur lesen", "Read only")}</StatusBadge>
              {p.expiresAt !== null && p.expiresAt <= Date.now() && <StatusBadge tone="off">{t("Abgelaufen", "Expired")}</StatusBadge>}
            </span>
          ),
        },
        { key: "used", header: t("Zuletzt benutzt", "Last used"), render: (p) => (p.lastUsedAt ? displayDate(p.lastUsedAt) : t("Noch nie", "Never")) },
        { key: "expires", header: t("Gültig bis", "Valid until"), render: (p) => (p.expiresAt ? displayDate(p.expiresAt) : t("Unbegrenzt", "No limit")) },
        {
          key: "actions",
          header: t("Aktionen", "Actions"),
          align: "end",
          render: (p) => (
            <button type="button" className="icon-button" aria-label={t(`App-Passwort ${p.name} widerrufen`, `Revoke app password ${p.name}`)} title={t("Widerrufen", "Revoke")} onClick={() => onRevoke(p)}>
              <Trash size={16} />
            </button>
          ),
        },
      ]}
    />
  );
}

type Input = { name: string; scope: WebdavScope; spaces: string[] | null; days: number | null };
function NewPassword({ spaces, onCreate }: { spaces: WebdavSettings["spaces"]; onCreate: (input: Input) => Promise<boolean> }) {
  const t = useT();
  const id = useId();
  const [name, setName] = useState(""),
    [scope, setScope] = useState<WebdavScope>("write"),
    [days, setDays] = useState(""),
    // null: all of them.
    [chosen, setChosen] = useState<string[] | null>(null),
    [busy, setBusy] = useState(false);
  const several = new Set(spaces.map((s) => s.workspace)).size > 1;
  return (
    <form
      className="setting-row wide api-token-form"
      aria-label={t("Neues App-Passwort", "New app password")}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        if (await onCreate({ name: name.trim(), scope, spaces: chosen, days: days ? Number(days) : null })) {
          setName("");
          setChosen(null);
        }
        setBusy(false);
      }}
    >
      <label>
        {t("Name", "Name")}
        <input className={CONTROL.md} required maxLength={WEBDAV_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("z. B. Laptop", "e.g. Laptop")} />
      </label>
      <label>
        {t("Rechte", "Permissions")}
        <Select className={CONTROL.md} value={scope} onChange={(e) => setScope(e.target.value === "read" ? "read" : "write")} aria-label={t("Rechte des App-Passworts", "App password permissions")}>
          <option value="write">{t("Lesen und schreiben", "Read and write")}</option>
          <option value="read">{t("Nur lesen", "Read only")}</option>
        </Select>
      </label>
      <label>
        {t("Gültig", "Valid")}
        <Select className={CONTROL.md} value={days} onChange={(e) => setDays(e.target.value)} aria-label={t("Gültigkeit des App-Passworts", "App password validity")}>
          <option value="">{t("Unbegrenzt", "No limit")}</option>
          <option value="30">{t("30 Tage", "30 days")}</option>
          <option value="90">{t("90 Tage", "90 days")}</option>
          <option value="365">{t("1 Jahr", "1 year")}</option>
        </Select>
      </label>
      <label>
        {t("Bereiche", "Spaces")}
        <Select className={CONTROL.md} value={chosen ? "some" : "all"} onChange={(e) => setChosen(e.target.value === "some" ? [] : null)} aria-label={t("Bereiche des App-Passworts", "App password spaces")}>
          <option value="all">{t("Alle, auch künftige", "All, future ones too")}</option>
          <option value="some">{t("Ausgewählte", "Chosen ones")}</option>
        </Select>
      </label>
      {chosen && (
        <fieldset className="m-0 max-h-65 min-w-0 basis-full overflow-y-auto border-0 p-0" aria-describedby={chosen.length ? undefined : `${id}-none`}>
          <legend className="mb-1 p-0 text-md text-secondary-text">{t("Diese Bereiche öffnet das App-Passwort", "The app password opens these spaces")}</legend>
          {spaces.map((s) => (
            <label key={s.id} className="m-0 flex min-h-8 flex-row items-center gap-2 rounded-control px-2 text-md text-foreground mouse-only:hover:bg-hover pointer-coarse:min-h-11">
              <input type="checkbox" checked={chosen.includes(s.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, s.id] : chosen.filter((c) => c !== s.id))} />
              <span className="min-w-0 wrap-anywhere">
                {s.name}
                {several && <small className="ml-2 text-sm text-muted-foreground">{s.workspace}</small>}
              </span>
            </label>
          ))}
          {!chosen.length && <p className="m-0 text-sm text-muted-foreground" id={`${id}-none`}>{t("Wähle mindestens einen Bereich.", "Choose at least one space.")}</p>}
        </fieldset>
      )}
      <button className="button primary" disabled={busy || chosen?.length === 0}>
        {t("App-Passwort erstellen", "Create app password")}
      </button>
    </form>
  );
}
