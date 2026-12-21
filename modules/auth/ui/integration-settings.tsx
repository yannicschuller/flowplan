"use client";
// Settings → API & KI-Assistenten: personal API tokens (modules/auth/api-tokens.ts)
// and how AI assistants connect over MCP (modules/mcp/mcp.ts). The workspace's
// webhooks have their own section (modules/notifications/ui/webhook-settings.tsx).
import { accountMessage } from "./account-message";
import { displayDateTime } from "@/modules/shared/display-date";
import { copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { useT } from "@/modules/i18n/ui/i18n";
import { tr } from "@/modules/i18n/locale-tag";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useCallback, useState } from "react";
import { Copy, Key, Trash } from "@phosphor-icons/react";
import { api } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { FreshSecret } from "@/modules/settings-kit/ui/fresh-secret";
import { CONTROL, EmptyState, ResponsiveTable, StatusBadge, type Tone } from "@/modules/ui/ui/form-primitives";
import { useModuleShown } from "@/modules/feature-modules/feature-modules-client";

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
// How Claude, ChatGPT and other AI clients connect (modules/mcp/mcp.ts, app/api/mcp).
function mcpConfig(client: McpClient, url: string, token: string) {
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
  if (client === "chatgpt") return `URL: ${url}\nAuthorization: Bearer ${token}`;
  return JSON.stringify(
    { mcpServers: { flowplan: { type: "http", url, headers: { Authorization: `Bearer ${token}` } } } },
    null,
    2,
  );
}
function McpSettings({ origin, token, onError }: { origin: string; token: string; onError: (message: string) => void }) {
  const t = useT();
  const [client, setClient] = useState<McpClient>("claude-code");
  const copy = async (text: string) => {
    if (!(await copyToClipboard(text))) onError(t("Kopieren fehlgeschlagen.", "Copying failed."));
  };
  const url = `${origin}/api/mcp`;
  const config = mcpConfig(client, url, token || "fp_…");
  const hints = {
    "claude-code": t("Im Terminal ausführen. Mit --scope user gilt die Verbindung in allen Projekten.", "Run in a terminal. With --scope user the connection works in all projects."),
    "claude-desktop": t(
      "In Claude Desktop unter Einstellungen → Entwickler → Konfiguration bearbeiten in claude_desktop_config.json eintragen und Claude neu starten (benötigt Node.js).",
      "In Claude Desktop open Settings → Developer → Edit config, add this to claude_desktop_config.json and restart Claude (needs Node.js).",
    ),
    chatgpt: t(
      "In ChatGPT (Entwicklermodus) unter Einstellungen → Apps & Konnektoren einen Konnektor mit dieser Adresse erstellen und, falls angeboten, Authentifizierung per Token wählen.",
      "In ChatGPT (developer mode) create a connector under Settings → Apps & Connectors with this address and, where offered, choose token authentication.",
    ),
    other: t(
      "Für Cursor, VS Code, Windsurf und andere Clients mit Streamable HTTP und eigenen Kopfzeilen.",
      "For Cursor, VS Code, Windsurf and other clients with Streamable HTTP and custom headers.",
    ),
  } satisfies Record<McpClient, string>;
  return (
    <SettingGroup
      id="mcp"
      title={t("KI-Assistenten (MCP)", "AI assistants (MCP)")}
      description={t(
        "Verbinde Claude, ChatGPT oder andere MCP-Clients mit deinem K-Note. Sie suchen, lesen und – mit einem Schreib-Token – erstellen Seiten und Datensätze, immer nur mit deinen Rechten. Erstelle dafür oben ein eigenes Token.",
        "Connect Claude, ChatGPT or other MCP clients to your K-Note. They search, read and – with a write token – create pages and records, always with your permissions only. Create a dedicated token above.",
      )}
    >
      <SettingRow label={t("Adresse", "Address")} description={t("Streamable HTTP; das Token kommt in die Kopfzeile Authorization.", "Streamable HTTP; the token goes into the Authorization header.")}>
        <code className="api-code p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-10)] rounded-[theme(--spacing-fixed-8)] [background:var(--hover)] [font-family:var(--font-mono)] [font-size:var(--text-md)] wrap-anywhere" aria-label={t("MCP-Adresse", "MCP address")}>
          {url}
        </code>
        <button className="button" onClick={() => copy(url)}>
          <Copy size={14} aria-hidden /> {t("Kopieren", "Copy")}
        </button>
      </SettingRow>
      <div className="setting-row wide">
        <div className="setting-text display-grid min-w-[0]">
          <span className="setting-label" id="mcp-client-label">
            {t("Client", "Client")}
          </span>
          <small>{hints[client]}</small>
        </div>
        <div className="setting-control min-w-[0] mcp-client-control">
          <div className="segmented mcp-clients" role="tablist" aria-labelledby="mcp-client-label">
            {(
              [
                ["claude-code", "Claude Code"],
                ["claude-desktop", "Claude Desktop"],
                ["chatgpt", "ChatGPT"],
                ["other", t("Andere", "Other")],
              ] satisfies [McpClient, string][]
            ).map(([id, label]) => (
              <button key={id} role="tab" type="button" aria-selected={client === id} data-active={client === id} onClick={() => setClient(id)}>
                {label}
              </button>
            ))}
          </div>
          <pre className="mcp-config" aria-label={t("Beispielkonfiguration", "Example configuration")}>
            {config}
          </pre>
          <div className="api-row-actions flex flex-wrap gap-fixed-8">
            <button className="button" onClick={() => copy(config)}>
              <Copy size={14} aria-hidden /> {t("Konfiguration kopieren", "Copy configuration")}
            </button>
          </div>
        </div>
      </div>
      <p className="setting-note">
        {t(
          "Lese-Tokens bieten nur Lese-Werkzeuge. Widerrufe das Token oben, um die Verbindung sofort zu trennen. Das Token nie in eine Adresse schreiben.",
          "Read tokens only offer read tools. Revoke the token above to cut the connection at once. Never put the token into an address.",
        )}
      </p>
    </SettingGroup>
  );
}
const when = (ms: number | null) =>
  ms ? displayDateTime(ms) : tr("nie", "never");

