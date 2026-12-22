"use client";
// AI settings: Administration → KI (instance provider, who may use it,
// features), Settings → KI (own switches, own provider, what the AI may
// read), the per-person switch in Administration → Benutzer and "Für KI
// gesperrt" for pages and spaces, and Apple's on-device model in the apps
// (modules/ai/device.ts: optional, the administration's and each person's
// switch). API keys are only ever sent, never shown:
// the server answers with "stored · ends in …abcd" at most (modules/ai).
import { aiError } from "./ai-error";
import { useCallback, useRef, useState } from "react";
import { Sparkle } from "@phosphor-icons/react";
import { z } from "zod";
import { isOneOf } from "@/modules/shared/is-one-of";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { Select } from "@/modules/ui/ui/select";
import { SettingGroup, SettingRow, SwitchRow } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState, SaveBar, SaveState, Switch, useSaveState } from "@/modules/ui/ui/form-primitives";
import { AdminStatus, FixLink, type StatusItem } from "@/modules/settings-kit/ui/admin-status";
import { aiLocale } from "@/modules/i18n/i18n";
import { serverMessage } from "@/modules/i18n/server-message";
import {
  AI_DEFAULTS,
  AI_FEATURES,
  AI_INSTRUCTIONS_MAX,
  AI_PROVIDER_KINDS,
  AI_PROVIDER_NAMES,
  AI_PROVIDER_NAMES_EN,
  REASONING_EFFORT_MAX,
  REASONING_EFFORTS,
  aiProviderLabel,
  type AiFeature,
  type AiProviderKind,
  type AiStatus,
  type DeviceAiMode,
} from "@/modules/shared/features";
import { aiReasonText } from "@/modules/ai/client";
import { DEVICE_MODEL_NAME, deviceModel, deviceReason, deviceReasonText } from "@/modules/ai/device";
import { useDeviceAi } from "@/modules/ui/ui/ai-context";
import { AiModelSelect } from "@/modules/ui/ui/ai-model-choice";
import type { Bootstrap } from "@/modules/shared/types";
import { cn } from "@/modules/ui/cn";

// reasoningEffort: OpenAI-compatible only (#1048); empty or absent: not sent.
type Provider = { kind: AiProviderKind; baseUrl: string; model: string; embeddingModel: string; reasoningEffort?: string };
type KeyInfo = { stored: boolean; hint: string; fromEnv?: boolean; unreadable?: boolean };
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
  // Prices per million tokens for the estimated costs (modules/ai/settings.ts).
  prices?: AiPriceRow[];
  currency?: AiCurrency;
  // Custom instructions with the instance's provider (#1457).
  instructions?: string;
};
type AiPriceRow = { model: string; input: number; output: number };
type AiCurrency = "EUR" | "USD" | "CHF" | "GBP";
const CURRENCIES = ["EUR", "USD", "CHF", "GBP"] as const satisfies readonly AiCurrency[];

// A price per model (Administration → KI → Preise): model, input and output
// in a row, the model on a line of its own when the main area is narrow.
const PRICE_ROW =
  "display-grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] [align-items:end] gap-x-3 gap-y-2 border-t border-t-border px-5.5 py-3 main-narrow:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]";
const PRICE_LABEL = "display-grid min-w-0 gap-1 text-sm-plus text-secondary-text";
const PRICE_INPUT = "w-full min-w-0";
// A line of buttons and fields that wraps (Ollama's models, a download, a new rule).
const ROW = "flex w-full flex-wrap items-center gap-2";
// The result of a test or a fetch, a download's progress.
const TEST_RESULT = "text-sm-plus text-secondary-text";
// A model of the provider's list.
const MODEL_OPTION =
  "cursor-pointer rounded-control px-2 py-1.25 wrap-anywhere aria-selected:font-semibold [&:hover]:bg-hover [&:hover]:[outline:none] focus-visible:bg-hover focus-visible:[outline:none]";

