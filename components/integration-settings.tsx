"use client";
// Settings → API & KI-Assistenten: personal API tokens (lib/api-tokens.ts),
// connected apps (components/connected-apps.tsx) and how AI assistants connect over MCP (lib/mcp.ts). The workspace's
// webhooks have their own section (components/webhook-settings.tsx).
import { clockOptions } from "@/lib/clock";
import { CopyButton } from "./confirm-button";
import { confirmDanger } from "./confirm-dialog";
import { useT } from "./i18n";
import { LOCALE_TAG, tr } from "@/lib/locale-tag";
import { useId, useState } from "react";
import { Key, Trash } from "@phosphor-icons/react";
import { api } from "./ui";
import { choiceKeys } from "./choice-keys";
import { Select } from "./select";
import { useLoad } from "./use-load";
import { CONTROL, EmptyState, GroupLoading, ResponsiveTable, SettingGroup, SettingRow, StatusBadge, type Tone } from "./settings-ui";
import { useModuleShown } from "@/lib/feature-modules-client";
import { ConnectedAppsSettings, useConnectedApps } from "./connected-apps";

type Token = {
  id: string;
  name: string;
  scope: "read" | "write" | "clipper";
  prefix: string;
  created_at: number;
  last_used_at: number | null;
  expires_at: number | null;
  // "KI und Transkription" (#199): 1 when the token was created with it.
  ai?: number;
  // "Marketplace-Prüfung": 1 when the token may run the import check.
  marketplace_check?: number;
};
type McpClient = "claude-code" | "claude-desktop" | "chatgpt" | "other";
// How Claude, ChatGPT and other AI clients connect (lib/mcp.ts, app/api/mcp).
// signIn: the app may connect by signing in (#1862), then ChatGPT needs the
// address alone.
function mcpConfig(client: McpClient, url: string, token: string, signIn: boolean) {
  if (client === "claude-code")
    return `claude mcp add --transport http flowplan ${url} \\\n  --header "Authorization: Bearer ${token}"`;
  if (client === "claude-desktop")
    return JSON.stringify(
      {
        mcpServers: {
          flowplan: {
            command: "npx",
            args: ["-y", "mcp-remote", url, "--header", "Authorization:${FLOWPLAN_AUTH}"],
            env: { FLOWPLAN_AUTH: `Bearer ${token}` },
          },
        },
      },
      null,
      2,
    );
  if (client === "chatgpt" && signIn) return url;
  if (client === "chatgpt") return `URL: ${url}\nAuthorization: Bearer ${token}`;
  return JSON.stringify(
    { mcpServers: { flowplan: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } },
    null,
    2,
  );
}
function McpSettings({ url, token, signIn }: { url: string; token: string; signIn: boolean }) {
  const t = useT();
  const [client, setClient] = useState<McpClient>("claude-code");
  const config = mcpConfig(client, url, token || "fp_…", signIn);
  const hints: Record<McpClient, string> = {
    "claude-code": t("Im Terminal ausführen. Mit --scope user gilt die Verbindung in allen Projekten.", "Run in a terminal. With --scope user the connection works in all projects."),
    "claude-desktop": t(
      "In Claude Desktop unter Einstellungen → Entwickler → Konfiguration bearbeiten in claude_desktop_config.json eintragen und Claude neu starten (benötigt Node.js).",
      "In Claude Desktop open Settings → Developer → Edit config, add this to claude_desktop_config.json and restart Claude (needs Node.js).",
    ),
    chatgpt: signIn
      ? t(
          "In ChatGPT (Entwicklermodus) unter Einstellungen → Apps & Konnektoren einen Konnektor mit dieser Adresse erstellen und als Authentifizierung OAuth wählen. ChatGPT öffnet dann Flowplan: anmelden, Zugriff erlauben, fertig.",
          "In ChatGPT (developer mode) create a connector under Settings → Apps & Connectors with this address and choose OAuth as authentication. ChatGPT then opens Flowplan: sign in, allow access, done.",
        )
      : t(
      "In ChatGPT (Entwicklermodus) unter Einstellungen → Apps & Konnektoren einen Konnektor mit dieser Adresse erstellen und, falls angeboten, Authentifizierung per Token wählen.",
      "In ChatGPT (developer mode) create a connector under Settings → Apps & Connectors with this address and, where offered, choose token authentication.",
    ),
    other: t(
      "Für Cursor, VS Code, Windsurf und andere Clients mit Streamable HTTP und eigenen Kopfzeilen.",
      "For Cursor, VS Code, Windsurf and other clients with Streamable HTTP and custom headers.",
    ),
  };
  return (
    <SettingGroup
      id="mcp"
      title={t("KI-Assistenten (MCP)", "AI assistants (MCP)")}
      description={t(
        "Verbinde Claude, ChatGPT oder andere MCP-Clients mit deinem Flowplan. Sie suchen, lesen und erstellen Seiten und Einträge (wenn du Schreiben erlaubst), immer nur mit deinen Rechten.",
        "Connect Claude, ChatGPT or other MCP clients to your Flowplan. They search, read and create pages and records (if you allow writing), always with your permissions only.",
      )}
    >
      <SettingRow label={t("Adresse", "Address")} description={signIn ? t("Apps wie ChatGPT melden dich damit an. Andere schicken ein Token von oben in der Kopfzeile Authorization mit.", "Apps such as ChatGPT sign you in with it. Others send a token from above in the Authorization header.") : t("Streamable HTTP; das Token kommt in die Kopfzeile Authorization.", "Streamable HTTP; the token goes into the Authorization header.")}>
        <code className="api-code" aria-label={t("MCP-Adresse", "MCP address")}>
          {url}
        </code>
        <CopyButton className="button" value={url} />
      </SettingRow>
      <div className="setting-row wide">
        <div className="setting-text">
          <span className="setting-label" id="mcp-client-label">
            {t("Client", "Client")}
          </span>
          <small>{hints[client]}</small>
        </div>
        <div className="setting-control mcp-client-control">
          <div className="segmented mcp-clients" role="tablist" aria-labelledby="mcp-client-label" onKeyDown={choiceKeys}>
            {(
              [
                ["claude-code", "Claude Code"],
                ["claude-desktop", "Claude Desktop"],
                ["chatgpt", "ChatGPT"],
                ["other", t("Andere", "Other")],
              ] as [McpClient, string][]
            ).map(([id, label]) => (
              <button key={id} role="tab" type="button" id={`mcp-tab-${id}`} aria-selected={client === id} aria-controls="mcp-client-panel" tabIndex={client === id ? 0 : -1} data-active={client === id} onClick={() => setClient(id)}>
                {label}
              </button>
            ))}
          </div>
          <div className="mcp-client-control" role="tabpanel" id="mcp-client-panel" aria-labelledby={`mcp-tab-${client}`}>
            <pre className="mcp-config" aria-label={t("Beispielkonfiguration", "Example configuration")}>
              {config}
            </pre>
            <div className="api-row-actions">
              <CopyButton className="button" value={config}>
                {t("Konfiguration kopieren", "Copy configuration")}
              </CopyButton>
            </div>
          </div>
        </div>
      </div>
      <p className="setting-note">
        {t(
          "Lese-Zugriff bietet nur Lese-Werkzeuge. Widerrufe das Token oder trenne die App, um die Verbindung sofort zu beenden. Das Token nie in eine Adresse schreiben.",
          "Read access only offers read tools. Revoke the token or disconnect the app to end the connection at once. Never put the token into an address.",
        )}
      </p>
    </SettingGroup>
  );
}
const when = (ms: number | null) =>
  ms ? new Date(ms).toLocaleString(LOCALE_TAG, clockOptions({ dateStyle: "short", timeStyle: "short" })) : tr("nie", "never");

