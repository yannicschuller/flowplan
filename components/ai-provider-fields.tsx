"use client";
// The fields of one AI provider – kind, address, models, key – in the forms
// of the active one (components/ai-settings.tsx) and of the other saved
// ones (components/ai-saved-providers.tsx). A key is only ever sent, never
// shown.
import { useMemo, useRef, useState } from "react";
import { useT } from "./i18n";
import { api } from "./ui";
import { Select } from "./select";
import { SettingRow } from "./settings-ui";
import { AI_DEFAULTS, AI_PROVIDER_KINDS, AI_PROVIDER_NAMES, AI_PROVIDER_NAMES_EN, REASONING_EFFORT_MAX, REASONING_EFFORTS, type AiProviderKind } from "@/lib/ai/features";

// reasoningEffort: OpenAI-compatible only (#1048); empty or absent: not sent.
export type Provider = { kind: AiProviderKind; baseUrl: string; model: string; embeddingModel: string; reasoningEffort?: string };
export type KeyInfo = { stored: boolean; hint: string; fromEnv?: boolean; unreadable?: boolean };
// What the save sends for the key: a new one, null to remove, nothing to keep.
export type KeyChange = { apiKey?: string | null };

export const blankProvider = (kind: AiProviderKind = "ollama"): Provider => ({
  kind,
  baseUrl: AI_DEFAULTS[kind].baseUrl,
  model: AI_DEFAULTS[kind].model,
  embeddingModel: AI_DEFAULTS[kind].embeddingModel,
});
export const sameEndpoint = (a: Provider | null, b: Provider | null) =>
  !!a && !!b && a.kind === b.kind && a.baseUrl.trim().replace(/\/+$/, "").toLowerCase() === b.baseUrl.trim().replace(/\/+$/, "").toLowerCase();

// Kind, address, models and key of one provider.
export function ProviderFields({
  value,
  saved,
  keyInfo,
  keyChange,
  onChange,
  onKeyChange,
  own,
  modelsUrl,
  entry,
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
  // Which saved provider this is (#1912): the id of one that waits, null for
  // a new one, absent for the active one.
  entry?: string | null;
  idPrefix: string;
}) {
  const t = useT();
  const [replacing, setReplacing] = useState(false);
  const moved = keyInfo.stored && !!saved && !sameEndpoint(value, saved);
  const kindName = (kind: AiProviderKind) => t(AI_PROVIDER_NAMES[kind], AI_PROVIDER_NAMES_EN[kind]);
  const typing = typeof keyChange.apiKey === "string";
  const keyFromEnv = keyInfo.fromEnv && !typing && !keyInfo.stored;
  const keyShown = keyInfo.stored && !moved && !replacing && keyChange.apiKey !== null;
  return (
    <>
      <SettingRow id={`${idPrefix}-kind`} label={t("Anbieter", "Provider")} description={t("Ollama läuft auf deinem Server; die anderen sind Dienste im Internet oder kompatible Server (LM Studio, vLLM, LocalAI, OpenRouter, Mistral …).", "Ollama runs on your server; the others are internet services or compatible servers (LM Studio, vLLM, LocalAI, OpenRouter, Mistral …).")}>
        <Select
          id={`${idPrefix}-kind`}
          value={value.kind}
          onChange={(e) => {
            const kind = e.target.value as AiProviderKind;
            onChange(blankProvider(kind));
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
          entry={entry}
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
        // A stored key shows no field the label could belong to.
        id={keyFromEnv || keyShown ? undefined : `${idPrefix}-key`}
        label={t("API-Schlüssel", "API key")}
        description={
          AI_DEFAULTS[value.kind].keyRequired
            ? t("Wird verschlüsselt gespeichert und nie wieder angezeigt.", "Stored encrypted and never shown again.")
            : t("Nur falls der Server einen verlangt. Wird verschlüsselt gespeichert und nie wieder angezeigt.", "Only if the server requires one. Stored encrypted and never shown again.")
        }
      >
        {keyFromEnv ? (
          <span className="setting-value">{t("aus Umgebungsvariable", "from environment variable")}</span>
        ) : keyShown ? (
          <>
            <span className="setting-value">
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
            {keyChange.apiKey === null && keyInfo.stored && <span className="setting-value">{t("wird beim Speichern entfernt", "removed when saving")}</span>}
            <input
              id={`${idPrefix}-key`}
              type="password"
              autoFocus={replacing}
              autoComplete="off"
              spellCheck={false}
              maxLength={1000}
              placeholder={t("Schlüssel einfügen", "Paste key")}
              value={typing ? (keyChange.apiKey as string) : ""}
              onChange={(e) => onKeyChange(e.target.value ? { apiKey: e.target.value } : keyChange.apiKey === null ? { apiKey: null } : {})}
            />
          </>
        )}
      </SettingRow>
      {moved && !typing && (
        <p className="callout ai-key-note" role="note">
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
  entry,
  onPick,
}: {
  url: string;
  idPrefix: string;
  provider: Provider;
  apiKey: string | null | undefined;
  entry?: string | null;
  onPick: (model: string) => void;
}) {
  const t = useT();
  const [models, setModels] = useState<string[] | null>(null),
    [open, setOpen] = useState(false),
    [query, setQuery] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const list = useRef<HTMLUListElement>(null),
    field = useRef<HTMLInputElement>(null);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (models || []).filter((m) => m.toLowerCase().includes(q));
  }, [models, query]);
  const listId = `${idPrefix}-model-list`;
  async function load() {
    setBusy(true);
    setError("");
    try {
      const body = { provider: { kind: provider.kind, baseUrl: provider.baseUrl }, ...(apiKey !== undefined ? { apiKey } : entry === null ? { apiKey: null } : {}), ...(entry ? { entry } : {}) };
      setModels((await api<{ models: string[] }>(url, body)).models);
      setQuery("");
      setOpen(true);
    } catch (e) {
      setOpen(false);
      setError(t("Modelle konnten nicht abgerufen werden: ", "Could not fetch the models: ") + (e as Error).message);
    } finally {
      setBusy(false);
    }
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
    <div className="ai-model-field">
      <div className="ai-model-row">
        <input ref={field} id={`${idPrefix}-model`} list={`${idPrefix}-models`} maxLength={200} value={provider.model} onChange={(e) => onPick(e.target.value)} />
        <button type="button" className="button compact" disabled={busy} aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => void load()}>
          {busy ? t("Wird abgerufen …", "Fetching …") : t("Modelle abrufen", "Fetch models")}
        </button>
      </div>
      <datalist id={`${idPrefix}-models`}>
        {models?.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {open && models && (
        <div className="ai-model-picker">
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
          <span role="status" className="ai-test-result">
            {models.length === 0
              ? t("Der Anbieter nennt keine Modelle.", "The provider lists no models.")
              : shown.length === models.length
                ? t(`${models.length} Modelle`, `${models.length} models`)
                : t(`${shown.length} von ${models.length} Modellen`, `${shown.length} of ${models.length} models`)}
          </span>
          {shown.length > 0 && (
            <ul ref={list} id={listId} role="listbox" aria-label={t("Modelle des Anbieters", "The provider's models")} className="ai-model-list">
              {shown.map((m, i) => (
                <li
                  key={m}
                  role="option"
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
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