// Administration → KI → Preise: per model the price per million input and
// output tokens, as the provider bills them – only for the estimated costs
// of the statistics; no price list is fetched. Without a price the
// statistics show tokens only.
function PriceRows({ prices, currency, model, onChange }: { prices: AiPriceRow[]; currency: AiCurrency; model?: string; onChange: (prices: AiPriceRow[], currency: AiCurrency) => void }) {
  const t = useT();
  const set = (i: number, patch: Partial<AiPriceRow>) => onChange(prices.map((p, k) => (k === i ? { ...p, ...patch } : p)), currency);
  const price = (raw: string) => {
    const n = Number(raw.replace(",", "."));
    return Number.isFinite(n) && n >= 0 ? Math.min(n, 100_000) : 0;
  };
  return (
    <>
      <SettingRow id="ai-currency" label={t("Währung", "Currency")}>
        <Select id="ai-currency" value={currency} onChange={(e) => { if (isOneOf(CURRENCIES, e.target.value)) onChange(prices, e.target.value); }}>
          {CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </SettingRow>
      {prices.map((p, i) => (
        <div className={PRICE_ROW} key={i} role="group" aria-label={t(`Preis ${i + 1}`, `Price ${i + 1}`)}>
          <label className={cn(PRICE_LABEL, "main-narrow:col-span-full")}>
            <span>{t("Modell", "Model")}</span>
            <input className={PRICE_INPUT} type="text" value={p.model} maxLength={120} onChange={(e) => set(i, { model: e.target.value })} />
          </label>
          <label className={PRICE_LABEL}>
            <span>{t(`Eingabe je 1 Mio. Tokens (${currency})`, `Input per 1M tokens (${currency})`)}</span>
            <input className={PRICE_INPUT} type="text" inputMode="decimal" defaultValue={p.input ? String(p.input) : ""} onChange={(e) => set(i, { input: price(e.target.value) })} />
          </label>
          <label className={PRICE_LABEL}>
            <span>{t(`Ausgabe je 1 Mio. Tokens (${currency})`, `Output per 1M tokens (${currency})`)}</span>
            <input className={PRICE_INPUT} type="text" inputMode="decimal" defaultValue={p.output ? String(p.output) : ""} onChange={(e) => set(i, { output: price(e.target.value) })} />
          </label>
          <button type="button" className="button compact main-narrow:col-span-full main-narrow:[justify-self:start]" onClick={() => onChange(prices.filter((_, k) => k !== i), currency)}>
            {t("Entfernen", "Remove")}
          </button>
        </div>
      ))}
      <div className="border-t border-t-border px-5.5 pt-3 pb-4">
        <button type="button" className="button compact" disabled={prices.length >= 50} onClick={() => onChange([...prices, { model: prices.some((p) => p.model === model) ? "" : model || "", input: 0, output: 0 }], currency)}>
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
  // Semantic search (modules/ai/semantic.ts): what is stored.
  semantic?: { active: boolean; model: string; chunks: number; bytes: number; sources: number; pending: number };
};
type TestResult = { models: string[]; reply: string; ms: number; modelListed: boolean; listError: string };
// What the save sends for the key: a new one, null to remove, nothing to keep.
type KeyChange = { apiKey?: string | null };

const blankProvider = (kind: AiProviderKind = "ollama"): Provider => ({
  kind,
  baseUrl: AI_DEFAULTS[kind].baseUrl,
  model: AI_DEFAULTS[kind].model,
  embeddingModel: AI_DEFAULTS[kind].embeddingModel,
});
const sameEndpoint = (a: Provider | null, b: Provider | null) =>
  !!a && !!b && a.kind === b.kind && a.baseUrl.trim().replace(/\/+$/, "").toLowerCase() === b.baseUrl.trim().replace(/\/+$/, "").toLowerCase();

// Kind, address, models and key of one provider.
function ProviderFields({
  value,
  saved,
  keyInfo,
  keyChange,
  onChange,
  onKeyChange,
  own,
  modelsUrl,
  idPrefix,
}: {
  value: Provider;
  saved: Provider | null;
  keyInfo: KeyInfo;
  keyChange: KeyChange;
  onChange: (next: Provider) => void;
  onKeyChange: (next: KeyChange) => void;
  // A person's own provider: public https addresses only.
  own: boolean;
  // Where "Modelle abrufen" lists the models of the provider as typed.
  modelsUrl: string;
  idPrefix: string;
}) {
  const t = useT();
  const [replacing, setReplacing] = useState(false);
  const moved = keyInfo.stored && !!saved && !sameEndpoint(value, saved);
  const kindName = (kind: AiProviderKind) => t(AI_PROVIDER_NAMES[kind], AI_PROVIDER_NAMES_EN[kind]);
  const key = z.string().safeParse(keyChange.apiKey);
  const typing = key.success;
  return (
    <>
      <SettingRow id={`${idPrefix}-kind`} label={t("Anbieter", "Provider")} description={t("Ollama läuft auf deinem Server; die anderen sind Dienste im Internet oder kompatible Server (LM Studio, vLLM, LocalAI, OpenRouter, Mistral …).", "Ollama runs on your server; the others are internet services or compatible servers (LM Studio, vLLM, LocalAI, OpenRouter, Mistral …).")}>
        <Select
          id={`${idPrefix}-kind`}
          value={value.kind}
          onChange={(e) => {
            const kind = e.target.value;
            if (isOneOf(AI_PROVIDER_KINDS, kind)) onChange(blankProvider(kind));
          }}
        >
          {AI_PROVIDER_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {kindName(kind)}
            </option>
          ))}
        </Select>
      </SettingRow>
      <SettingRow
        id={`${idPrefix}-url`}
        label={t("Adresse", "Address")}
        description={
          own
            ? t("Nur öffentliche https-Adressen. Bei OpenAI-kompatiblen Servern mit /v1 am Ende.", "Public https addresses only. For OpenAI-compatible servers ending in /v1.")
            : t("Darf im eigenen Netz liegen, z. B. http://ollama:11434. Bei OpenAI-kompatiblen Servern mit /v1 am Ende. Weiterleitungen werden nicht verfolgt.", "May be in your own network, e.g. http://ollama:11434. For OpenAI-compatible servers ending in /v1. Redirects are not followed.")
        }
      >
        <input id={`${idPrefix}-url`} type="url" maxLength={500} value={value.baseUrl} placeholder={AI_DEFAULTS[value.kind].baseUrl} onChange={(e) => onChange({ ...value, baseUrl: e.target.value })} />
      </SettingRow>
      <SettingRow id={`${idPrefix}-model`} label={t("Modell", "Model")} description={t("Jede Modell-ID des Anbieters, z. B. ", "Any model id of the provider, e.g. ") + AI_DEFAULTS[value.kind].model}>
        <FetchModels
          key={`${value.kind} ${value.baseUrl}`}
          url={modelsUrl}
          idPrefix={idPrefix}
          provider={value}
          apiKey={keyChange.apiKey}
          onPick={(model) => onChange({ ...value, model })}
        />
      </SettingRow>
      {value.kind !== "anthropic" && (
        <SettingRow id={`${idPrefix}-embed`} label={t("Modell für Embeddings (optional)", "Embedding model (optional)")} description={t("Für die Suche nach Bedeutung, z. B. ", "For searching by meaning, e.g. ") + AI_DEFAULTS[value.kind].embeddingModel}>
          <input id={`${idPrefix}-embed`} list={`${idPrefix}-models`} maxLength={200} value={value.embeddingModel} onChange={(e) => onChange({ ...value, embeddingModel: e.target.value })} />
        </SettingRow>
      )}
      {value.kind === "openai" && (
        <SettingRow
          id={`${idPrefix}-effort`}
          label={t("Denkaufwand (reasoning_effort, optional)", "Reasoning effort (reasoning_effort, optional)")}
          description={t(
            "Leer: wird nicht mitgeschickt. Sonst geht der Wert mit jeder Anfrage an diesen Anbieter mit – im Chat, in Workflows und Aktionen. Welche Werte gelten, hängt von Anbieter und Modell ab, z. B. none, low oder high; „none“ schaltet das Nachdenken bei manchen Modellen ab.",
            "Empty: not sent. Otherwise the value goes with every request to this provider – in chat, workflows and actions. Which values apply depends on provider and model, e.g. none, low or high; “none” turns thinking off for some models.",
          )}
        >
          <input
            id={`${idPrefix}-effort`}
            list={`${idPrefix}-efforts`}
            maxLength={REASONING_EFFORT_MAX}
            spellCheck={false}
            autoComplete="off"
            placeholder={t("nicht gesetzt", "not set")}
            value={value.reasoningEffort ?? ""}
            onChange={(e) => onChange({ ...value, reasoningEffort: e.target.value.toLowerCase().replace(/[^a-z_-]/g, "") })}
          />
          <datalist id={`${idPrefix}-efforts`}>
            {REASONING_EFFORTS.map((effort) => (
              <option key={effort} value={effort} />
            ))}
          </datalist>
        </SettingRow>
      )}
      <SettingRow
        id={`${idPrefix}-key`}
        label={t("API-Schlüssel", "API key")}
        description={
          AI_DEFAULTS[value.kind].keyRequired
            ? t("Wird verschlüsselt gespeichert und nie wieder angezeigt.", "Stored encrypted and never shown again.")
            : t("Nur falls der Server einen verlangt. Wird verschlüsselt gespeichert und nie wieder angezeigt.", "Only if the server requires one. Stored encrypted and never shown again.")
        }
      >
        {keyInfo.fromEnv && !typing && !keyInfo.stored ? (
          <span className="setting-value text-md-plus tabular-nums">{t("aus Umgebungsvariable", "from environment variable")}</span>
        ) : keyInfo.stored && !moved && !replacing && keyChange.apiKey !== null ? (
          <>
            <span className="setting-value text-md-plus tabular-nums">
              {keyInfo.unreadable
                ? t("gespeichert, aber nicht lesbar – bitte ersetzen", "stored but unreadable – please replace")
                : keyInfo.hint
                  ? t(`gespeichert · endet auf …${keyInfo.hint}`, `stored · ends in …${keyInfo.hint}`)
                  : t("gespeichert", "stored")}
            </span>
            <button type="button" className="button compact" onClick={() => setReplacing(true)}>
              {t("Ersetzen", "Replace")}
            </button>
            <button type="button" className="button compact danger" onClick={() => onKeyChange({ apiKey: null })}>
              {t("Entfernen", "Remove")}
            </button>
          </>
        ) : (
          <>
            {keyChange.apiKey === null && keyInfo.stored && <span className="setting-value text-md-plus tabular-nums">{t("wird beim Speichern entfernt", "removed when saving")}</span>}
            <input
              id={`${idPrefix}-key`}
              type="password"
              autoComplete="off"
              spellCheck={false}
              maxLength={1000}
              placeholder={t("Schlüssel einfügen", "Paste key")}
              value={key.data ?? ""}
              onChange={(e) => onKeyChange(e.target.value ? { apiKey: e.target.value } : keyChange.apiKey === null ? { apiKey: null } : {})}
            />
          </>
        )}
      </SettingRow>
      {moved && !typing && (
        <p className="callout mx-5.5 mt-0 mb-3.5" role="note">
          {t("Anbieter oder Adresse geändert: Der gespeicherte Schlüssel wird beim Speichern gelöscht. Bitte gib ihn neu ein.", "Provider or address changed: the stored key is deleted when saving. Please enter it again.")}
        </p>
      )}
    </>
  );
}

