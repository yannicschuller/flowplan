"use client";
// Several saved AI providers (#1912, lib/ai/saved-providers.ts), in one's
// own AI settings and in Administration → KI: "Anbieter hinzufügen" beside
// the one there is, and from the second one on a list above the fields.
// Exactly one is active – the fields below are its – and "Verwenden" makes
// another one active; that one keeps its address, model and key.
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { useState, type ReactNode } from "react";
import { DotsThree, PencilSimple, Plugs, Plus, Trash } from "@phosphor-icons/react";
import { AI_DEFAULTS, AI_PROVIDER_NAMES, AI_PROVIDER_NAMES_EN } from "@/lib/ai/features";
import { blankProvider, ProviderFields, type KeyChange, type KeyInfo, type Provider } from "./ai-provider-fields";
import { confirmAsk, confirmDanger } from "./confirm-dialog";
import { useT } from "./i18n";
import { MenuContent } from "./menu-sheet";
import { DialogFooter } from "./settings-dialog";
import { SaveState, SettingRow, StatusBadge, useSaveState } from "./settings-ui";
import { api, Modal } from "./ui";
import { useChanged } from "./use-changed";

type Entry = { id: string; name: string; provider: Provider; key: KeyInfo; rev: string };
export type ProvidersView = { max: number; active: { id: string | null; name: string; rev: string }; others: Entry[] };
type T = ReturnType<typeof useT>;

const NAME_MAX = 80;
const kindName = (p: Provider, t: T) => t(AI_PROVIDER_NAMES[p.kind], AI_PROVIDER_NAMES_EN[p.kind]);
// Without a name of its own: the kind and the model.
export const providerName = (name: string, p: Provider, t: T) => name || [kindName(p, t), p.model].filter(Boolean).join(" · ");
const hostOf = (p: Provider) => {
  try {
    return new URL(p.baseUrl || AI_DEFAULTS[p.kind].baseUrl).host;
  } catch {
    return p.baseUrl;
  }
};

export function NameRow({ id, name, provider, onChange }: { id: string; name: string; provider: Provider; onChange: (name: string) => void }) {
  const t = useT();
  return (
    <SettingRow id={id} label={t("Name (optional)", "Name (optional)")}>
      <input id={id} maxLength={NAME_MAX} autoComplete="off" value={name} placeholder={providerName("", provider, t)} onChange={(e) => onChange(e.target.value)} />
    </SettingRow>
  );
}

