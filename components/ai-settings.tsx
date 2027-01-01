"use client";
// AI settings: Administration → KI (instance provider, who may use it,
// features), Settings → KI (own switches, own provider, what the AI may
// read), the per-person switch in Administration → Benutzer and "Für KI
// gesperrt" for pages and spaces, and Apple's on-device model in the apps
// (lib/ai/device.ts: optional, the administration's and each person's
// switch). API keys are only ever sent, never shown:
// the server answers with "stored · ends in …abcd" at most (lib/ai).
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useEffect, useMemo, useState } from "react";
import { Sparkle } from "@phosphor-icons/react";
import { ConfirmButton } from "./confirm-button";
import { useLocale, useT } from "./i18n";
import { api } from "./ui";
import { Select } from "./select";
import { EmptyState, SaveBar, SaveState, SettingGroup, SettingRow, StatusBadge, Switch, SwitchRow, useSaveState, useSaveButton, SaveActions } from "./settings-ui";
import { AdminStatus, FixLink, type StatusItem } from "./settings/admin/parts";
import { aiLocale } from "@/lib/i18n";
import { serverMessage } from "@/lib/server-message";
import {
  AI_FEATURES,
  AI_INSTRUCTIONS_MAX,
  AI_PROVIDER_NAMES,
  AI_PROVIDER_NAMES_EN,
  aiProviderLabel,
  type AiFeature,
  type AiProviderKind,
  type AiStatus,
} from "@/lib/ai/features";
import { aiReasonText } from "@/lib/ai/client";
import { localProviderUrl } from "@/lib/ai/local-provider";
import { DEVICE_MODEL_NAME, deviceModel, deviceReason, deviceReasonText } from "@/lib/ai/device";
import type { DeviceAiMode } from "@/lib/ai/features";
import { useDeviceAi } from "./ai-context";
import { AiModelSelect, announceAiChange } from "./ai-model-choice";
import { blankProvider, ProviderFields, type KeyChange, type KeyInfo, type Provider } from "./ai-provider-fields";
import { NameRow, useSavedProviders, type ProvidersView } from "./ai-saved-providers";
import type { Bootstrap } from "@/lib/types";

type InstanceAi = {
  enabled: boolean;
  provider: Provider | null;
  access: "everyone" | "selected";
  guests: boolean;
  userProviders: boolean;
  features: Partial<Record<AiFeature, boolean>>;
  semanticSearch?: boolean;
  // Apple's on-device model in the apps (on unless switched off).
  device?: boolean;
  // API tokens with the "KI und Transkription" permission (on unless switched off).
  tokens?: boolean;
  // Prices per million tokens for the estimated costs (lib/ai/settings.ts).
  prices?: AiPriceRow[];
  currency?: AiCurrency;
  // Custom instructions with the instance's provider (#1457).
  instructions?: string;
};
type AiPriceRow = { model: string; input: number; output: number };
type AiCurrency = "EUR" | "USD" | "CHF" | "GBP";
const CURRENCIES: AiCurrency[] = ["EUR", "USD", "CHF", "GBP"];

// Administration → KI → Preise: per model the price per million input and
// output tokens, as the provider bills them – only for the estimated costs
// of the statistics; no price list is fetched. Without a price the
// statistics show tokens only.
function PriceRows({ prices, currency, model, onChange }: { prices: AiPriceRow[]; currency: AiCurrency; model?: string; onChange: (prices: AiPriceRow[], currency: AiCurrency) => void }) {
  const t = useT();
  // Each row's key goes away with it: the price fields keep their own text.
  const [keys, setKeys] = useState(() => prices.map((_, i) => i));
  const set = (i: number, patch: Partial<AiPriceRow>) => onChange(prices.map((p, k) => (k === i ? { ...p, ...patch } : p)), currency);
  const price = (raw: string) => {
    const n = Number(raw.replace(",", "."));
    return Number.isFinite(n) && n >= 0 ? Math.min(n, 100_000) : 0;
  };
  return (
    <>
      <SettingRow id="ai-currency" label={t("Währung", "Currency")}>
        <Select id="ai-currency" value={currency} onChange={(e) => onChange(prices, e.target.value as AiCurrency)}>
          {CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </SettingRow>
      {prices.map((p, i) => (
        <div className="ai-price-row" key={keys[i]} role="group" aria-label={t(`Preis ${i + 1}`, `Price ${i + 1}`)}>
          <label>
            <span>{t("Modell", "Model")}</span>
            <input type="text" value={p.model} maxLength={120} onChange={(e) => set(i, { model: e.target.value })} />
          </label>
          <label>
            <span>{t(`Eingabe je 1 Mio. Tokens (${currency})`, `Input per 1M tokens (${currency})`)}</span>
            <input type="text" inputMode="decimal" defaultValue={p.input ? String(p.input) : ""} onChange={(e) => set(i, { input: price(e.target.value) })} />
          </label>
          <label>
            <span>{t(`Ausgabe je 1 Mio. Tokens (${currency})`, `Output per 1M tokens (${currency})`)}</span>
            <input type="text" inputMode="decimal" defaultValue={p.output ? String(p.output) : ""} onChange={(e) => set(i, { output: price(e.target.value) })} />
          </label>
          <button
            type="button"
            className="button compact"
            onClick={() => {
              setKeys(keys.filter((_, k) => k !== i));
              onChange(prices.filter((_, k) => k !== i), currency);
            }}
          >
            {t("Entfernen", "Remove")}
          </button>
        </div>
      ))}
      <div className="ai-price-add">
        <button
          type="button"
          className="button compact"
          disabled={prices.length >= 50}
          onClick={() => {
            setKeys([...keys, Math.max(-1, ...keys) + 1]);
            onChange([...prices, { model: prices.some((p) => p.model === model) ? "" : model || "", input: 0, output: 0 }], currency);
          }}
        >
          {t("Preis für ein Modell hinzufügen", "Add a price for a model")}
        </button>
      </div>
    </>
  );
}
type AdminView = {
  settings: InstanceAi;
  key: KeyInfo;
  env: { provider: { kind: AiProviderKind; baseUrl: string } | null; key: boolean; instructions?: boolean };
  secretsKey: "encryption-key" | "secrets-key" | "file";
  allowedUsers: string[];
  // The active provider's name and state and the other saved ones (#1912).
  providers?: ProvidersView;
  // Provider kinds the model rules of people, groups and roles are for.
  ruleKinds?: string[];
  // Semantic search (lib/ai/semantic.ts): what is stored.
  semantic?: { active: boolean; model: string; chunks: number; bytes: number; sources: number; pending: number };
};
type TestResult = { models: string[]; reply: string; ms: number; modelListed: boolean; listError: string };
// "Verbindung testen": address, key and model at once.
function TestButton({ url, disabled, onError }: { url: string; disabled: boolean; onError: (message: string) => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false),
    [result, setResult] = useState<TestResult | null>(null);
  return (
    <div className="ai-test">
      <ConfirmButton
        className="button compact"
        disabled={disabled || busy}
        done={t("Verbunden", "Connected")}
        title={disabled ? t("Zuerst speichern.", "Save first.") : undefined}
        onClick={async () => {
          setBusy(true);
          setResult(null);
          try {
            setResult(await api<TestResult>(url, {}));
            return true;
          } catch (e) {
            onError((e as Error).message);
            return false;
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("Verbindung testen", "Test connection")}
      </ConfirmButton>
      {result && (
        <span role="status" className="ai-test-result">
          {t("Verbindung steht", "Connected")} · {result.ms} ms
          {result.models.length > 0 && <> · {t(`${result.models.length} Modelle`, `${result.models.length} models`)}</>}
          {result.reply && <> · {t("Antwort", "Reply||noun")} „{result.reply}“</>}
          {!result.modelListed && <> · {t("Das Modell steht nicht in der Liste des Anbieters.", "The model is not in the provider's list.")}</>}
        </span>
      )}
    </div>
  );
}

// Ollama: installed models and downloading another one (admins).
function OllamaModels({ onPick, onError }: { onPick: (model: string) => void; onError: (message: string) => void }) {
  const t = useT();
  const [models, setModels] = useState<string[] | null>(null),
    [name, setName] = useState(""),
    [progress, setProgress] = useState<{ status: string; completed?: number; total?: number } | null>(null),
    [busy, setBusy] = useState(false);
  const load = async () => {
    try {
      setModels((await api<{ models: string[] }>("/api/ai/admin/models", {})).models);
    } catch (e) {
      onError((e as Error).message);
    }
  };
  async function pull() {
    setBusy(true);
    setProgress({ status: t("Startet …", "Starting …") });
    try {
      const response = await fetch("/api/ai/admin/pull", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: name.trim() }) });
      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}));
        throw new Error(serverMessage(data.error || "Herunterladen fehlgeschlagen."));
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n");
        buffer = parts.pop() || "";
        for (const part of parts) {
          if (!part.trim()) continue;
          const data = JSON.parse(part);
          if (data.error) throw new Error(serverMessage(data.error));
          setProgress(data);
        }
      }
      setName("");
      await load();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const share = progress?.total ? Math.round(((progress.completed || 0) / progress.total) * 100) : null;
  return (
    <SettingRow wide label={t("Modelle in Ollama", "Models in Ollama")} description={t("Installierte Modelle anzeigen und neue herunterladen (z. B. llama3.1, qwen2.5, nomic-embed-text). Große Modelle brauchen viel Speicher und Zeit.", "Show installed models and download new ones (e.g. llama3.1, qwen2.5, nomic-embed-text). Large models need a lot of storage and time.")}>
      <div className="ai-ollama">
        <div className="ai-ollama-list">
          <button type="button" className="button compact" onClick={() => void load()}>
            {t("Installierte Modelle laden", "Load installed models")}
          </button>
          {models && models.length === 0 && <span className="muted">{t("Noch keine Modelle installiert.", "No models installed yet.")}</span>}
          {models?.map((m) => (
            <button key={m} type="button" className="button compact" title={t("Als Modell übernehmen", "Use as model")} onClick={() => onPick(m)}>
              {m}
            </button>
          ))}
        </div>
        <form
          className="ai-ollama-pull"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (name.trim()) void pull();
          }}
        >
          <input aria-label={t("Modellname", "Model name")} placeholder="llama3.1:8b" value={name} maxLength={200} disabled={busy} onChange={(e) => setName(e.target.value)} />
          <button className="button compact" disabled={busy || !name.trim()}>
            {busy ? t("Wird heruntergeladen …", "Downloading …") : t("Modell herunterladen", "Download model")}
          </button>
        </form>
        {progress && (
          <div className="ai-progress" role="status">
            <span>
              {progress.status}
              {share !== null && ` · ${share} %`}
            </span>
            {share !== null && <progress max={100} value={share} />}
          </div>
        )}
      </div>
    </SettingRow>
  );
}