// The model field with "Modelle abrufen" (#290): lists the models of the
// provider as typed in the form, saved or not (without a typed key the
// server uses the saved one for the saved address). A search narrows the
// list; picking fills the field, which stays free text.
function FetchModels({
  url,
  idPrefix,
  provider,
  apiKey,
  onPick,
}: {
  url: string;
  idPrefix: string;
  provider: Provider;
  apiKey: string | null | undefined;
  onPick: (model: string) => void;
}) {
  const t = useT();
  const [models, setModels] = useState<string[] | null>(null),
    [open, setOpen] = useState(false),
    [query, setQuery] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null),
    field = useRef<HTMLInputElement>(null);
  const shown = (() => {
    const q = query.trim().toLowerCase();
    return (models || []).filter((m) => m.toLowerCase().includes(q));
  })();
  const listId = `${idPrefix}-model-list`;
  async function load() {
    setBusy(true);
    setError("");
    try {
      const body = { provider: { kind: provider.kind, baseUrl: provider.baseUrl }, ...(apiKey !== undefined && { apiKey }) };
      setModels((await api<{ models: string[] }>(url, body)).models);
      setQuery("");
      setOpen(true);
    } catch (e) {
      setOpen(false);
      setError(t("Modelle konnten nicht abgerufen werden: ", "Could not fetch the models: ") + aiError(e, apiKey));
    }
    setBusy(false);
  }
  const pick = (model: string) => {
    onPick(model);
    setOpen(false);
    field.current?.focus();
  };
  // Arrow keys move between the options, Enter or space picks one.
  const options = () => [...(list.current?.querySelectorAll<HTMLElement>("[role=option]") || [])];
  const move = (from: number, by: number) => {
    const all = options();
    if (all.length) all[Math.max(0, Math.min(all.length - 1, from + by))].focus();
  };
  return (
    <div className="display-grid w-[min(26.25rem,100%)] justify-items-end gap-2">
      <div className="flex w-full gap-2">
        <input className="min-w-0 flex-auto" ref={field} id={`${idPrefix}-model`} list={`${idPrefix}-models`} maxLength={200} value={provider.model} onChange={(e) => onPick(e.target.value)} />
        <button type="button" className="button compact flex-none" disabled={busy} aria-expanded={open} aria-controls={open ? listId : undefined} onClick={load}>
          {busy ? t("Wird abgerufen …", "Fetching …") : t("Modelle abrufen", "Fetch models")}
        </button>
      </div>
      <datalist id={`${idPrefix}-models`}>
        {models?.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      {error && (
        <p role="alert" className="error m-0 w-full px-2.5 py-2 text-sm-plus">
          {error}
        </p>
      )}
      {open && models && (
        <div className="display-grid w-full gap-1.5">
          <input
            type="search"
            aria-label={t("Modelle durchsuchen", "Search models")}
            aria-controls={listId}
            placeholder={t("Modelle durchsuchen …", "Search models …")}
            value={query}
            autoFocus
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                move(0, 0);
              } else if (e.key === "Enter") {
                // Not the form's submit: the first match is picked.
                e.preventDefault();
                if (shown[0]) pick(shown[0]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                setOpen(false);
                field.current?.focus();
              }
            }}
          />
          <span role="status" className={TEST_RESULT}>
            {models.length === 0
              ? t("Der Anbieter nennt keine Modelle.", "The provider lists no models.")
              : shown.length === models.length
                ? t(`${models.length} Modelle`, `${models.length} models`)
                : t(`${shown.length} von ${models.length} Modellen`, `${shown.length} of ${models.length} models`)}
          </span>
          {shown.length > 0 && (
            <div ref={list} id={listId} role="listbox" aria-label={t("Modelle des Anbieters", "The provider's models")} className="m-0 max-h-60 list-none overflow-y-auto rounded-[0.5rem] border border-border p-1">
              {shown.map((m, i) => (
                <div
                  key={m}
                  role="option"
                  className={MODEL_OPTION}
                  aria-selected={m === provider.model}
                  tabIndex={i === 0 ? 0 : -1}
                  onClick={() => pick(m)}
                  onKeyDown={(e) => {
                    const step = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[e.key];
                    if (step !== undefined) {
                      e.preventDefault();
                      move(i, step);
                    } else if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      pick(m);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setOpen(false);
                      field.current?.focus();
                    }
                  }}
                >
                  {m}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// "Verbindung testen": address, key and model at once.
function TestButton({ url, disabled, onError }: { url: string; disabled: boolean; onError: (message: string) => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false),
    [result, setResult] = useState<TestResult | null>(null);
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <button
        type="button"
        className="button compact"
        disabled={disabled || busy}
        title={disabled ? t("Zuerst speichern.", "Save first.") : undefined}
        onClick={async () => {
          setBusy(true);
          setResult(null);
          try {
            setResult(await api<TestResult>(url, {}));
          } catch (e) {
            onError(aiError(e));
          }
          setBusy(false);
        }}
      >
        {busy ? t("Wird getestet …", "Testing …") : t("Verbindung testen", "Test connection")}
      </button>
      {result && (
        <span role="status" className={TEST_RESULT}>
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
  const latest = useRef(0);
  const load = async () => {
    const id = ++latest.current;
    try {
      const result = await api<{ models: string[] }>("/api/ai/admin/models", {});
      if (id === latest.current) setModels(result.models);
    } catch (e) {
      if (id === latest.current) onError(aiError(e));
    }
  };
  async function pull() {
    setBusy(true);
    setProgress({ status: t("Startet …", "Starting …") });
    const download = async () => {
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
          buffer += decoder.decode(value, { stream: !done });
          const parts = buffer.split("\n");
          if (!done) buffer = parts.pop() || "";
          for (const part of parts) {
            if (!part.trim()) continue;
            const data = JSON.parse(part);
            if (data.error) throw new Error(serverMessage(data.error));
            setProgress(data);
          }
          if (done) break;
        }
      setName("");
      await load();
    };
    try {
      await download();
    } catch (e) {
      setProgress(null);
      onError(aiError(e));
    }
    setBusy(false);
  }
  const share = progress?.total ? Math.round(((progress.completed || 0) / progress.total) * 100) : null;
  return (
    <SettingRow wide label={t("Modelle in Ollama", "Models in Ollama")} description={t("Installierte Modelle anzeigen und neue herunterladen (z. B. llama3.1, qwen2.5, nomic-embed-text). Große Modelle brauchen viel Speicher und Zeit.", "Show installed models and download new ones (e.g. llama3.1, qwen2.5, nomic-embed-text). Large models need a lot of storage and time.")}>
      <div className="display-grid gap-2.5">
        <div className={ROW}>
          <button type="button" className="button compact" onClick={load}>
            {t("Installierte Modelle laden", "Load installed models")}
          </button>
          {models && models.length === 0 && <span className="muted">{t("Noch keine Modelle installiert.", "No models installed yet.")}</span>}
          {models?.map((m) => (
            <button key={m} type="button" className="button compact" title={t("Als Modell übernehmen", "Use as model")} onClick={() => onPick(m)}>
              {m}
            </button>
          ))}
        </div>
        <div className={ROW}>
          <input
            className="w-[min(16.25rem,100%)]"
            aria-label={t("Modellname", "Model name")}
            placeholder="llama3.1:8b"
            value={name}
            maxLength={200}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
              e.preventDefault();
              if (!busy && name.trim()) return pull();
            }}
          />
          <button type="button" className="button compact" disabled={busy || !name.trim()} onClick={pull}>
            {busy ? t("Lädt herunter …", "Downloading …") : t("Modell herunterladen", "Download model")}
          </button>
        </div>
        {progress && (
          <div className={cn(TEST_RESULT, "display-grid gap-1")} role="status">
            <span>
              {progress.status}
              {share !== null && ` · ${share} %`}
            </span>
            {share !== null && <progress className="w-[min(26.25rem,100%)]" max={100} value={share} />}
          </div>
        )}
      </div>
    </SettingRow>
  );
}

function useSettingsView<T>(url: string, onError: (message: string) => void) {
  const t = useT();
  const [view, setView] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (request.current?.signal.aborted) return false;
    request.current?.abort();
    const current = new AbortController();
    request.current = current;
    setFailed(false);
    try {
      const result = await api<T>(url, undefined, {}, current.signal);
      if (current.signal.aborted) return false;
      setView(result);
      return true;
    } catch (error) {
      if (current.signal.aborted) return false;
      setFailed(true);
      throw error;
    }
  }, [url]);
  const reload = (secret?: string | null) => load().catch((error) => {
    onError(aiError(error, secret));
    return false;
  });
  const initial = useCallback((signal: AbortSignal) => {
    request.current = null;
    signal.addEventListener("abort", () => request.current?.abort(), { once: true });
    return load();
  }, [load]);
  useAbortableTask(initial, { onError: (error) => onError(aiError(error)) });
  const retry = failed && <button type="button" className="button compact" onClick={() => reload()}>{t("Erneut versuchen", "Try again")}</button>;
  return { view, reload, retry };
}

// ---- Administration → KI ----

// `part`: Administration → KI shows the provider and access (the default)
// and the prices (tab "Kontingente & Preise") in separate tabs; each part
// saves the whole settings with its own changes.
export function AdminAi({ onError, onChange, part = "provider" }: { onError: (message: string) => void; onChange?: () => void | Promise<void>; part?: "provider" | "prices" }) {
  const t = useT();
  const { view, reload, retry } = useSettingsView<AdminView>("/api/ai/admin", onError);
  const [edits, setDraft] = useState<InstanceAi | null>(null),
    [keyChange, setKeyChange] = useState<KeyChange>({}),
    [busy, setBusy] = useState(false),
    [formKey, setFormKey] = useState(0);
  const draft = edits ?? view?.settings;
  if (!view && retry) return retry;
  if (!view || !draft)
    return (
      <p className="settings-loading" role="status">
        {t("Wird geladen …", "Loading …")}
      </p>
    );
  const dirty = JSON.stringify(draft) !== JSON.stringify(view.settings) || "apiKey" in keyChange;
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
  const mb = (bytes: number) => (bytes / 1_048_576).toLocaleString(undefined, { maximumFractionDigits: 1 });
  const set = (patch: Partial<InstanceAi>) => setDraft({ ...draft, ...patch });
  const provider = draft.provider;
  const local = provider?.kind === "ollama";
  return (
    <form
      key={formKey}
      className="ai-admin"
      id={part === "provider" ? "ai-admin" : undefined}
      aria-label={t("KI-Einstellungen der Instanz", "AI settings of the instance")}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!dirty || busy) return;
        setBusy(true);
        const work = async () => {
          try {
            // Rows without a model name are left out.
            const settings = { ...draft, prices: (draft.prices || []).filter((p) => p.model.trim()) };
            await api("/api/command", { action: "admin.ai", settings, ...keyChange });
            setKeyChange((current) => current === keyChange ? {} : current);
            if (!await reload(keyChange.apiKey)) return;
            setDraft((current) => current === edits ? null : current);
            setFormKey((k) => k + 1);
            await onChange?.();
          } catch (err) {
            onError(aiError(err, keyChange.apiKey));
          }
        };
        await work().finally(() => {
          setBusy(false);
        });
      }}
    >
      {retry}
      {part === "provider" && (
        <>
          <AdminStatus items={items} action={saved.enabled && !saved.provider && !saved.userProviders ? <FixLink href="#settings/instance/ai/ai-provider">{t("Anbieter einrichten", "Set up provider")}</FixLink> : undefined}>
            {saved.enabled
              ? saved.provider?.kind === "ollama"
                ? t("Texte bleiben auf deinem Server.", "Text stays on your server.")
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
              "Optional und standardmäßig erlaubt: In den K-Note-Apps für iPhone, iPad und Mac mit Apple Intelligence und in der Android-App auf Geräten mit Gemini Nano laufen der Schreibassistent und Zusammenfassungen offener Seiten auf dem Gerät – ohne Anbieter, der Text verlässt das Gerät nicht. Jede Person kann es für sich ausschalten; für die KI gesperrte Seiten und Bereiche bleiben gesperrt, die Schalter der Funktionen und „Wer darf KI nutzen“ gelten auch hier. Ausgeschaltet fragt K-Note die Geräte nie.",
              "Optional and allowed by default: in the K-Note apps for iPhone, iPad and Mac with Apple Intelligence and in the Android app on devices with Gemini Nano the writing assistant and summaries of open pages run on the device – no provider, the text does not leave the device. Everyone can switch it off for themselves; pages and spaces closed to the AI stay closed, the feature switches and “Who may use AI” apply here too. When off, K-Note never asks the devices.",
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
                  ? t("Ollama: Texte verlassen den Server nicht (sofern Ollama im eigenen Netz läuft).", "Ollama: text does not leave the server (as long as Ollama runs in your own network).")
                  : t("Texte gehen an diesen Anbieter im Internet. Prüfe dessen Datenschutz- und Aufbewahrungsregeln.", "Text goes to this provider on the internet. Check its privacy and retention terms.")
                : t("Ohne Anbieter der Instanz nutzen Personen nur eigene Anbieter (falls erlaubt).", "Without an instance provider people only use their own providers (if allowed).")
            }
            actions={
              provider ? (
                <button type="button" className="button compact" onClick={() => set({ provider: null })}>
                  {t("Kein Anbieter", "No provider")}
                </button>
              ) : (
                <button type="button" className="button compact" onClick={() => set({ provider: blankProvider("ollama") })}>
                  {t("Anbieter einrichten", "Set up provider")}
                </button>
              )
            }
          >
            {provider && (
              <>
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
                <span className="setting-value text-md-plus tabular-nums">
                  {t(AI_PROVIDER_NAMES[view.env.provider.kind], AI_PROVIDER_NAMES_EN[view.env.provider.kind])} · {view.env.provider.baseUrl}
                </span>
              </SettingRow>
            )}
          </SettingGroup>

          <SettingGroup
            id="ai-instructions"
            title={t("Eigene Anweisungen", "Custom instructions")}
            description={t(
              "Klartext, den K-Note bei jeder KI-Anfrage mit dem Anbieter der Instanz nach seinen eigenen Anweisungen mitschickt – etwa Sprache, Schreibweise oder Ton („Schreibe immer europäisches Portugiesisch“). Er passt Stil und Sprache an, hebt aber K-Notes Regeln nicht auf. Gilt nicht für eigene Anbieter der Personen und nicht für die KI auf dem Gerät.",
              "Plain text K-Note sends with every AI request to the instance provider, after its own instructions – e.g. language, spelling or tone (“Always write European Portuguese”). It adjusts style and language but does not lift K-Note's rules. Not used with people's own providers or with on-device AI.",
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
              <Select id="ai-access" value={draft.access} onChange={(e) => {
                const access = e.target.value;
                if (access === "everyone" || access === "selected") set({ access });
              }}>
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
              description={t("Unabhängig vom Anbieter der Instanz: Personen nutzen dann auch ihr eigenes Konto bei einem Anbieter. Eigene Anbieter erreichen nur öffentliche https-Adressen.", "Independent of the instance provider: people can use their own account with a provider. Own providers only reach public https addresses.")}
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
                <span className="setting-value text-md-plus tabular-nums">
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
          <p className="muted mx-0 mt-0 mb-5.5 text-sm-plus">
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
            "Trag für jedes Modell ein, was dein Anbieter je eine Million Tokens berechnet. Die KI-Statistik schätzt damit die Kosten; ohne Preis zeigt sie nur Tokens. K-Note lädt keine Preisliste.",
            "Enter for each model what your provider charges per million tokens. The AI statistics estimate the costs with it; without a price they show tokens only. K-Note fetches no price list.",
          )}
        >
          <PriceRows prices={draft.prices || []} currency={draft.currency || "EUR"} model={provider?.model} onChange={(prices, currency) => set({ prices, currency })} />
        </SettingGroup>
      )}
      <SaveBar
        dirty={dirty}
        busy={busy}
        onDiscard={() => {
          setDraft(null);
          setKeyChange({});
          setFormKey((k) => k + 1);
        }}
        saveLabel={t("Speichern", "Save")}
        discardLabel={t("Verwerfen", "Discard")}
        message={t("Ungespeicherte Änderungen", "Unsaved changes")}
      />
    </form>
  );
}