// The "add" button for the card's header and the list for its rows.
export function useSavedProviders({
  view,
  active,
  scope,
  used = true,
  allowed = true,
  dirty,
  modelsUrl,
  question,
  onSaved,
  onError,
}: {
  view: ProvidersView | undefined;
  active: Provider | null;
  scope: "instance" | "user";
  // A person's: whether their AI really uses it (or the instance's).
  used?: boolean;
  // A person's: whether the administration allows own providers.
  allowed?: boolean;
  // Unsaved changes in the fields below: they come first.
  dirty: boolean;
  modelsUrl: string;
  // What to know before switching to a provider, if anything.
  question?: (target: Provider, name: string) => string | null;
  onSaved: () => Promise<unknown>;
  onError: (message: string) => void;
}): { add: ReactNode; list: ReactNode } {
  const t = useT();
  const [editing, setEditing] = useState<Entry | "new" | null>(null),
    [busy, setBusy] = useState(false);
  if (!view) return { add: null, list: null };
  const prefix = scope === "instance" ? "admin.aiProvider" : "ai.provider";
  const first = dirty ? t("Zuerst die Änderungen unten speichern oder verwerfen.", "Save or discard the changes below first.") : undefined;
  const full = view.others.length + (active ? 1 : 0) >= view.max;
  const run = async (action: "use" | "delete", entry: Entry) => {
    setBusy(true);
    try {
      await api("/api/command", { action: `${prefix}.${action}`, id: entry.id, rev: entry.rev });
      await onSaved();
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const add =
    allowed && (active || view.others.length > 0) ? (
      <button type="button" className="button compact" disabled={dirty || full} title={first ?? (full ? t(`Höchstens ${view.max} Anbieter.`, `At most ${view.max} providers.`) : undefined)} onClick={() => setEditing("new")}>
        <Plus size={14} aria-hidden /> {t("Anbieter hinzufügen", "Add provider")}
      </button>
    ) : null;
  // By name, so switching moves no row.
  const rows = [...(active ? [{ entry: null, name: view.active.name, provider: active }] : []), ...view.others.map((entry) => ({ entry, name: entry.name, provider: entry.provider }))]
    .map((row) => ({ ...row, label: providerName(row.name, row.provider, t) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const list = (
    <>
      {view.others.length > 0 && (
        <>
          <ul className="ws-list ai-providers" aria-label={t("Gespeicherte Anbieter", "Saved providers")}>
            {rows.map(({ entry, name, provider, label }) => (
              <li className="ws-item ws-item-inline" key={entry?.id ?? "active"} aria-current={entry ? undefined : "true"}>
                <span className="ws-item-icon" aria-hidden>
                  <Plugs size={18} />
                </span>
                <div className="ws-item-text">
                  <strong className="ws-break">{label}</strong>
                  <small>
                    {name && `${providerName("", provider, t)} · `}
                    {hostOf(provider)}
                    {entry?.key.unreadable && ` · ${t("Schlüssel nicht lesbar", "Key unreadable")}`}
                    {entry && !entry.key.stored && !entry.key.fromEnv && AI_DEFAULTS[provider.kind].keyRequired && ` · ${t("Schlüssel fehlt", "Key missing")}`}
                  </small>
                </div>
                <div className="ws-item-controls">
                  {!entry ? (
                    <StatusBadge tone={used ? "ok" : "info"}>{used ? t("Aktiv", "Active") : t("Ausgewählt", "Selected")}</StatusBadge>
                  ) : (
                    <>
                      {allowed && (
                        <button
                          type="button"
                          className="button compact"
                          aria-label={t(`${label} verwenden`, `Use ${label}`)}
                          disabled={busy || dirty}
                          title={first}
                          onClick={async () => {
                            const text = question?.(provider, label);
                            if (!text || (await confirmAsk(text, t("Verwenden", "Use")))) await run("use", entry);
                          }}
                        >
                          {t("Verwenden", "Use")}
                        </button>
                      )}
                      <Dropdown.Root modal={false}>
                        <Dropdown.Trigger className="icon-button" aria-label={t(`Aktionen für ${label}`, `Actions for ${label}`)} title={first} disabled={busy || dirty}>
                          <DotsThree size={18} weight="bold" />
                        </Dropdown.Trigger>
                        <Dropdown.Portal>
                          <MenuContent className="dropdown" align="end" sheetTitle={label}>
                            {allowed && (
                              <Dropdown.Item className="dropdown-item" onSelect={() => setEditing(entry)}>
                                <PencilSimple size={16} aria-hidden /> {t("Bearbeiten …", "Edit …")}
                              </Dropdown.Item>
                            )}
                            <Dropdown.Item
                              className="dropdown-item danger"
                              onSelect={async () => {
                                if (await confirmDanger(t(`Anbieter „${label}“ mit seinem Schlüssel löschen?`, `Delete the provider “${label}” with its key?`), t("Löschen", "Delete"))) await run("delete", entry);
                              }}
                            >
                              <Trash size={16} aria-hidden /> {t("Löschen …", "Delete …")}
                            </Dropdown.Item>
                          </MenuContent>
                        </Dropdown.Portal>
                      </Dropdown.Root>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {active && (
            <p className="muted ai-providers-note">
              {used
                ? t("Darunter bearbeitest du den aktiven Anbieter. Löschen lässt er sich, sobald du einen anderen verwendest.", "Below you edit the active provider. You can delete it once you use another one.")
                : t("Darunter bearbeitest du den ausgewählten Anbieter. Löschen lässt er sich, sobald du einen anderen verwendest.", "Below you edit the selected provider. You can delete it once you use another one.")}
            </p>
          )}
        </>
      )}
      {editing && (
        <ProviderDialog
          entry={editing === "new" ? null : editing}
          own={scope === "user"}
          modelsUrl={modelsUrl}
          onClose={() => setEditing(null)}
          onSave={async (body) => {
            await api("/api/command", { action: `${prefix}.save`, ...body });
            setEditing(null);
            await onSaved();
          }}
        />
      )}
    </>
  );
  return { add, list };
}

function ProviderDialog({ entry, own, modelsUrl, onClose, onSave }: { entry: Entry | null; own: boolean; modelsUrl: string; onClose: () => void; onSave: (body: Record<string, unknown>) => Promise<void> }) {
  const t = useT();
  const [name, setName] = useState(entry?.name ?? ""),
    [provider, setProvider] = useState<Provider>(entry?.provider ?? blankProvider("openai")),
    [keyChange, setKeyChange] = useState<KeyChange>({});
  const changed = useChanged([name, provider, keyChange]);
  const [status, run] = useSaveState();
  const saving = status.state === "saving";
  return (
    <Modal open dirty={changed && !saving} onClose={() => !saving && onClose()} title={entry ? t("Anbieter bearbeiten", "Edit provider") : t("Anbieter hinzufügen", "Add provider")} className="ws-sheet">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          // Not the form of the settings this dialog was opened from.
          e.stopPropagation();
          if (provider.model.trim() && !saving) void run(() => onSave({ ...(entry ? { id: entry.id, rev: entry.rev } : {}), name: name.trim(), provider, ...keyChange }));
        }}
      >
        <div className="setting-rows ai-provider-rows">
          <NameRow id="ai-saved-name" name={name} provider={provider} onChange={setName} />
          <ProviderFields
            idPrefix="ai-saved"
            value={provider}
            saved={entry?.provider ?? null}
            keyInfo={entry?.key ?? { stored: false, hint: "" }}
            keyChange={keyChange}
            onChange={setProvider}
            onKeyChange={setKeyChange}
            own={own}
            modelsUrl={modelsUrl}
            entry={entry?.id ?? null}
          />
        </div>
        <DialogFooter text={<SaveState status={status} errorOnly />}>
          <button type="button" className="button" onClick={onClose} disabled={saving}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="submit" className="button primary" disabled={saving || !provider.model.trim()}>
            {t("Speichern", "Save")}
          </button>
        </DialogFooter>
      </form>
    </Modal>
  );
}
