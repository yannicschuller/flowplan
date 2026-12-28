"use client";
// Administration → Chat-Apps (modules/notifications/messengers.ts, /api/admin/messengers):
// which chat apps people may connect for notifications, the instance's
// Telegram bot (token checked with getMe, stored sealed, shown as "…abcd"),
// which server addresses people may use, and the deliveries of 24 hours.
import { adminRequestError } from "../admin-directory";
import { useSettingsResource } from "../panel-resource";
import { useState, type FormEvent } from "react";
import { messengerErrorText, messengerNames, messengerServices, TELEGRAM_API, type MessengerAdminStatus, type MessengerService } from "@/modules/notifications/messenger-services";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { confirmOf, SaveState, StatusBadge, Switch } from "@/modules/ui/ui/form-primitives";
import { AdminLoading } from "../shell";
import { useAdminSave, useAdminSaveButton, AdminStatus, FixLink, useDocs, type StatusItem } from "./parts";

type MessengerAction =
  | { action: "bot"; token?: string; apiUrl: string }
  | { action: "bot.remove" }
  | { action: "save"; services: Partial<Record<MessengerService, boolean>> }
  | { action: "save"; allowedHosts: string[] };

export default function MessengersSection() {
  const t = useT();
  const docs = useDocs();
  const { query, replace: setStatus } = useSettingsResource<MessengerAdminStatus>("/api/admin/messengers");
  const status = query.data;
  const [saveState, run] = useAdminSave();
  const [token, setToken] = useState("");
  const [apiUrl, setApiUrl] = useState<string | null>(null);
  const [botState, runBot] = useAdminSaveButton(token.trim());
  const [removal, runRemoval] = useAdminSave();
  const [hosts, setHosts] = useState<string | null>(null);
  const [hostState, runHosts] = useAdminSaveButton();
  if (query.isError) return <p role="alert">{adminRequestError(query.error, t)}</p>;
  if (!status) return <AdminLoading />;

  const busy = [botState, removal, saveState, hostState].some((state) => state.state === "saving");
  const post = async (body: MessengerAction) => setStatus(await api<MessengerAdminStatus>("/api/admin/messengers", body));
  const allowed = messengerServices.filter((s) => status.services[s]);
  const active = messengerServices.reduce((n, s) => n + status.targets[s].active, 0);
  const disabled = messengerServices.reduce((n, s) => n + status.targets[s].disabled, 0);
  const d = status.deliveries;
  const bot = status.bot;
  const items: StatusItem[] = [
    allowed.length
      ? { tone: "ok", label: t(`${allowed.length} von 4 Diensten erlaubt`, `${allowed.length} of 4 services allowed`) }
      : { tone: "off", label: t("Chat-Apps aus", "Chat apps off") },
  ];
  if (status.services.telegram)
    items.push(
      bot.configured && bot.username
        ? { tone: bot.lastError ? "warn" : "ok", label: t(`Telegram-Bot @${bot.username}`, `Telegram bot @${bot.username}`) }
        : bot.lastError === "sealed"
          ? { tone: "error", label: t("Bot-Token nicht lesbar", "Bot token not readable") }
          : { tone: "info", label: t("Kein Telegram-Bot der Instanz", "No instance Telegram bot") },
    );
  if (d.failed) items.push({ tone: "error", label: t(`${d.failed} aufgegeben (24 h)`, `${d.failed} given up (24 h)`) });
  if (d.pending) items.push({ tone: "info", label: t(`${d.pending} in der Warteschlange`, `${d.pending} queued`) });
  const guide = docs("notifications", "chat-apps", "chat-apps");

  const saveBot = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    return runBot(async () => {
      await post({ action: "bot", ...(!!token.trim() && { token: token.trim() }), apiUrl: (apiUrl ?? bot.apiUrl).trim() || TELEGRAM_API });
      setToken("");
      setApiUrl(null);
    });
  };
  const hostText = hosts ?? status.allowedHosts.join("\n");

  return (
    <>
      <AdminStatus items={items} action={<FixLink href={guide}>{t("Anleitung", "Guide")}</FixLink>}>
        {disabled
          ? t(
              `${active} Verbindungen aktiv, ${disabled} nach Fehlern ausgeschaltet · ${d.delivered} Nachrichten in 24 Stunden zugestellt.`,
              `${active} connections active, ${disabled} switched off after errors · ${d.delivered} messages delivered in 24 hours.`,
            )
          : t(`${active} Verbindungen aktiv · ${d.delivered} Nachrichten in 24 Stunden zugestellt.`, `${active} connections active · ${d.delivered} messages delivered in 24 hours.`)}
        {d.lastError ? ` ${t("Letzter Fehler:", "Last error:")} ${messengerErrorText(d.lastError, t)}` : ""}
      </AdminStatus>

      <SettingGroup
        id="services"
        title={t("Erlaubte Dienste", "Allowed services")}
        description={t(
          "Was Personen unter Einstellungen → Benachrichtigungen verbinden dürfen. Ausgeschaltete Dienste bekommen keine Nachrichten mehr; die Verbindungen bleiben gespeichert.",
          "What people may connect under Settings → Notifications. Services switched off get no more messages; the connections stay stored.",
        )}
        actions={<SaveState status={saveState} />}
      >
        {messengerServices.map((service: MessengerService) => (
          <SettingRow
            key={service}
            label={messengerNames[service]}
            description={t(
              `${status.targets[service].active} aktiv · ${status.targets[service].disabled} ausgeschaltet`,
              `${status.targets[service].active} active · ${status.targets[service].disabled} switched off`,
            )}
          >
            <Switch
              label={messengerNames[service]}
              checked={status.services[service]}
              disabled={busy}
              onChange={(on) => run(() => post({ action: "save", services: { [service]: on } }))}
            />
          </SettingRow>
        ))}
        {status.servicesFromEnv && (
          <p className="messenger-form display-grid gap-fixed-12 p-[theme(--spacing-fixed-14)_theme(--spacing-fixed-22)_theme(--spacing-fixed-18)] [border-top:theme(--spacing-fixed-1)_solid_var(--border)] messenger-note m-[0] [font-size:var(--text-sm-plus)]">{t("Vorgabe aus FLOWPLAN_MESSENGERS, bis hier gespeichert wird.", "Default from FLOWPLAN_MESSENGERS until saved here.")}</p>
        )}
      </SettingGroup>

      <SettingGroup
        id="bot"
        title={t("Telegram-Bot der Instanz", "Instance Telegram bot")}
        description={t(
          "Mit einem Bot der Instanz verbinden Personen Telegram mit einem Link und einem Einmal-Code – ohne eigenen Bot. K-Note fragt die Nachrichten des Bots nur ab, während ein Code wartet (getUpdates); eine öffentliche Adresse ist nicht nötig. Erstelle den Bot bei @BotFather.",
          "With a bot of the instance people connect Telegram with a link and a one-time code – without an own bot. K-Note only asks for the bot's messages while a code waits (getUpdates); no public address is needed. Create the bot with @BotFather.",
        )}
        actions={<SaveState status={removal} />}
      >
        {bot.configured && (
          <SettingRow
            label={t("Bot", "Bot")}
            description={
              bot.source === "env"
                ? t("Aus FLOWPLAN_TELEGRAM_BOT_TOKEN – ein hier gespeicherter Token hat Vorrang.", "From FLOWPLAN_TELEGRAM_BOT_TOKEN – a token saved here takes precedence.")
                : t(`Token gespeichert (${bot.tokenHint}), verschlüsselt.`, `Token stored (${bot.tokenHint}), encrypted.`)
            }
          >
            <StatusBadge tone={bot.lastError && bot.lastError !== "sealed" ? "warn" : "ok"}>{bot.username ? `@${bot.username}` : t("Name unbekannt", "Name unknown")}</StatusBadge>
          </SettingRow>
        )}
        {bot.lastError && (
          <SettingRow
            label={t("Letzter Fehler", "Last error")}
            description={
              bot.lastError === "sealed"
                ? t("Der gespeicherte Token wurde mit einem anderen Schlüssel verschlüsselt (z. B. nach einer Wiederherstellung). Bitte neu eingeben.", "The stored token was encrypted with another key (e.g. after a restore). Please enter it again.")
                : bot.lastError === "conflict"
                  ? t("Telegram meldet einen Konflikt: Für den Bot ist ein Webhook gesetzt oder ein anderes Programm fragt ihn ab. Nutze einen eigenen Bot für K-Note.", "Telegram reports a conflict: a webhook is set for the bot or another program polls it. Use a separate bot for K-Note.")
                  : messengerErrorText(bot.lastError, t)
            }
          >
            <StatusBadge tone="error">{t("Fehler", "Error")}</StatusBadge>
          </SettingRow>
        )}
        <form method="post" action="/api/auth/no-script" className="messenger-form display-grid gap-fixed-12 p-[theme(--spacing-fixed-14)_theme(--spacing-fixed-22)_theme(--spacing-fixed-18)] [border-top:theme(--spacing-fixed-1)_solid_var(--border)]" onSubmit={saveBot} aria-label={t("Telegram-Bot der Instanz", "Instance Telegram bot")}>
          <label>
            {t("Bot-Token", "Bot token")}
            <input type="password" autoComplete="off" placeholder={bot.source === "stored" ? t(`leer lassen: bleibt ${bot.tokenHint}`, `leave empty: keeps ${bot.tokenHint}`) : "123456:ABC…"} readOnly={busy} value={token} onChange={(e) => setToken(e.target.value)} />
          </label>
          <label>
            {t("API-Adresse", "API address")}
            <input type="url" placeholder={TELEGRAM_API} readOnly={busy} value={apiUrl ?? (bot.apiUrlDefault ? "" : bot.apiUrl)} onChange={(e) => setApiUrl(e.target.value)} />
            <small>{t("Leer: api.telegram.org. Sonst ein eigener Bot-API-Server oder ein Relay/Proxy (auch im eigenen Netz).", "Empty: api.telegram.org. Otherwise an own Bot API server or a relay/proxy (also in the own network).")}</small>
          </label>
          <div className="messenger-actions flex flex-wrap gap-fixed-8">
            <ConfirmButton type="submit" className="button primary" state={confirmOf(botState)} done={t("Gespeichert", "Saved")} disabled={busy || (!token.trim() && bot.source !== "stored")}>
              {t("Prüfen und speichern", "Check and save")}
            </ConfirmButton>
            {bot.source === "stored" && (
              <button type="button" className="button" disabled={busy} onClick={() => runRemoval(() => post({ action: "bot.remove" }))}>
                {t("Bot entfernen", "Remove bot")}
              </button>
            )}
            <SaveState status={botState} errorOnly />
          </div>
        </form>
      </SettingGroup>

      <SettingGroup
        id="hosts"
        title={t("Server-Adressen", "Server addresses")}
        description={t(
          "Leer: Personen dürfen jeden öffentlichen Server für Gotify, ntfy, Matrix und eigene Telegram-Bots angeben. Sonst nur diese Hosts, einer pro Zeile (*.example.org für Subdomains); api.telegram.org und ntfy.sh gehen immer.",
          "Empty: people may name any public server for Gotify, ntfy, Matrix and own Telegram bots. Otherwise only these hosts, one per line (*.example.org for subdomains); api.telegram.org and ntfy.sh always work.",
        )}
      >
        <SettingRow
          label={t("Interne Adressen", "Internal addresses")}
          description={t(
            "Server im eigenen Netz erlaubt FLOWPLAN_MESSENGER_ALLOW_PRIVATE=true (sonst gilt FLOWPLAN_WEBHOOK_ALLOW_PRIVATE).",
            "FLOWPLAN_MESSENGER_ALLOW_PRIVATE=true allows servers in the own network (otherwise FLOWPLAN_WEBHOOK_ALLOW_PRIVATE applies).",
          )}
        >
          <StatusBadge tone={status.allowPrivate ? "warn" : "ok"}>{status.allowPrivate ? t("erlaubt", "allowed") : t("gesperrt", "blocked")}</StatusBadge>
        </SettingRow>
        <form
          className="messenger-form display-grid gap-fixed-12 p-[theme(--spacing-fixed-14)_theme(--spacing-fixed-22)_theme(--spacing-fixed-18)] [border-top:theme(--spacing-fixed-1)_solid_var(--border)]"
          onSubmit={(e) => {
            e.preventDefault();
            if (busy || hosts === null) return;
            return runHosts(async () => {
              await post({ action: "save", allowedHosts: hostText.split(/[\s,]+/).filter(Boolean) });
              setHosts(null);
            });
          }}
        >
          <label>
            {t("Erlaubte Hosts", "Allowed hosts")}
            <textarea className="messenger-hosts w-full min-h-fixed-90 [font-family:var(--font-mono)]" placeholder={"ntfy.example.org\n*.example.org"} readOnly={busy} value={hostText} onChange={(e) => setHosts(e.target.value)} />
          </label>
          <div className="messenger-actions flex flex-wrap gap-fixed-8">
            <ConfirmButton type="submit" className="button" state={confirmOf(hostState)} done={t("Gespeichert", "Saved")} disabled={busy || hosts === null}>
              {t("Speichern", "Save")}
            </ConfirmButton>
            <SaveState status={hostState} errorOnly />
          </div>
        </form>
      </SettingGroup>
    </>
  );
}