// Administration → Benutzer: may this person use AI ("selected people").
export function AiUserSwitch({ userId, name, allowed, onChange }: { userId: string; name: string; allowed: boolean; onChange: () => void | Promise<void> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <span className="inline-flex items-center gap-1.5 text-secondary-text" title={t("Darf KI-Funktionen nutzen", "May use AI features")}>
      <small>{t("KI", "AI")}</small>
      <Switch
        checked={allowed}
        disabled={busy}
        label={t(`KI für ${name}`, `AI for ${name}`)}
        onChange={async (on) => {
          setBusy(true);
          try {
            setError("");
            await api("/api/command", { action: "admin.aiUser", userId, allowed: on });
            await onChange();
          } catch (error) {
            setError(aiError(error));
          }
          setBusy(false);
        }}
      />
      {error && <span role="alert">{error}</span>}
    </span>
  );
}

// ---- Settings → KI ----

type UserView = {
  settings: { enabled: boolean; features: Partial<Record<AiFeature, boolean>>; source: "instance" | "user"; scope: "all" | "selected"; provider: Provider | null; device: DeviceAiMode; instructions?: string };
  key: KeyInfo;
  rules: { targetId: string; kind: "workspace" | "space" | "page"; mode: "include" | "exclude"; title: string }[];
  status: AiStatus;
  instance: { enabled: boolean; userProviders: boolean; provider: boolean; features: Record<AiFeature, boolean>; device: boolean; instructions?: boolean };
};