// The secret shown once after creating a token (or a webhook).
export function FreshSecret({ label, value }: { label: string; value: string }) {
  const t = useT();
  return (
    <div className="integration-secret" role="status">
      <strong>
        {label} {t("– nur jetzt sichtbar:", "– visible only now:")}
      </strong>
      <code>{value}</code>
      <CopyButton className="button" value={value} />
    </div>
  );
}

// Settings → API & KI-Assistenten: personal tokens and MCP.
export function IntegrationSettings({ onError }: { onError: (message: string) => void }) {
  const t = useT();
  // The AI switched off in Funktionen (#1374): tokens without AI, no assistants.
  const aiShown = useModuleShown("ai");
  const { data: tokens, error: failed, reload: load } = useLoad(() => api<Token[]>("/api/tokens"), { onError });
  const [tokenName, setTokenName] = useState(""),
    [scope, setScope] = useState<"read" | "write" | "clipper">("read"),
    [days, setDays] = useState(""),
    // Off unless chosen (#199): AI, transcription and meeting notes.
    [ai, setAi] = useState(false),
    // Off unless chosen: the import check of marketplace packages only.
    [marketplaceCheck, setMarketplaceCheck] = useState(false),
    [fresh, setFresh] = useState<{ label: string; value: string } | null>(null),
    [busy, setBusy] = useState(false);
  const explained = useId();
  const apps = useConnectedApps(onError);
  const origin = typeof location === "undefined" ? "" : location.origin;
  const scopes: Record<Token["scope"], { label: string; tone: Tone }> = {
    read: { label: t("Nur lesen", "Read only"), tone: "info" },
    write: { label: t("Lesen und schreiben", "Read and write"), tone: "warn" },
    clipper: { label: t("Nur Browser-Erweiterung", "Browser extension only"), tone: "off" },
  };
  const revoke = async (token: Token) => {
    if (!(await confirmDanger(t(`API-Token „${token.name}“ widerrufen? Was es verwendet, verliert sofort den Zugriff.`, `Revoke the API token “${token.name}”? Whatever uses it loses access at once.`), t("Widerrufen", "Revoke")))) return;
    await api("/api/command", { action: "token.revoke", id: token.id }).catch((e) => onError((e as Error).message));
    await load();
  };
  return (
    <>
      <SettingGroup
        id="tokens"
        title={t("Persönliche API-Tokens", "Personal API tokens")}
        description={
          <>
            {t("Für Skripte, n8n oder Home Assistant: Anfragen mit", "For scripts, n8n or Home Assistant: requests with")} <code>Authorization: Bearer fp_…</code>{" "}
            {t("handeln mit deinen Rechten. Lese-Tokens können nichts ändern.", "act with your permissions. Read tokens cannot change anything.")}
          </>
        }
      >
        {fresh && (
          <div className="setting-row wide">
            <FreshSecret label={fresh.label} value={fresh.value} />
          </div>
        )}
        <div className="setting-row wide">
          {!tokens ? (
            <GroupLoading error={failed} onRetry={load} />
          ) : !tokens.length ? (
            <EmptyState icon={<Key size={20} />} title={t("Noch keine Tokens", "No tokens yet")}>
              {t("Erstelle unten ein Token, z. B. für Home Assistant oder einen KI-Assistenten.", "Create a token below, e.g. for Home Assistant or an AI assistant.")}
            </EmptyState>
          ) : (
            <div className="integration-list">
              <ResponsiveTable
                label={t("Persönliche API-Tokens", "Personal API tokens")}
                rows={tokens}
                rowKey={(token) => token.id}
                columns={[
                  {
                    key: "name",
                    header: t("Name", "Name"),
                    primary: true,
                    render: (token) => (
                      <span className="api-token-name">
                        <strong>{token.name}</strong>
                        <code>{token.prefix}…</code>
                      </span>
                    ),
                  },
                  { key: "scope", header: t("Rechte", "Permissions"), render: (token) => (
                      <span className="api-token-badges">
                        <StatusBadge tone={scopes[token.scope].tone}>{scopes[token.scope].label}</StatusBadge>
                        {!!token.ai && <StatusBadge tone="info">{t("KI und Transkription", "AI and transcription")}</StatusBadge>}
                        {!!token.marketplace_check && <StatusBadge tone="info">{t("Marketplace-Prüfung", "Marketplace check")}</StatusBadge>}
                      </span>
                    ),
                  },
                  { key: "used", header: t("Zuletzt benutzt", "Last used"), render: (token) => when(token.last_used_at) },
                  { key: "created", header: t("Erstellt", "Created"), hideOnPhone: true, render: (token) => when(token.created_at) },
                  { key: "expires", header: t("Gültig bis", "Valid until"), render: (token) => (token.expires_at ? when(token.expires_at) : t("Unbegrenzt", "No limit")) },
                  {
                    key: "actions",
                    header: t("Aktionen", "Actions"),
                    align: "end",
                    render: (token) => (
                      <button className="icon-button" aria-label={t(`Token ${token.name} widerrufen`, `Revoke token ${token.name}`)} title={t("Widerrufen", "Revoke")} onClick={() => void revoke(token)}>
                        <Trash size={16} />
                      </button>
                    ),
                  },
                ]}
              />
            </div>
          )}
        </div>
        <form
          className="setting-row wide api-token-form"
          aria-label={t("Neues Token", "New token")}
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              const r = await api<{ token: string }>("/api/command", { action: "token.create", name: tokenName, scope, days: days ? Number(days) : null, ai: aiShown && ai && scope !== "clipper", marketplaceCheck: marketplaceCheck && scope !== "clipper" });
              setFresh({ label: t(`Token „${tokenName}“`, `Token “${tokenName}”`), value: r.token });
              setTokenName("");
              setDays("");
              setAi(false);
              setMarketplaceCheck(false);
              await load();
            } catch (error) {
              onError((error as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            {t("Name des Tokens", "Token name")}
            <input id="token-name" className={CONTROL.md} required maxLength={80} value={tokenName} onChange={(e) => setTokenName(e.target.value)} placeholder={t("z. B. Home Assistant", "e.g. Home Assistant")} />
          </label>
          <label>
            {t("Rechte", "Permissions")}
            <Select className={CONTROL.md} value={scope} onChange={(e) => setScope(e.target.value as "read" | "write" | "clipper")} aria-label={t("Rechte des Tokens", "Token permissions")}>
              <option value="read">{t("Nur lesen", "Read only")}</option>
              <option value="write">{t("Lesen und schreiben", "Read and write")}</option>
              <option value="clipper">{t("Nur Browser-Erweiterung (Web-Clipper)", "Browser extension only (web clipper)")}</option>
            </Select>
          </label>
          <label>
            {t("Gültig", "Valid")}
            <Select className={CONTROL.md} value={days} onChange={(e) => setDays(e.target.value)} aria-label={t("Gültigkeit des Tokens", "Token validity")}>
              <option value="">{t("Unbegrenzt", "No limit")}</option>
              <option value="30">{t("30 Tage", "30 days")}</option>
              <option value="90">{t("90 Tage", "90 days")}</option>
              <option value="365">{t("1 Jahr", "1 year")}</option>
            </Select>
          </label>
          {/* One group: the two wrap together. */}
          <div className="api-token-checks">
            {aiShown && (
            <div className="api-token-option">
              <label className="api-token-ai">
                <input type="checkbox" aria-describedby={`${explained}-ai`} checked={ai && scope !== "clipper"} disabled={scope === "clipper"} onChange={(e) => setAi(e.target.checked)} />
                {t("KI und Transkription", "AI and transcription")}
              </label>
              <small id={`${explained}-ai`}>{t("KI-Funktionen, Transkription und Besprechungsnotizen – zählen gegen dieselben KI-Grenzen wie die Oberfläche", "AI features, transcription and meeting notes – count against the same AI limits as the interface")}</small>
            </div>
            )}
            <div className="api-token-option">
              <label className="api-token-ai">
                <input type="checkbox" aria-describedby={`${explained}-check`} checked={marketplaceCheck && scope !== "clipper"} disabled={scope === "clipper"} onChange={(e) => setMarketplaceCheck(e.target.checked)} />
                {t("Marketplace-Prüfung", "Marketplace check")}
              </label>
              <small id={`${explained}-check`}>{t("Prüft Marketplace-Pakete wie ein Import und nimmt alles wieder zurück – importiert nie wirklich", "Checks marketplace packages like an import and undoes everything – never really imports")}</small>
            </div>
          </div>
          <button className="button primary" disabled={busy}>
            {t("Token erstellen", "Create token")}
          </button>
        </form>
        <p className="setting-note">
          {t("Beispiel:", "Example:")} <code>curl -H &quot;Authorization: Bearer fp_…&quot; {origin}/api/bootstrap</code>
        </p>
      </SettingGroup>
      {(aiShown || !!apps.state?.apps.length) && <ConnectedAppsSettings {...apps} onError={onError} />}
      {aiShown && <McpSettings url={apps.state?.address || `${origin}/api/mcp`} signIn={apps.state?.available === "yes"} token={fresh?.value.startsWith("fp_") ? fresh.value : ""} />}
    </>
  );
}