// ---- Administration → KI ----

// `part`: Administration → KI shows the provider and access (the default)
// and the prices (tab "Kontingente & Preise") in separate tabs; each part
// saves the whole settings with its own changes.
export function AdminAi({ onError, onChange, part = "provider" }: { onError: (message: string) => void; onChange?: () => void; part?: "provider" | "prices" }) {
  const t = useT();
  const [view, setView] = useState<AdminView | null>(null),
    [draft, setDraft] = useState<InstanceAi | null>(null),
    [name, setName] = useState(""),
    [keyChange, setKeyChange] = useState<KeyChange>({}),
    [busy, setBusy] = useState(false),
    [formKey, setFormKey] = useState(0);
  const load = async () => {
    try {
      const next = await api<AdminView>("/api/ai/admin");
      setView(next);
      setDraft(next.settings);
      setName(next.providers?.active.name ?? "");
      setKeyChange({});
      setFormKey((k) => k + 1);
    } catch (e) {
      onError((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  const savedName = view?.providers?.active.name ?? "";
  const dirty = !!view && (JSON.stringify(draft) !== JSON.stringify(view.settings) || "apiKey" in keyChange || name.trim() !== savedName);
  const providers = useSavedProviders({
    view: view?.providers,
    active: view?.settings.provider ?? null,
    scope: "instance",
    dirty,
    modelsUrl: "/api/ai/admin/models",
    // Everyone's AI goes to the other provider at once: asked only where
    // more than that changes.
    question: (target, label) => {
      const now = view?.settings;
      const notes = [
        view?.ruleKinds?.includes(target.kind) &&
          t(`Für diese Anbieterart gelten Modelle, die du für Personen, Gruppen oder Rollen festgelegt hast. Prüfe unter „Kontingente & Preise“, ob es sie bei „${label}“ gibt.`, `Models you set for people, groups or roles apply to this kind of provider. Check under “Quotas & prices” that “${label}” has them.`),
        now?.semanticSearch &&
          (target.kind === "anthropic" || !target.embeddingModel.trim()
            ? t("Ohne Modell für Embeddings pausiert die Suche nach Bedeutung.", "Without an embedding model, semantic search pauses.")
            : t("Der Index der Suche nach Bedeutung wird neu aufgebaut.", "The index for semantic search is built again.")),
      ].filter(Boolean);
      return notes.length ? [t(`„${label}“ verwenden?`, `Use “${label}”?`), ...notes].join(" ") : null;
    },
    onSaved: async () => {
      await load();
      // An open "KI fragen" names the new model.
      announceAiChange();
      onChange?.();
    },
    onError,
  });
  if (!view || !draft)
    return (
      <p className="settings-loading" role="status">
        {t("Wird geladen …", "Loading …")}
      </p>
    );
  const several = !!view.providers?.others.length;
  const saved = view.settings;
  const items: StatusItem[] = [saved.enabled ? { tone: "ok", label: t("KI an", "AI on") } : { tone: "off", label: t("KI aus", "AI off") }];
  if (saved.enabled) {
    items.push(
      saved.provider
        ? { tone: "info", label: t(AI_PROVIDER_NAMES[saved.provider.kind], AI_PROVIDER_NAMES_EN[saved.provider.kind]) }
        : { tone: saved.userProviders ? "info" : "warn", label: t("Kein Anbieter der Instanz", "No instance provider") },
      saved.access === "selected" ? { tone: "info", label: t(`${view.allowedUsers.length} ausgewählte Personen`, `${view.allowedUsers.length} selected people`) } : { tone: "info", label: t("Alle Personen", "Everyone") },
    );
    if (view.key.unreadable) items.push({ tone: "error", label: t("Schlüssel nicht lesbar", "Key unreadable") });
    if (saved.semanticSearch) items.push({ tone: "ok", label: t("Suche nach Bedeutung", "Semantic search") });
  }
  items.push(saved.device !== false ? { tone: "info", label: t("Auf Apple-Geräten erlaubt", "Allowed on Apple devices") } : { tone: "off", label: t("Auf Apple-Geräten aus", "Off on Apple devices") });
  const mb = (bytes: number) => (bytes / 1_048_576).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 });
  const set = (patch: Partial<InstanceAi>) => setDraft({ ...draft, ...patch });
  const provider = draft.provider;
  const local = !!provider && localProviderUrl(provider.baseUrl);
  return (
    <form
      key={formKey}
      className="ai-admin"
      id={part === "provider" ? "ai-admin" : undefined}
      aria-label={t("KI-Einstellungen der Instanz", "AI settings of the instance")}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          // Rows without a model name are left out.
          const settings: Partial<InstanceAi> = { ...draft, prices: (draft.prices || []).filter((p) => p.model.trim()) };
          // The prices leave the provider alone: another one may be active by now.
          if (part === "prices") delete settings.provider;
          await api("/api/command", { action: "admin.ai", settings, ...keyChange, ...(part === "provider" && view.providers ? { name: name.trim(), rev: view.providers.active.rev } : {}) });
          await load();
          onChange?.();
        } catch (err) {
          onError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {part === "provider" && (
        <>
          <AdminStatus items={items} action={saved.enabled && !saved.provider && !saved.userProviders ? <FixLink href="#settings/instance/ai/ai-provider">{t("Anbieter einrichten", "Set up provider")}</FixLink> : undefined}>
            {saved.enabled
              ? saved.provider && localProviderUrl(saved.provider.baseUrl)
                ? t("Texte bleiben auf diesem Server oder in seinem Netz.", "Text stays on this server or in its network.")
                : saved.provider
                  ? t("Texte gehen an den Anbieter im Internet.", "Text goes to the provider on the internet.")
                  : saved.userProviders
                    ? t("Personen nutzen nur eigene Anbieter.", "People only use their own providers.")
                    : t("Ohne Anbieter gibt es keine KI-Funktionen.", "Without a provider there are no AI features.")
              : saved.device !== false
                ? t("Keine KI über den Server. In den Apps auf Apple-Geräten laufen leichte KI-Aktionen auf dem Gerät (unten abschaltbar).", "No AI through the server. In the apps on Apple devices light AI actions run on the device (can be switched off below).")
                : t("Nirgends gibt es KI-Funktionen.", "There are no AI features anywhere.")}
          </AdminStatus>
          <SettingGroup
            id="ai-switch"
            title={t("Künstliche Intelligenz", "Artificial intelligence")}
            description={t(
              "Ausgeschaltet gibt es keine KI über den Server (die KI auf dem Gerät hat ihren eigenen Schalter, unten). Eingeschaltet gehen Texte, mit denen jemand eine KI-Funktion nutzt, an den gewählten Anbieter. Mit Ollama bleibt alles auf deinem Server.",
              "When off, there is no AI through the server (on-device AI has its own switch, below). When on, text someone uses an AI feature with goes to the chosen provider. With Ollama everything stays on your server.",
            )}
          >
            <SwitchRow label={t("KI einschalten", "Turn on AI")} checked={draft.enabled} onChange={(enabled) => set({ enabled })} />
          </SettingGroup>

          <SettingGroup
            id="ai-device"
            title={t("KI auf dem Gerät (Apple, Android)", "On-device AI (Apple, Android)")}
            description={t(
              "Optional und standardmäßig erlaubt: In den Flowplan-Apps für iPhone, iPad und Mac mit Apple Intelligence und in der Android-App auf Geräten mit Gemini Nano laufen der Schreibassistent und Zusammenfassungen offener Seiten auf dem Gerät – ohne Anbieter, der Text verlässt das Gerät nicht. Jede Person kann es für sich ausschalten; für die KI gesperrte Seiten und Bereiche bleiben gesperrt, die Schalter der Funktionen und „Wer darf KI nutzen“ gelten auch hier. Ausgeschaltet fragt Flowplan die Geräte nie.",
              "Optional and allowed by default: in the Flowplan apps for iPhone, iPad and Mac with Apple Intelligence and in the Android app on devices with Gemini Nano the writing assistant and summaries of open pages run on the device – no provider, the text does not leave the device. Everyone can switch it off for themselves; pages and spaces closed to the AI stay closed, the feature switches and “Who may use AI” apply here too. When off, Flowplan never asks the devices.",
            )}
          >
            <SwitchRow label={t("KI auf Geräten erlauben (Apple, Android)", "Allow AI on devices (Apple, Android)")} checked={draft.device !== false} onChange={(device) => set({ device })} />
          </SettingGroup>

          <SettingGroup
            id="ai-provider"
            title={t("Anbieter der Instanz", "Instance provider")}
            description={
              provider
                ? local
                  ? t("Texte bleiben auf diesem Server oder in seinem Netz.", "Text stays on this server or in its network.")
                  : t("Texte gehen an diesen Anbieter im Internet. Prüfe dessen Datenschutz- und Aufbewahrungsregeln.", "Text goes to this provider on the internet. Check its privacy and retention terms.")
                : t("Ohne Anbieter der Instanz nutzen Personen nur eigene Anbieter (falls erlaubt).", "Without an instance provider people only use their own providers (if allowed).")
            }
            actions={
              several ? (
                providers.add
              ) : provider ? (
                <>
                  {providers.add}
                  <button type="button" className="button compact" onClick={() => set({ provider: null })}>
                    {t("Kein Anbieter", "No provider")}
                  </button>
                </>
              ) : (
                <button type="button" className="button compact" onClick={() => set({ provider: blankProvider("ollama") })}>
                  {t("Anbieter einrichten", "Set up provider")}
                </button>
              )
            }
          >
            {providers.list}
            {provider && (
              <>
                {several && <NameRow id="ai-admin-name" name={name} provider={provider} onChange={setName} />}
                <ProviderFields
                  idPrefix="ai-admin"
                  value={provider}
                  saved={view.settings.provider}
                  keyInfo={view.key}
                  keyChange={keyChange}
                  onChange={(next) => set({ provider: next })}
                  onKeyChange={setKeyChange}
                  own={false}
                  modelsUrl="/api/ai/admin/models"
                />
                <SettingRow label={t("Verbindung", "Connection")} description={t("Prüft Adresse, Schlüssel und Modell mit einer kurzen Anfrage.", "Checks address, key and model with a short request.")}>
                  <TestButton url="/api/ai/admin/test" disabled={dirty || !view.settings.provider} onError={onError} />
                </SettingRow>
                {provider.kind === "ollama" && view.settings.provider?.kind === "ollama" && !dirty && (
                  <OllamaModels onPick={(model) => set({ provider: { ...provider, model } })} onError={onError} />
                )}
              </>
            )}
            {view.env.provider && (
              <SettingRow
                label={t("Aus der Umgebung", "From the environment")}
                description={t("FLOWPLAN_AI_PROVIDER / OLLAMA_URL geben die Voreinstellung vor; gespeicherte Werte haben Vorrang. Ein Schlüssel aus FLOWPLAN_AI_API_KEY gilt nur für genau diesen Anbieter und diese Adresse.", "FLOWPLAN_AI_PROVIDER / OLLAMA_URL set the defaults; saved values take precedence. A key from FLOWPLAN_AI_API_KEY only applies to exactly this provider and address.")}
              >
                <span className="setting-value">
                  {t(AI_PROVIDER_NAMES[view.env.provider.kind], AI_PROVIDER_NAMES_EN[view.env.provider.kind])} · {view.env.provider.baseUrl}
                </span>
              </SettingRow>
            )}
          </SettingGroup>

          <SettingGroup
            id="ai-instructions"
            title={t("Eigene Anweisungen", "Custom instructions")}
            description={t(
              "Klartext, den Flowplan bei jeder KI-Anfrage mit dem Anbieter der Instanz nach seinen eigenen Anweisungen mitschickt – etwa Sprache, Schreibweise oder Ton („Schreibe immer europäisches Portugiesisch“). Er passt Stil und Sprache an, hebt aber Flowplans Regeln nicht auf. Gilt nicht für eigene Anbieter der Personen und nicht für die KI auf dem Gerät.",
              "Plain text Flowplan sends with every AI request to the instance provider, after its own instructions – e.g. language, spelling or tone (“Always write European Portuguese”). It adjusts style and language but does not lift Flowplan's rules. Not used with people's own providers or with on-device AI.",
            )}
          >
            <SettingRow
              wide
              id="ai-instructions-text"
              label={t("Anweisungen für alle", "Instructions for everyone")}
              description={
                view.env.instructions
                  ? t(
                      `${(draft.instructions || "").length} von ${AI_INSTRUCTIONS_MAX} Zeichen. FLOWPLAN_AI_INSTRUCTIONS bzw. FLOWPLAN_AI_INSTRUCTIONS_FILE gibt die Voreinstellung vor; gespeicherte Werte haben Vorrang.`,
                      `${(draft.instructions || "").length} of ${AI_INSTRUCTIONS_MAX} characters. FLOWPLAN_AI_INSTRUCTIONS or FLOWPLAN_AI_INSTRUCTIONS_FILE sets the default; saved values take precedence.`,
                    )
                  : t(`${(draft.instructions || "").length} von ${AI_INSTRUCTIONS_MAX} Zeichen. Leer: keine.`, `${(draft.instructions || "").length} of ${AI_INSTRUCTIONS_MAX} characters. Empty: none.`)
              }
            >
              <textarea
                id="ai-instructions-text"
                rows={5}
                maxLength={AI_INSTRUCTIONS_MAX}
                value={draft.instructions || ""}
                placeholder={t("z. B. Antworte immer auf europäischem Portugiesisch („ficheiro“, nicht „arquivo“).", "e.g. Always answer in European Portuguese (“ficheiro”, not “arquivo”).")}
                onChange={(e) => set({ instructions: e.target.value })}
              />
            </SettingRow>
          </SettingGroup>

          <SettingGroup id="ai-who" title={t("Wer KI nutzen darf", "Who may use AI")}>
            <SettingRow
              id="ai-access"
              label={t("Personen", "People")}
              description={
                <>
                  {t("„Ausgewählte“: pro Person freischalten unter", "“Selected”: enable per person under")} <a href="#settings/instance/users">{t("Benutzer", "Users")}</a>.
                </>
              }
            >
              <Select id="ai-access" value={draft.access} onChange={(e) => set({ access: e.target.value as InstanceAi["access"] })}>
                <option value="everyone">{t("Alle", "Everyone")}</option>
                <option value="selected">{t("Ausgewählte Personen", "Selected people")}</option>
              </Select>
            </SettingRow>
            <SwitchRow
              label={t("Auch Gäste", "Guests too")}
              description={t("Gäste sehen nur, was mit ihnen geteilt ist. Ausgeschaltet haben sie keine KI-Funktionen.", "Guests only see what is shared with them. When off, they have no AI features.")}
              checked={draft.guests}
              onChange={(guests) => set({ guests })}
            />
            <SwitchRow
              label={t("Nutzer dürfen eigene Anbieter/Schlüssel hinterlegen", "People may add their own provider/key")}
              description={t("Unabhängig vom Anbieter der Instanz: Personen nutzen dann auch ihr eigenes Konto bei einem Anbieter. Eigene Anbieter erreichen nur öffentliche https-Adressen.", "Independent of the instance provider: people can use their own account with a provider. People's own providers only reach public https addresses.")}
              checked={draft.userProviders}
              onChange={(userProviders) => set({ userProviders })}
            />
            <SwitchRow
              label={t("API-Tokens mit „KI und Transkription“", "API tokens with “AI and transcription”")}
              description={t(
                "Tokens, bei deren Erstellung diese Berechtigung gewählt wurde, dürfen KI-Funktionen, Transkription und Besprechungsnotizen nutzen – mit denselben Grenzen wie die Oberfläche. Ausgeschaltet gilt die Berechtigung bei keinem Token.",
                "Tokens created with this permission may use AI features, transcription and meeting notes – with the same limits as the interface. When off, no token gets this permission.",
              )}
              checked={draft.tokens !== false}
              onChange={(tokens) => set({ tokens })}
            />
          </SettingGroup>

          <SettingGroup id="ai-allowed" title={t("Funktionen", "Features")} description={t("Jede Funktion lässt sich einzeln erlauben. Personen können erlaubte Funktionen für sich ausschalten.", "Each feature can be allowed separately. People can switch allowed features off for themselves.")}>
            {AI_FEATURES.map((f) => (
              <SwitchRow
                key={f.id}
                label={t(f.label[0], f.label[1])}
                description={t(f.description[0], f.description[1])}
                checked={draft.features[f.id] !== false}
                onChange={(on) => set({ features: { ...draft.features, [f.id]: on } })}
              />
            ))}
          </SettingGroup>
          <SettingGroup
            id="ai-semantic"
            title={t("Suche nach Bedeutung", "Semantic search")}
            description={t(
              "Für „KI fragen“: Inhalte werden zusätzlich mit dem Embedding-Modell des Instanz-Anbieters als Vektoren gespeichert, damit Fragen auch ohne gleiche Wörter passende Stellen finden. Journale mit PIN, für die KI gesperrte Seiten und Bereiche sowie der Papierkorb werden nie eingebettet; persönliche KI-Regeln und Berechtigungen gelten bei jeder Frage. Speicherbedarf: 4 Byte je Dimension und Abschnitt (768 Dimensionen ≈ 3 KB je Abschnitt von bis zu ~900 Zeichen, etwa das 3- bis 4-Fache des Textes).",
              "For “Ask AI”: content is also stored as vectors with the instance provider's embedding model, so questions find matching passages without the same words. Journals with a PIN, pages and spaces closed to the AI and the trash are never embedded; personal AI rules and permissions apply to every question. Storage: 4 bytes per dimension and chunk (768 dimensions ≈ 3 KB per chunk of up to ~900 characters, roughly 3–4 times the text).",
            )}
          >
            <SwitchRow
              label={t("Suche nach Bedeutung einschalten", "Turn on semantic search")}
              description={
                !provider?.embeddingModel?.trim() || provider.kind === "anthropic"
                  ? t("Braucht ein Embedding-Modell beim Anbieter der Instanz (z. B. nomic-embed-text bei Ollama). Anthropic bietet keines.", "Needs an embedding model at the instance provider (e.g. nomic-embed-text with Ollama). Anthropic has none.")
                  : t(`Mit ${provider.embeddingModel}. Ausschalten löscht alle gespeicherten Vektoren.`, `With ${provider.embeddingModel}. Turning it off deletes all stored vectors.`)
              }
              checked={!!draft.semanticSearch}
              onChange={(semanticSearch) => set({ semanticSearch })}
            />
            {view.semantic && (view.semantic.active || view.semantic.chunks > 0) && (
              <SettingRow label={t("Gespeichert", "Stored")}>
                <span className="setting-value">
                  {view.semantic.pending
                    ? t(
                        `${view.semantic.chunks} Abschnitte aus ${view.semantic.sources} Seiten und Einträgen · ${mb(view.semantic.bytes)} MB · ${view.semantic.pending} warten`,
                        `${view.semantic.chunks} chunks from ${view.semantic.sources} pages and records · ${mb(view.semantic.bytes)} MB · ${view.semantic.pending} waiting`,
                      )
                    : t(
                        `${view.semantic.chunks} Abschnitte aus ${view.semantic.sources} Seiten und Einträgen · ${mb(view.semantic.bytes)} MB`,
                        `${view.semantic.chunks} chunks from ${view.semantic.sources} pages and records · ${mb(view.semantic.bytes)} MB`,
                      )}
                </span>
              </SettingRow>
            )}
          </SettingGroup>
          <p className="muted ai-secrets-note">
            {view.secretsKey === "file"
              ? t(
                  "Schlüssel werden mit AES-256-GCM verschlüsselt gespeichert, mit einem Schlüssel in secrets.key im Datenordner. Diese Datei ist nicht Teil der Instanzsicherung: Nach einer Wiederherstellung auf einem anderen Server müssen die API-Schlüssel neu eingegeben werden.",
                  "Keys are stored encrypted with AES-256-GCM, using a key in secrets.key in the data folder. This file is not part of the instance backup: after restoring on another server the API keys have to be entered again.",
                )
              : t(
                  "Schlüssel werden mit AES-256-GCM verschlüsselt gespeichert, abgeleitet aus dem Schlüssel in der Umgebung (FLOWPLAN_ENCRYPTION_KEY bzw. FLOWPLAN_SECRETS_KEY).",
                  "Keys are stored encrypted with AES-256-GCM, derived from the key in the environment (FLOWPLAN_ENCRYPTION_KEY or FLOWPLAN_SECRETS_KEY).",
                )}
          </p>
        </>
      )}
      {part === "prices" && (
        <SettingGroup
          id="ai-prices"
          title={t("Preise für die Kostenschätzung", "Prices for the cost estimate")}
          description={t(
            "Trag für jedes Modell ein, was dein Anbieter je eine Million Tokens berechnet. Die KI-Statistik schätzt damit die Kosten; ohne Preis zeigt sie nur Tokens. Flowplan lädt keine Preisliste.",
            "Enter for each model what your provider charges per million tokens. The AI statistics estimate the costs with it; without a price they show tokens only. Flowplan fetches no price list.",
          )}
        >
          <PriceRows prices={draft.prices || []} currency={draft.currency || "EUR"} model={provider?.model} onChange={(prices, currency) => set({ prices, currency })} />
        </SettingGroup>
      )}
      <SaveBar
        dirty={dirty}
        busy={busy}
        // Loaded again: saving may have been refused because somebody else
        // changed or switched the provider.
        onDiscard={() => void load()}
        saveLabel={t("Speichern", "Save")}
        discardLabel={t("Verwerfen", "Discard")}
        message={t("Ungespeicherte Änderungen", "Unsaved changes")}
      />
    </form>
  );
}

// Administration → Benutzer: may this person use AI ("selected people").
export function AiUserSwitch({ userId, name, allowed, onChange }: { userId: string; name: string; allowed: boolean; onChange: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  return (
    <span className="ai-user-switch" title={t("Darf KI-Funktionen nutzen", "May use AI features")}>
      <small>{t("KI", "AI")}</small>
      <Switch
        checked={allowed}
        disabled={busy}
        label={t(`KI für ${name}`, `AI for ${name}`)}
        onChange={async (on) => {
          setBusy(true);
          try {
            await api("/api/command", { action: "admin.aiUser", userId, allowed: on });
            onChange();
          } finally {
            setBusy(false);
          }
        }}
      />
    </span>
  );
}

// ---- Settings → KI ----

type UserView = {
  settings: { enabled: boolean; features: Partial<Record<AiFeature, boolean>>; source: "instance" | "user"; scope: "all" | "selected"; provider: Provider | null; device: DeviceAiMode; instructions?: string };
  key: KeyInfo;
  // As AdminView's.
  providers?: ProvidersView;
  rules: { targetId: string; kind: "workspace" | "space" | "page"; mode: "include" | "exclude"; title: string }[];
  status: AiStatus;
  instance: { enabled: boolean; userProviders: boolean; provider: boolean; features: Record<AiFeature, boolean>; device: boolean; instructions?: boolean };
};

export function UserAiSettings({ boot, onError, onRefresh }: { boot: Bootstrap; onError: (message: string) => void; onRefresh: () => Promise<unknown> }) {
  const t = useT();
  const [view, setView] = useState<UserView | null>(null);
  const load = async () => {
    try {
      setView(await api<UserView>(`/api/ai/settings?workspace=${boot.workspace.id}`));
    } catch (e) {
      onError((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, [boot.workspace.id]);
  // Changes save at once; the state shows next to the cards' titles.
  const [saving, run] = useSaveState();
  const command = async (body: Record<string, unknown>) =>
    (await run(async () => {
      await api("/api/command", body);
      await load();
      void onRefresh().catch(() => {});
      return true;
    })) ?? false;
  if (boot.user.demo)
    return (
      <>
        <p className="muted">{t("KI über den Server ist in der Demo nicht verfügbar.", "AI through the server is not available in the demo.")}</p>
        {view && <DeviceAiSettings view={view} command={command} saving={saving} readOnly />}
      </>
    );
  if (!view)
    return (
      <p className="settings-loading" role="status">
        {t("Wird geladen …", "Loading …")}
      </p>
    );
  const { status, settings, instance } = view;
  if (!instance.enabled)
    return (
      <>
        <SettingGroup title={t("Künstliche Intelligenz", "Artificial intelligence")}>
          <SettingRow label={t("Status", "Status")} description={t("Die Administration hat KI über den Server auf dieser Instanz nicht eingeschaltet.", "The administration has not turned on AI through the server on this instance.")}>
            <StatusBadge tone="off">{t("Aus", "Off")}</StatusBadge>
          </SettingRow>
          {!settings.enabled && <SwitchRow label={t("KI-Funktionen verwenden", "Use AI features")} checked={false} onChange={(enabled) => void command({ action: "ai.settings", enabled })} />}
        </SettingGroup>
        <DeviceAiSettings view={view} command={command} saving={saving} />
      </>
    );
  const blocked = Object.values(status.features).find((f) => !f.ok && f.reason && !["user-off", "user-feature-off", "feature-off", "no-provider", "key-unreadable"].includes(f.reason));
  return (
    <>
      <SettingGroup
        id="ai-features"
        title={t("Künstliche Intelligenz", "Artificial intelligence")}
        actions={<SaveState status={saving} />}
        description={
          status.provider
            ? status.provider.local
              ? t("Texte bleiben auf diesem Server oder in seinem Netz.", "Text stays on this server or in its network.")
              : t(`Texte, mit denen du eine KI-Funktion nutzt, gehen an ${status.provider.host}. Nur was du dafür auswählst und was die KI lesen darf (unten).`, `Text you use an AI feature with goes to ${status.provider.host}. Only what you choose for it and what the AI may read (below).`)
            : t("Noch kein Anbieter verfügbar.", "No provider available yet.")
        }
      >
        <SettingRow label={t("Verwendeter Anbieter", "Provider in use")}>
          <span className="setting-value">
            {aiProviderLabel(status.provider, t)}
            {status.provider && ` · ${status.provider.source === "user" ? t("dein eigener", "your own") : t("der Instanz", "the instance's")}`}
          </span>
        </SettingRow>
        {status.provider?.source === "instance" && status.provider.model && !status.provider.choice && (
          <SettingRow
            label={t("Modell", "Model")}
            description={status.provider.assigned ? t("Von der Administration festgelegt.", "Set by the administration.") : t("Der Standard der Instanz.", "The instance default.")}
          >
            <span className="setting-value">{status.provider.model}</span>
          </SettingRow>
        )}
        {status.provider?.source === "instance" && status.provider.choice && (
          <SettingRow
            id="ai-default-model"
            label={t("Standardmodell", "Default model")}
            description={
              status.provider.choice.costQuota
                ? t("Dir stehen mehrere Modelle zur Wahl. Gilt sofort für alle KI-Funktionen auf allen Geräten; Workflows nutzen immer das stärkste. Dein Kontingent zählt Kosten – mit kleineren Modellen reicht es länger.", "You can choose from several models. Applies at once to every AI feature on all devices; workflows always use the most capable. Your quota counts cost – smaller models make it last longer.")
                : t("Dir stehen mehrere Modelle zur Wahl. Gilt sofort für alle KI-Funktionen auf allen Geräten; Workflows nutzen immer das stärkste.", "You can choose from several models. Applies at once to every AI feature on all devices; workflows always use the most capable.")
            }
          >
            <AiModelSelect
              id="ai-default-model"
              current={status.provider.model}
              choice={status.provider.choice}
              onChanged={async () => {
                await load();
                void onRefresh().catch(() => {});
              }}
            />
          </SettingRow>
        )}
        {blocked?.reason && (
          <SettingRow label={t("Status", "Status")}>
            <span className="setting-value">{aiReasonText(blocked.reason, t)}</span>
          </SettingRow>
        )}
        <SwitchRow label={t("KI-Funktionen verwenden", "Use AI features")} checked={settings.enabled} onChange={(enabled) => void command({ action: "ai.settings", enabled })} />
        {settings.enabled &&
          AI_FEATURES.map((f) => (
            <SwitchRow
              key={f.id}
              label={t(f.label[0], f.label[1])}
              description={instance.features[f.id] ? t(f.description[0], f.description[1]) : t("Von der Administration ausgeschaltet.", "Switched off by the administration.")}
              disabled={!instance.features[f.id]}
              checked={instance.features[f.id] && settings.features[f.id] !== false}
              onChange={(on) => void command({ action: "ai.settings", features: { [f.id]: on } })}
            />
          ))}
      </SettingGroup>
      {settings.enabled && (
        <MyInstructions
          view={view}
          onSaved={async () => {
            await load();
            void onRefresh().catch(() => {});
          }}
        />
      )}
      <DeviceAiSettings view={view} command={command} saving={saving} />
      {(instance.userProviders || settings.provider || !!view.providers?.others.length) && (
        <OwnProvider
          key={view.providers?.active.rev}
          view={view}
          command={command}
          onSaved={async () => {
            await load();
            void onRefresh().catch(() => {});
          }}
          onError={onError}
        />
      )}
      <AiAccessRules boot={boot} view={view} command={command} saving={saving} />
    </>
  );
}

// "Auf diesem Gerät": whether the device's model (Apple Intelligence, Gemini
// Nano on Android) runs here (asked from the app's bridge) and how the person wants it – optional, "when
// possible" by default, off means the page never asks the device.
function DeviceAiSettings({
  view,
  command,
  saving,
  readOnly = false,
}: {
  view: UserView;
  command: (b: Record<string, unknown>) => Promise<boolean>;
  saving: Awaited<ReturnType<typeof useSaveState>>[0];
  readOnly?: boolean;
}) {
  const t = useT();
  const locale = aiLocale(useLocale());
  const state = useDeviceAi(view.instance.device);
  const reason = view.instance.device ? deviceReason(state, locale) : null;
  // Known once the bridge answered (the server's render has none).
  const model = state.bridge ? deviceModel() : "apple";
  const [lineDe, lineEn] = deviceReasonText(reason || "available", model);
  const off = !view.settings.enabled;
  const mode: DeviceAiMode = off ? "off" : view.settings.device;
  return (
    <SettingGroup
      id="ai-device"
      title={t("Auf diesem Gerät", "On this device")}
      actions={readOnly ? undefined : <SaveState status={saving} />}
      description={t(
        "Optional: In den Flowplan-Apps für iPhone, iPad und Mac kann Apple Intelligence, in der Android-App Gemini Nano den Schreibassistenten und Zusammenfassungen offener Seiten direkt auf dem Gerät ausführen – der Text verlässt das Gerät nicht, auch nicht in verschlüsselten Bereichen. Fragen an den Arbeitsbereich, KI in Datenbanken und KI-Aktionen laufen weiter auf dem Server.",
        "Optional: in the Flowplan apps for iPhone, iPad and Mac, Apple Intelligence – in the Android app Gemini Nano – can run the writing assistant and summaries of open pages right on the device – the text does not leave the device, also in encrypted spaces. Asking the workspace, AI in databases and AI actions keep running on the server.",
      )}
    >
      {!view.instance.device ? (
        <SettingRow label={t("Status", "Status")} description={t("Die Administration hat KI auf dem Gerät für diese Instanz ausgeschaltet.", "The administration has switched off on-device AI for this instance.")}>
          <StatusBadge tone="off">{t("Aus", "Off")}</StatusBadge>
        </SettingRow>
      ) : (
        <>
          <SettingRow label={state.bridge ? t(`${DEVICE_MODEL_NAME[model]} auf diesem Gerät`, `${DEVICE_MODEL_NAME[model]} on this device`) : t("KI auf diesem Gerät", "AI on this device")}>
            <span className="setting-value" data-device-ai={reason || "available"}>
              {t(lineDe, lineEn)}
            </span>
          </SettingRow>
          <SettingRow
            id="ai-device-mode"
            label={t("KI auf dem Gerät verwenden", "Use on-device AI")}
            description={
              readOnly
                ? t("In der Demo gilt die Standardeinstellung.", "The demo uses the default.")
                : off
                  ? t("KI-Funktionen sind oben ausgeschaltet – auch auf dem Gerät.", "AI features are switched off above – on the device too.")
                  : mode === "prefer"
                    ? t("Standard. Schreibassistent und Zusammenfassungen laufen auf dem Gerät, wenn es kann – sonst auf dem Server, falls dort KI verfügbar ist.", "Default. The writing assistant and summaries run on the device when it can – otherwise on the server, if AI is available there.")
                    : mode === "fallback"
                      ? t("Auf dem Gerät nur, wenn der Server keine KI anbietet (und in verschlüsselten Bereichen).", "On the device only when the server offers no AI (and in encrypted spaces).")
                      : t("Aus: Flowplan fragt das Gerät nie nach KI.", "Off: Flowplan never asks the device for AI.")
            }
          >
            <Select id="ai-device-mode" value={mode} disabled={readOnly || off} onChange={(e) => void command({ action: "ai.settings", device: e.target.value })}>
              <option value="prefer">{t("Wenn möglich (Standard)", "When possible (default)")}</option>
              <option value="fallback">{t("Nur ohne KI auf dem Server", "Only without AI on the server")}</option>
              <option value="off">{t("Aus", "Off")}</option>
            </Select>
          </SettingRow>
        </>
      )}
    </SettingGroup>
  );
}

function OwnProvider({ view, command, onSaved, onError }: { view: UserView; command: (b: Record<string, unknown>) => Promise<boolean>; onSaved: () => Promise<unknown>; onError: (m: string) => void }) {
  const t = useT();
  const saved = view.settings.provider;
  const savedName = view.providers?.active.name ?? "";
  const several = !!view.providers?.others.length;
  const [draft, setDraft] = useState<Provider | null>(saved),
    [name, setName] = useState(savedName),
    [keyChange, setKeyChange] = useState<KeyChange>({}),
    [busy, setBusy] = useState(false),
    [formKey, setFormKey] = useState(0);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved) || "apiKey" in keyChange || name.trim() !== savedName;
  const providers = useSavedProviders({
    view: view.providers,
    active: saved,
    scope: "user",
    used: view.settings.source === "user" || !view.instance.provider,
    allowed: view.instance.userProviders,
    dirty,
    modelsUrl: "/api/ai/models",
    onSaved,
    onError,
  });
  return (
    <form
      key={formKey}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = await command({ action: "ai.provider", provider: draft, ...keyChange, ...(view.providers ? { name: name.trim(), rev: view.providers.active.rev } : {}) });
        setBusy(false);
        if (ok) {
          setKeyChange({});
          setFormKey((k) => k + 1);
        }
      }}
    >
      <SettingGroup
        title={t("Eigener Anbieter", "Your own provider")}
        description={t(
          "Dein eigenes Konto bei einem KI-Anbieter, mit deinem Schlüssel. Der Schlüssel wird verschlüsselt gespeichert, nie angezeigt und nur an genau diese Adresse gesendet; ändert sich die Adresse, wird er gelöscht.",
          "Your own account with an AI provider, with your key. The key is stored encrypted, never shown and only sent to exactly this address; if the address changes, it is deleted.",
        )}
        actions={
          several ? (
            providers.add
          ) : draft ? (
            <>
              {providers.add}
              <button type="button" className="button compact" onClick={() => setDraft(null)}>
                {t("Entfernen", "Remove")}
              </button>
            </>
          ) : view.instance.userProviders ? (
            <button type="button" className="button compact" onClick={() => setDraft(blankProvider("openai"))}>
              {t("Eigenen Anbieter einrichten", "Set up your own provider")}
            </button>
          ) : null
        }
      >
        {!view.instance.userProviders && <p className="callout">{t("Eigene Anbieter sind auf dieser Instanz nicht mehr erlaubt.", "Your own providers are no longer allowed on this instance.")}</p>}
        {providers.list}
        {draft && (
          <>
            {several && <NameRow id="ai-own-name" name={name} provider={draft} onChange={setName} />}
            <ProviderFields idPrefix="ai-own" value={draft} saved={saved} keyInfo={view.key} keyChange={keyChange} onChange={setDraft} onKeyChange={setKeyChange} own modelsUrl="/api/ai/models" />
            <SettingRow label={t("Verbindung", "Connection")}>
              <TestButton url="/api/ai/test" disabled={dirty || !saved} onError={onError} />
            </SettingRow>
          </>
        )}
        {saved && view.instance.provider && (
          <SettingRow id="ai-source" label={t("Welchen Anbieter verwenden", "Which provider to use")}>
            <Select id="ai-source" value={view.settings.source} onChange={(e) => void command({ action: "ai.settings", source: e.target.value })}>
              <option value="instance">{t("Den der Instanz", "The instance's")}</option>
              <option value="user">{t("Meinen eigenen", "My own")}</option>
            </Select>
          </SettingRow>
        )}
      </SettingGroup>
      <SaveBar
        dirty={dirty}
        busy={busy}
        onDiscard={() => {
          setDraft(saved);
          setName(savedName);
          setKeyChange({});
          setFormKey((k) => k + 1);
          // As in AdminAi: with what somebody else changed meanwhile.
          void onSaved();
        }}
        saveLabel={t("Speichern", "Save")}
        discardLabel={t("Verwerfen", "Discard")}
        message={t("Ungespeicherte Änderungen", "Unsaved changes")}
      />
    </form>
  );
}

// "Meine Anweisungen" (#1457): the person's own plain text, sent after
// Flowplan's instructions (and the administration's) with every AI request
// through the server – with the instance's provider and their own alike.
function MyInstructions({ view, onSaved }: { view: UserView; onSaved: () => Promise<void> }) {
  const t = useT();
  const stored = view.settings.instructions || "";
  const [draft, setDraft] = useState(stored);
  const [status, run] = useSaveButton();
  useEffect(() => setDraft(stored), [stored]);
  const dirty = draft.trim() !== stored;
  return (
    <SettingGroup
      id="ai-my-instructions"
      title={t("Meine Anweisungen", "My instructions")}
      description={
        view.instance.instructions
          ? t(
              "Klartext, den Flowplan bei jeder deiner KI-Anfragen nach seinen eigenen Anweisungen und denen der Administration mitschickt – etwa Sprache, Schreibweise oder Ton. Er passt Stil und Sprache an, hebt aber Flowplans Regeln nicht auf. Gilt mit jedem Anbieter, nicht für die KI auf dem Gerät.",
              "Plain text Flowplan sends with each of your AI requests, after its own instructions and the administration's – e.g. language, spelling or tone. It adjusts style and language but does not lift Flowplan's rules. Applies with every provider, not to on-device AI.",
            )
          : t(
              "Klartext, den Flowplan bei jeder deiner KI-Anfragen nach seinen eigenen Anweisungen mitschickt – etwa Sprache, Schreibweise oder Ton. Er passt Stil und Sprache an, hebt aber Flowplans Regeln nicht auf. Gilt mit jedem Anbieter, nicht für die KI auf dem Gerät.",
              "Plain text Flowplan sends with each of your AI requests, after its own instructions – e.g. language, spelling or tone. It adjusts style and language but does not lift Flowplan's rules. Applies with every provider, not to on-device AI.",
            )
      }
    >
      <SettingRow
        wide
        id="ai-my-instructions-text"
        label={t("Anweisungen", "Instructions")}
        description={t(`${draft.length} von ${AI_INSTRUCTIONS_MAX} Zeichen. Leer: keine.`, `${draft.length} of ${AI_INSTRUCTIONS_MAX} characters. Empty: none.`)}
      >
        <div className="admin-text-setting multiline">
          <textarea
            id="ai-my-instructions-text"
            rows={4}
            maxLength={AI_INSTRUCTIONS_MAX}
            value={draft}
            placeholder={t("z. B. Duze mich und schreibe kurze Sätze.", "e.g. Use British spelling and keep sentences short.")}
            onChange={(e) => setDraft(e.target.value)}
          />
          <SaveActions
            dirty={dirty}
            status={status}
            onDiscard={() => setDraft(stored)}
            onSave={() =>
              void run(async () => {
                await api("/api/command", { action: "ai.settings", instructions: draft.trim() });
                await onSaved();
              })
            }
          />
        </div>
      </SettingRow>
    </SettingGroup>
  );
}

// "Worauf die KI zugreifen darf": everything I may see, or only what I
// include; plus rules for the workspace, spaces, pages and databases.
function AiAccessRules({ boot, view, command, saving }: { boot: Bootstrap; view: UserView; command: (b: Record<string, unknown>) => Promise<boolean>; saving: Awaited<ReturnType<typeof useSaveState>>[0] }) {
  const t = useT();
  const [target, setTarget] = useState(""),
    [mode, setMode] = useState<"include" | "exclude">("exclude");
  // The workspace, its spaces and their pages as an indented list.
  const options = useMemo(() => {
    const pages = boot.pages.filter((p) => !p.deleted_at && !p.journal_date);
    const children = new Map<string, typeof pages>();
    for (const p of pages) {
      const key = p.parent_id && pages.some((q) => q.id === p.parent_id) ? p.parent_id : `space:${p.space_id}`;
      children.set(key, [...(children.get(key) || []), p]);
    }
    const out: { id: string; label: string }[] = [{ id: boot.workspace.id, label: `${t("Arbeitsbereich", "Workspace")}: ${boot.workspace.name}` }];
    const walk = (key: string, depth: number) => {
      for (const p of children.get(key) || []) {
        if (depth > 12) return;
        out.push({ id: p.id, label: `${" ".repeat(depth)}${p.title || t("Ohne Titel", "Untitled")}${p.kind === "database" ? ` (${t("Datenbank", "Database")})` : ""}` });
        walk(p.id, depth + 1);
      }
    };
    for (const s of boot.spaces.filter((s) => !s.deleted_at)) {
      out.push({ id: s.id, label: `${t("Bereich", "Space")}: ${s.name}` });
      walk(`space:${s.id}`, 1);
    }
    return out;
  }, [boot.pages, boot.spaces, boot.workspace, t]);
  return (
    <SettingGroup
      id="ai-access"
      title={t("Worauf die KI zugreifen darf", "What the AI may access")}
      actions={<SaveState status={saving} />}
      description={t(
        "Die KI liest nie mehr, als du selbst sehen darfst. Gesperrte Seiten, Journale mit PIN, private Einträge anderer und der Papierkorb sind immer ausgeschlossen. Regeln gelten für Unterseiten und Einträge mit; die nächstgelegene Regel gewinnt.",
        "The AI never reads more than you may see yourself. Pages closed to the AI, journals with a PIN, other people's private records and the trash are always excluded. Rules apply to sub-pages and records too; the closest rule wins.",
      )}
    >
      <SettingRow id="ai-scope" label={t("Grundsatz", "Default")}>
        <Select id="ai-scope" value={view.settings.scope} onChange={(e) => void command({ action: "ai.settings", scope: e.target.value })}>
          <option value="all">{t("Alles, was ich sehen darf", "Everything I may see")}</option>
          <option value="selected">{t("Nur ausgewählte", "Only selected")}</option>
        </Select>
      </SettingRow>
      {view.rules.length === 0 && (
        <div className="setting-row wide">
          <EmptyState icon={<Sparkle size={20} />} title={t("Noch keine Regeln", "No rules yet")}>{t("Es gilt der Grundsatz oben.", "The default above applies.")}</EmptyState>
        </div>
      )}
      {view.rules.map((rule) => (
        <SettingRow
          key={rule.targetId}
          label={rule.title || t("Ohne Titel", "Untitled")}
          description={rule.kind === "workspace" ? t("Arbeitsbereich", "Workspace") : rule.kind === "space" ? t("Bereich", "Space") : t("Seite mit Unterseiten", "Page with sub-pages")}
        >
          <span className="setting-value">{rule.mode === "include" ? t("erlaubt", "allowed") : t("ausgeschlossen", "excluded")}</span>
          <button type="button" className="button compact" onClick={() => void command({ action: "ai.rule", targetId: rule.targetId, mode: null })}>
            {t("Entfernen", "Remove")}
          </button>
        </SettingRow>
      ))}
      <SettingRow wide label={t("Regel hinzufügen", "Add rule")}>
        <div className="ai-rule-add">
          <Select aria-label={t("Arbeitsbereich, Bereich oder Seite", "Workspace, space or page")} value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">{t("Auswählen …", "Choose …")}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </Select>
          <Select aria-label={t("Erlauben oder ausschließen", "Allow or exclude")} value={mode} onChange={(e) => setMode(e.target.value as "include" | "exclude")}>
            <option value="exclude">{t("Ausschließen", "Exclude")}</option>
            <option value="include">{t("Erlauben", "Allow")}</option>
          </Select>
          <button
            type="button"
            className="button compact"
            disabled={!target}
            onClick={async () => {
              if (await command({ action: "ai.rule", targetId: target, mode })) setTarget("");
            }}
          >
            {t("Hinzufügen", "Add")}
          </button>
        </div>
      </SettingRow>
    </SettingGroup>
  );
}

// "Für KI gesperrt" for a page (share dialog) or a space (space settings).
export function AiBlockToggle({ targetId, kind, onError }: { targetId: string; kind: "page" | "space"; onError: (message: string) => void }) {
  const t = useT();
  const [info, setInfo] = useState<{ blocked: boolean; inherited: "space" | "page" | null; canManage: boolean; enabled: boolean } | null>(null),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    api<NonNullable<typeof info>>(`/api/ai/block?target=${targetId}&kind=${kind}`)
      .then((r) => alive && setInfo(r))
      .catch(() => alive && setInfo(null));
    return () => {
      alive = false;
    };
  }, [targetId, kind]);
  if (!info || (!info.enabled && !info.blocked)) return null;
  return (
    <div className="ai-block">
      {info.canManage ? (
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={info.blocked}
            disabled={busy}
            onChange={async (e) => {
              setBusy(true);
              try {
                setInfo({ ...info, ...(await api<typeof info>("/api/command", { action: "ai.block", targetId, kind, blocked: e.target.checked })) });
              } catch (err) {
                onError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          />
          <span>
            {t("Für KI gesperrt", "Closed to AI")}
            <small>
              {kind === "page"
                ? t("Für alle: Keine KI-Funktion liest diese Seite, ihre Unterseiten und Einträge.", "For everyone: no AI feature reads this page, its sub-pages and records.")
                : t("Für alle: Keine KI-Funktion liest Seiten und Einträge dieses Bereichs.", "For everyone: no AI feature reads pages and records of this space.")}
            </small>
          </span>
        </label>
      ) : info.blocked ? (
        <p className="muted">{t("Für KI gesperrt.", "Closed to AI.")}</p>
      ) : null}
      {info.inherited && (
        <p className="muted">
          {info.inherited === "space"
            ? t("Der Bereich dieser Seite ist für KI gesperrt.", "The space of this page is closed to AI.")
            : t("Eine übergeordnete Seite ist für KI gesperrt.", "A parent page is closed to AI.")}
        </p>
      )}
    </div>
  );
}