type UserCommand = KeyChange & (
  | { action: "ai.settings"; enabled?: boolean; features?: Partial<Record<AiFeature, boolean>>; device?: string; scope?: string; source?: string; instructions?: string }
  | { action: "ai.provider"; provider: Provider | null }
  | { action: "ai.rule"; targetId: string; mode: "include" | "exclude" | null }
);
type UserSettingsProps = { boot: Bootstrap; onError: (message: string) => void; onRefresh: () => Promise<void> };

export function UserAiSettings(props: UserSettingsProps) {
  return <WorkspaceAiSettings key={props.boot.user.id + ":" + props.boot.workspace.id} {...props} />;
}

function WorkspaceAiSettings({ boot, onError, onRefresh }: UserSettingsProps) {
  const t = useT();
  const { view, reload, retry } = useSettingsView<UserView>("/api/ai/settings?workspace=" + boot.workspace.id, onError);
  const [saveStatus, run] = useSaveState();
  const saving = retry && saveStatus.state === "saved" ? { state: "idle" as const } : saveStatus;
  const refresh = async (secret?: string | null) => {
    if (!await reload(secret)) return false;
    try {
      await onRefresh();
    } catch (error) {
      onError(aiError(error, secret));
    }
    return true;
  };
  const command = async (body: UserCommand, committed?: () => void) =>
    (await run(async () => {
      try {
        await api("/api/command", body);
      } catch (error) {
        throw new Error(aiError(error, body.apiKey));
      }
      committed?.();
      return refresh(body.apiKey);
    })) ?? false;
  if (!view && retry) return retry;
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
        {retry}
        <SettingGroup title={t("Künstliche Intelligenz", "Artificial intelligence")}>
          <SettingRow label={t("Status", "Status")} description={t("Die Administration hat KI über den Server auf dieser Instanz nicht eingeschaltet.", "The administration has not turned on AI through the server on this instance.")}>
            <span className="setting-value text-md-plus tabular-nums">{t("aus", "off")}</span>
          </SettingRow>
          {!settings.enabled && <SwitchRow label={t("KI-Funktionen verwenden", "Use AI features")} checked={false} disabled={saving.state === "saving"} onChange={(enabled) => command({ action: "ai.settings", enabled })} />}
        </SettingGroup>
        <DeviceAiSettings view={view} command={command} saving={saving} />
      </>
    );
  const blocked = Object.values(status.features).find((f) => !f.ok && f.reason && !["user-off", "user-feature-off", "feature-off", "no-provider", "key-unreadable"].includes(f.reason));
  return (
    <>
      {retry}
      <SettingGroup
        id="ai-features"
        title={t("Künstliche Intelligenz", "Artificial intelligence")}
        actions={<SaveState status={saving} />}
        description={
          status.provider
            ? status.provider.local
              ? t("Deine Texte werden auf diesem Server verarbeitet und verlassen ihn nicht.", "Your text is processed on this server and does not leave it.")
              : t(`Texte, mit denen du eine KI-Funktion nutzt, gehen an ${status.provider.host}. Nur was du dafür auswählst und was die KI lesen darf (unten).`, `Text you use an AI feature with goes to ${status.provider.host}. Only what you choose for it and what the AI may read (below).`)
            : t("Noch kein Anbieter verfügbar.", "No provider available yet.")
        }
      >
        <SettingRow label={t("Verwendeter Anbieter", "Provider in use")}>
          <span className="setting-value text-md-plus tabular-nums">
            {aiProviderLabel(status.provider, t)}
            {status.provider && ` · ${status.provider.source === "user" ? t("dein eigener", "your own") : t("der Instanz", "the instance's")}`}
          </span>
        </SettingRow>
        {status.provider?.source === "instance" && status.provider.model && !status.provider.choice && (
          <SettingRow
            label={t("Modell", "Model")}
            description={status.provider.assigned ? t("Von der Administration festgelegt.", "Set by the administration.") : t("Der Standard der Instanz.", "The instance default.")}
          >
            <span className="setting-value text-md-plus tabular-nums">{status.provider.model}</span>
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
              onChanged={async () => { await refresh(); }}
            />
          </SettingRow>
        )}
        {blocked?.reason && (
          <SettingRow label={t("Status", "Status")}>
            <span className="setting-value text-md-plus tabular-nums">{aiReasonText(blocked.reason, t)}</span>
          </SettingRow>
        )}
        <SwitchRow label={t("KI-Funktionen verwenden", "Use AI features")} checked={settings.enabled} disabled={saving.state === "saving"} onChange={(enabled) => command({ action: "ai.settings", enabled })} />
        {settings.enabled &&
          AI_FEATURES.map((f) => (
            <SwitchRow
              key={f.id}
              label={t(f.label[0], f.label[1])}
              description={instance.features[f.id] ? t(f.description[0], f.description[1]) : t("Von der Administration ausgeschaltet.", "Switched off by the administration.")}
              disabled={!instance.features[f.id] || saving.state === "saving"}
              checked={instance.features[f.id] && settings.features[f.id] !== false}
              onChange={(on) => command({ action: "ai.settings", features: { [f.id]: on } })}
            />
          ))}
      </SettingGroup>
      {settings.enabled && <MyInstructions view={view} command={command} saving={saving} />}
      <DeviceAiSettings view={view} command={command} saving={saving} />
      {(instance.userProviders || settings.provider) && <OwnProvider view={view} command={command} onError={onError} />}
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
  command: (b: UserCommand) => Promise<boolean>;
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
        "Optional: In den K-Note-Apps für iPhone, iPad und Mac kann Apple Intelligence, in der Android-App Gemini Nano den Schreibassistenten und Zusammenfassungen offener Seiten direkt auf dem Gerät ausführen – der Text verlässt das Gerät nicht, auch nicht in verschlüsselten Bereichen. Fragen an den Arbeitsbereich, KI in Datenbanken und KI-Aktionen laufen weiter auf dem Server.",
        "Optional: in the K-Note apps for iPhone, iPad and Mac, Apple Intelligence – in the Android app Gemini Nano – can run the writing assistant and summaries of open pages right on the device – the text does not leave the device, also in encrypted spaces. Asking the workspace, AI in databases and AI actions keep running on the server.",
      )}
    >
      {!view.instance.device ? (
        <SettingRow label={t("Status", "Status")} description={t("Die Administration hat KI auf dem Gerät für diese Instanz ausgeschaltet.", "The administration has switched off on-device AI for this instance.")}>
          <span className="setting-value text-md-plus tabular-nums">{t("aus", "off")}</span>
        </SettingRow>
      ) : (
        <>
          <SettingRow label={t(`${DEVICE_MODEL_NAME[model]} auf diesem Gerät`, `${DEVICE_MODEL_NAME[model]} on this device`)}>
            <span className="setting-value text-md-plus tabular-nums" data-device-ai={reason || "available"}>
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
                      : t("Aus: K-Note fragt das Gerät nie nach KI.", "Off: K-Note never asks the device for AI.")
            }
          >
            <Select id="ai-device-mode" value={mode} disabled={readOnly || off || saving.state === "saving"} onChange={(e) => command({ action: "ai.settings", device: e.target.value })}>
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

function OwnProvider({ view, command, onError }: { view: UserView; command: (b: UserCommand, committed?: () => void) => Promise<boolean>; onError: (m: string) => void }) {
  const t = useT();
  const saved = view.settings.provider;
  const [edits, setDraft] = useState<Provider | null | undefined>(undefined),
    [keyChange, setKeyChange] = useState<KeyChange>({}),
    [busy, setBusy] = useState(false),
    [formKey, setFormKey] = useState(0);
  const draft = edits === undefined ? saved : edits;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved) || "apiKey" in keyChange;
  return (
    <form
      key={formKey}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!dirty || busy) return;
        setBusy(true);
        const ok = await command({ action: "ai.provider", provider: draft, ...keyChange }, () => {
          setKeyChange((current) => current === keyChange ? {} : current);
        });
        setBusy(false);
        if (ok) {
          setDraft((current) => current === edits ? undefined : current);
          setFormKey((k) => k + 1);
        }
      }}
    >
      <SettingGroup
        title={t("Eigener Anbieter", "Own provider")}
        description={t(
          "Dein eigenes Konto bei einem KI-Anbieter, mit deinem Schlüssel. Der Schlüssel wird verschlüsselt gespeichert, nie angezeigt und nur an genau diese Adresse gesendet; ändert sich die Adresse, wird er gelöscht.",
          "Your own account with an AI provider, with your key. The key is stored encrypted, never shown and only sent to exactly this address; if the address changes, it is deleted.",
        )}
        actions={
          draft ? (
            <button type="button" className="button compact" onClick={() => setDraft(null)}>
              {t("Entfernen", "Remove")}
            </button>
          ) : view.instance.userProviders ? (
            <button type="button" className="button compact" onClick={() => setDraft(blankProvider("openai"))}>
              {t("Eigenen Anbieter einrichten", "Set up own provider")}
            </button>
          ) : null
        }
      >
        {!view.instance.userProviders && <p className="callout">{t("Eigene Anbieter sind auf dieser Instanz nicht mehr erlaubt.", "Own providers are no longer allowed on this instance.")}</p>}
        {draft && (
          <>
            <ProviderFields idPrefix="ai-own" value={draft} saved={saved} keyInfo={view.key} keyChange={keyChange} onChange={setDraft} onKeyChange={setKeyChange} own modelsUrl="/api/ai/models" />
            <SettingRow label={t("Verbindung", "Connection")}>
              <TestButton url="/api/ai/test" disabled={dirty || !saved} onError={onError} />
            </SettingRow>
          </>
        )}
        {saved && view.instance.provider && (
          <SettingRow id="ai-source" label={t("Welchen Anbieter verwenden", "Which provider to use")}>
            <Select id="ai-source" value={view.settings.source} onChange={(e) => command({ action: "ai.settings", source: e.target.value })}>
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
          setDraft(undefined);
          setKeyChange({});
          setFormKey((k) => k + 1);
        }}
        saveLabel={t("Speichern", "Save")}
        discardLabel={t("Verwerfen", "Discard")}
        message={t("Ungespeicherte Änderungen", "Unsaved changes")}
      />
    </form>
  );
}