// Settings → API & KI-Assistenten: personal tokens and MCP.
export function IntegrationSettings({ onError }: { onError: (message: string) => void }) {
  const t = useT();
  // The AI switched off in Funktionen (#1374): tokens without AI, no assistants.
  const aiShown = useModuleShown("ai");
  const [tokens, setTokens] = useState<Token[] | null>(null),
    [tokenName, setTokenName] = useState(""),
    [scope, setScope] = useState<"read" | "write" | "clipper">("read"),
    // Off unless chosen (#199): AI, transcription and meeting notes.
    [ai, setAi] = useState(false),
    // Off unless chosen: the import check of marketplace packages only.
    [marketplaceCheck, setMarketplaceCheck] = useState(false),
    [fresh, setFresh] = useState<{ label: string; value: string } | null>(null),
    [busy, setBusy] = useState(false);
  const load = useCallback(async (signal?: AbortSignal) => {
    const result = await api<Token[]>("/api/tokens", undefined, {}, signal);
    if (!signal?.aborted) setTokens(result);
  }, []);
  const refresh = useCallback((signal: AbortSignal) => {
    load(signal).catch((cause) => {
      if (!signal.aborted) onError(accountMessage(cause));
    });
  }, [load, onError]);
  useSubscription(() => {
    const controller = new AbortController();
    refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);
  const origin = globalThis.location?.origin ?? "";
  const scopes = {
    read: { label: t("Nur lesen", "Read only"), tone: "info" },
    write: { label: t("Lesen und schreiben", "Read and write"), tone: "warn" },
    clipper: { label: t("Nur Browser-Erweiterung", "Browser extension only"), tone: "off" },
  } satisfies Record<Token["scope"], { label: string; tone: Tone }>;
  const revoke = async (token: Token) => {
    await api("/api/command", { action: "token.revoke", id: token.id }).catch((e) => onError(accountMessage(e)));
    await load().catch((cause) => onError(accountMessage(cause)));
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
          {tokens && !tokens.length ? (
            <EmptyState icon={<Key size={20} />} title={t("Noch keine Tokens", "No tokens yet")}>
              {t("Erstelle unten ein Token, z. B. für Home Assistant oder einen KI-Assistenten.", "Create a token below, e.g. for Home Assistant or an AI assistant.")}
            </EmptyState>
          ) : (
            <div className="integration-list [list-style:none] m-[0] p-[0]">
              <ResponsiveTable
                label={t("Persönliche API-Tokens", "Personal API tokens")}
                rows={tokens || []}
                rowKey={(token) => token.id}
                columns={[
                  {
                    key: "name",
                    header: t("Name", "Name"),
                    primary: true,
                    render: (token) => (
                      <span className="api-token-name display-grid gap-fixed-2 min-w-[0]">
                        <strong>{token.name}</strong>
                        <code>{token.prefix}…</code>
                      </span>
                    ),
                  },
                  { key: "scope", header: t("Rechte", "Permissions"), render: (token) => (
                      <span className="api-token-badges inline-flex flex-wrap gap-fixed-4">
                        <StatusBadge tone={scopes[token.scope].tone}>{scopes[token.scope].label}</StatusBadge>
                        {!!token.ai && <StatusBadge tone="info">{t("KI und Transkription", "AI and transcription")}</StatusBadge>}
                        {!!token.marketplace_check && <StatusBadge tone="info">{t("Marketplace-Prüfung", "Marketplace check")}</StatusBadge>}
                      </span>
                    ),
                  },
                  { key: "used", header: t("Zuletzt benutzt", "Last used"), render: (token) => when(token.last_used_at) },
                  { key: "created", header: t("Erstellt", "Created"), hideOnPhone: true, render: (token) => when(token.created_at) },
                  {
                    key: "actions",
                    header: t("Aktionen", "Actions"),
                    align: "end",
                    render: (token) => (
                      <button className="icon-button" aria-label={t(`Token ${token.name} widerrufen`, `Revoke token ${token.name}`)} title={t("Widerrufen", "Revoke")} onClick={() => revoke(token)}>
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
              const r = await api<{ token: string }>("/api/command", { action: "token.create", name: tokenName, scope, ai: aiShown && ai && scope !== "clipper", marketplaceCheck: marketplaceCheck && scope !== "clipper" });
              setFresh({ label: t(`Token „${tokenName}“`, `Token “${tokenName}”`), value: r.token });
              setTokenName("");
              setAi(false);
              setMarketplaceCheck(false);
              await load();
            } catch (error) {
              onError(accountMessage(error));
            }
            setBusy(false);
          }}
        >
          <label>
            {t("Name des Tokens", "Token name")}
            <input id="token-name" className={CONTROL.md} required maxLength={80} value={tokenName} onChange={(e) => setTokenName(e.target.value)} placeholder={t("z. B. Home Assistant", "e.g. Home Assistant")} />
          </label>
          <label>
            {t("Rechte", "Permissions")}
            <Select className={CONTROL.md} value={scope} onChange={(e) => {
              const value = e.target.value;
              if (value === "read" || value === "write" || value === "clipper") setScope(value);
            }} aria-label={t("Rechte des Tokens", "Token permissions")}>
              <option value="read">{t("Nur lesen", "Read only")}</option>
              <option value="write">{t("Lesen und schreiben", "Read and write")}</option>
              <option value="clipper">{t("Nur Browser-Erweiterung (Web-Clipper)", "Browser extension only (web clipper)")}</option>
            </Select>
          </label>
          {aiShown && (
          <label className="api-token-ai" title={t("KI-Funktionen, Transkription und Besprechungsnotizen – zählen gegen dieselben KI-Grenzen wie die Oberfläche", "AI features, transcription and meeting notes – count against the same AI limits as the interface")}>
            <input type="checkbox" checked={ai && scope !== "clipper"} disabled={scope === "clipper"} onChange={(e) => setAi(e.target.checked)} />
            {t("KI und Transkription", "AI and transcription")}
          </label>
          )}
          <label className="api-token-ai" title={t("Prüft Marketplace-Pakete wie ein Import und nimmt alles wieder zurück – importiert nie wirklich", "Checks marketplace packages like an import and undoes everything – never really imports")}>
            <input type="checkbox" checked={marketplaceCheck && scope !== "clipper"} disabled={scope === "clipper"} onChange={(e) => setMarketplaceCheck(e.target.checked)} />
            {t("Marketplace-Prüfung", "Marketplace check")}
          </label>
          <button className="button primary" disabled={busy}>
            {t("Token erstellen", "Create token")}
          </button>
        </form>
        <p className="setting-note">
          {t("Beispiel:", "Example:")} <code>curl -H &quot;Authorization: Bearer fp_…&quot; {origin}/api/bootstrap</code>
        </p>
      </SettingGroup>
      {aiShown && <McpSettings onError={onError} origin={origin} token={fresh?.value.startsWith("fp_") ? fresh.value : ""} />}
    </>
  );
}