// "Meine Anweisungen" (#1457): the person's own plain text, sent after
// K-Note's instructions (and the administration's) with every AI request
// through the server – with the instance's provider and their own alike.
function MyInstructions({ view, command, saving }: { view: UserView; command: (b: UserCommand) => Promise<boolean>; saving: ReturnType<typeof useSaveState>[0] }) {
  const t = useT();
  const stored = view.settings.instructions || "";
  const [edits, setEdits] = useState<string | null>(null);
  const draft = edits ?? stored;
  const busy = saving.state === "saving";
  const save = async () => {
    if (await command({ action: "ai.settings", instructions: draft.trim() })) setEdits((current) => (current === edits ? null : current));
  };
  const dirty = draft.trim() !== stored;
  return (
    <SettingGroup
      id="ai-my-instructions"
      title={t("Meine Anweisungen", "My instructions")}
      actions={<SaveState status={saving} />}
      description={
        view.instance.instructions
          ? t(
              "Klartext, den K-Note bei jeder deiner KI-Anfragen nach seinen eigenen Anweisungen und denen der Administration mitschickt – etwa Sprache, Schreibweise oder Ton. Er passt Stil und Sprache an, hebt aber K-Notes Regeln nicht auf. Gilt mit jedem Anbieter, nicht für die KI auf dem Gerät.",
              "Plain text K-Note sends with each of your AI requests, after its own instructions and the administration's – e.g. language, spelling or tone. It adjusts style and language but does not lift K-Note's rules. Applies with every provider, not to on-device AI.",
            )
          : t(
              "Klartext, den K-Note bei jeder deiner KI-Anfragen nach seinen eigenen Anweisungen mitschickt – etwa Sprache, Schreibweise oder Ton. Er passt Stil und Sprache an, hebt aber K-Notes Regeln nicht auf. Gilt mit jedem Anbieter, nicht für die KI auf dem Gerät.",
              "Plain text K-Note sends with each of your AI requests, after its own instructions – e.g. language, spelling or tone. It adjusts style and language but does not lift K-Note's rules. Applies with every provider, not to on-device AI.",
            )
      }
    >
      <SettingRow
        wide
        id="ai-my-instructions-text"
        label={t("Anweisungen", "Instructions")}
        description={t(`${draft.length} von ${AI_INSTRUCTIONS_MAX} Zeichen. Leer: keine.`, `${draft.length} of ${AI_INSTRUCTIONS_MAX} characters. Empty: none.`)}
      >
        <div className="admin-text-setting multiline flex-wrap items-center gap-fixed-8 w-full">
          <textarea
            id="ai-my-instructions-text"
            rows={4}
            maxLength={AI_INSTRUCTIONS_MAX}
            value={draft}
            placeholder={t("z. B. Duze mich und schreibe kurze Sätze.", "e.g. Use British spelling and keep sentences short.")}
            onChange={(e) => setEdits(e.target.value)}
          />
          {dirty && (
            <span className="admin-text-actions flex flex-wrap items-center justify-end gap-fixed-8">
              <button type="button" className="button" onClick={() => setEdits(null)} disabled={busy}>
                {t("Verwerfen", "Discard")}
              </button>
              <button type="button" className="button primary" onClick={save} disabled={busy}>
                {t("Speichern", "Save")}
              </button>
            </span>
          )}
        </div>
      </SettingRow>
    </SettingGroup>
  );
}

// "Worauf die KI zugreifen darf": everything I may see, or only what I
// include; plus rules for the workspace, spaces, pages and databases.
function AiAccessRules({ boot, view, command, saving }: { boot: Bootstrap; view: UserView; command: (b: UserCommand) => Promise<boolean>; saving: Awaited<ReturnType<typeof useSaveState>>[0] }) {
  const t = useT();
  const [target, setTarget] = useState(""),
    [mode, setMode] = useState<"include" | "exclude">("exclude");
  // The workspace, its spaces and their pages as an indented list.
  const options = (() => {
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
  })();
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
        <Select id="ai-scope" disabled={saving.state === "saving"} value={view.settings.scope} onChange={(e) => command({ action: "ai.settings", scope: e.target.value })}>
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
          <span className="setting-value text-md-plus tabular-nums">{rule.mode === "include" ? t("erlaubt", "allowed") : t("ausgeschlossen", "excluded")}</span>
          <button type="button" className="button compact" disabled={saving.state === "saving"} onClick={() => command({ action: "ai.rule", targetId: rule.targetId, mode: null })}>
            {t("Entfernen", "Remove")}
          </button>
        </SettingRow>
      ))}
      <SettingRow wide label={t("Regel hinzufügen", "Add rule")}>
        <div className={ROW}>
          <Select className="min-w-0 flex-[1_1_15rem] [&_button]:w-full [&_select]:w-full" aria-label={t("Arbeitsbereich, Bereich oder Seite", "Workspace, space or page")} value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">{t("Auswählen …", "Choose …")}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </Select>
          <Select className="flex-none" aria-label={t("Erlauben oder ausschließen", "Allow or exclude")} value={mode} onChange={(e) => {
            const choice = e.target.value;
            if (choice === "include" || choice === "exclude") setMode(choice);
          }}>
            <option value="exclude">{t("Ausschließen", "Exclude")}</option>
            <option value="include">{t("Erlauben", "Allow")}</option>
          </Select>
          <button
            type="button"
            className="button compact flex-none"
            disabled={!target || saving.state === "saving"}
            onClick={async () => {
              if (await command({ action: "ai.rule", targetId: target, mode })) setTarget((current) => current === target ? "" : current);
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
type BlockProps = { targetId: string; kind: "page" | "space"; onError: (message: string) => void };

export function AiBlockToggle(props: BlockProps) {
  return <TargetAiBlock key={props.kind + ":" + props.targetId} {...props} />;
}

function TargetAiBlock({ targetId, kind, onError }: BlockProps) {
  const t = useT();
  const [info, setInfo] = useState<{ blocked: boolean; inherited: "space" | "page" | null; canManage: boolean; enabled: boolean } | null>(null),
    [busy, setBusy] = useState(false);
  const load = useCallback((signal: AbortSignal) =>
    api<NonNullable<typeof info>>(`/api/ai/block?target=${targetId}&kind=${kind}`, undefined, {}, signal), [targetId, kind]);
  useAbortableTask(load, { onSuccess: setInfo, onError: () => setInfo(null) });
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
                onError(aiError(err));
              }
              setBusy(false);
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
