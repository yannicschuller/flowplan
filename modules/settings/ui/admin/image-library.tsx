"use client";
// Administration → Erweiterungen & Domains → Bildbibliothek (#831, #1128,
// modules/files/image-library.ts): the switch, the provider (Pexels, Pixabay or
// Openverse – "Automatisch": Pexels while its key is set, else Openverse)
// and the keys for Pexels and Pixabay. Keys are stored sealed and never
// come back – only where they come from and their last characters.
import { useState, type FormEvent } from "react";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { confirmOf, SaveState, StatusBadge } from "@/modules/ui/ui/form-primitives";
import { useAdmin, type AdminData, type ImageLibraryKeyView } from "../admin-context";
import { FixLink, InstanceSelect, InstanceSwitch, useAdminSave, useAdminSaveButton, useDocs, useInstanceSettings } from "./parts";

type View = NonNullable<AdminData["imageLibrary"]>;
type Provider = "pexels" | "pixabay" | "openverse";
const usable = (key: ImageLibraryKeyView) => !!key.source && !key.unreadable;
// The provider in use for a choice (null: the chosen one has no key) – as
// modules/files/image-library.ts activeProvider decides, from the settings shown.
export function usedProvider(view: View, choice: View["choice"] | undefined): Provider | null {
  const chosen = choice || view.choice;
  if (chosen === "openverse") return "openverse";
  if (chosen === "pexels" || chosen === "pixabay") return usable(view.keys[chosen]) ? chosen : null;
  return usable(view.keys.pexels) ? "pexels" : "openverse";
}
const NAMES = { pexels: "Pexels", pixabay: "Pixabay", openverse: "Openverse" } satisfies Record<Provider, string>;

export function ImageLibrarySettings({ view }: { view: View }) {
  const t = useT();
  const docs = useDocs();
  const { settings } = useInstanceSettings();
  const used = usedProvider(view, settings?.imageLibraryProvider);
  return (
    <SettingGroup
      id="image-library"
      title={t("Bildbibliothek", "Image library")}
      description={t(
        "Freie Bilder als Cover für Seiten und Einträge: suchen, zufällig wählen, in den Arbeitsbereich übernehmen. Nur der Server spricht mit dem Anbieter; ein gewähltes Bild wird mit seiner Namensnennung wie ein Upload gespeichert.",
        "Free pictures as covers for pages and records: search, pick at random, take them into the workspace. Only the server talks to the provider; a chosen picture is stored like an upload, with its attribution.",
      )}
    >
      <InstanceSwitch
        field="imageLibrary"
        label={t("Bildbibliothek im Cover-Dialog", "Image library in the cover dialog")}
        description={t(
          "Ausgeschaltet – oder wenn dem gewählten Anbieter der Schlüssel fehlt – gibt es den Reiter nicht, und der Server fragt keinen Anbieter an.",
          "When off – or when the chosen provider lacks its key – the tab is not there and the server contacts no provider.",
        )}
      />
      <InstanceSelect
        field="imageLibraryProvider"
        label={t("Anbieter", "Provider")}
        description={
          used
            ? t(`Im Einsatz: ${NAMES[used]}.`, `In use: ${NAMES[used]}.`)
            : t("Dem gewählten Anbieter fehlt der API-Schlüssel – die Bildbibliothek ist aus.", "The chosen provider has no API key – the image library is off.")
        }
        options={[
          { value: "auto", label: t("Automatisch (Pexels mit Schlüssel, sonst Openverse)", "Automatic (Pexels with a key, else Openverse)") },
          { value: "openverse", label: t("Openverse – frei lizenzierte Werke, ohne Schlüssel", "Openverse – openly licensed works, no key") },
          { value: "pixabay", label: t("Pixabay – mit API-Schlüssel", "Pixabay – with an API key") },
          { value: "pexels", label: t("Pexels – mit API-Schlüssel", "Pexels – with an API key") },
        ]}
      />
      <SettingRow
        label="Openverse"
        description={
          view.openverseCredentials
            ? t(
                "Mit Zugangsdaten aus OPENVERSE_CLIENT_ID und OPENVERSE_CLIENT_SECRET (höhere Grenzen). Nur Werke unter CC0, Public Domain Mark, CC BY und CC BY-SA; Titel, Urheber und Lizenz stehen am Cover.",
                "With credentials from OPENVERSE_CLIENT_ID and OPENVERSE_CLIENT_SECRET (higher limits). Only works under CC0, Public Domain Mark, CC BY and CC BY-SA; title, creator and licence are shown on the cover.",
              )
            : t(
                "Ohne Schlüssel, mit Openverses Grenzen für anonyme Anfragen (höhere mit OPENVERSE_CLIENT_ID und OPENVERSE_CLIENT_SECRET). Nur Werke unter CC0, Public Domain Mark, CC BY und CC BY-SA; Titel, Urheber und Lizenz stehen am Cover.",
                "Without a key, within Openverse's limits for anonymous requests (higher ones with OPENVERSE_CLIENT_ID and OPENVERSE_CLIENT_SECRET). Only works under CC0, Public Domain Mark, CC BY and CC BY-SA; title, creator and licence are shown on the cover.",
              )
        }
      >
        <StatusBadge tone="ok">{view.openverseCredentials ? t("Mit Zugangsdaten", "With credentials") : t("Bereit", "Ready")}</StatusBadge>
      </SettingRow>
      <KeyForm provider="pexels" view={view.keys.pexels} />
      <KeyForm provider="pixabay" view={view.keys.pixabay} />
      <SettingRow label={t("So funktioniert die Bildbibliothek", "How the image library works")} description={t("Anbieter, Schlüssel, Namensnennung und Datenschutz.", "Providers, keys, attribution and privacy.")}>
        <FixLink href={docs("configuration-integrations", "bildbibliothek", "image-library")}>{t("Anleitung", "Guide")}</FixLink>
      </SettingRow>
    </SettingGroup>
  );
}

// The key of one provider: status, enter, replace, remove.
function KeyForm({ provider, view }: { provider: "pexels" | "pixabay"; view: ImageLibraryKeyView }) {
  const t = useT();
  const { mutate, load } = useAdmin();
  const [key, setKey] = useState("");
  const [status, runSave] = useAdminSaveButton(key.trim());
  const [removing, runRemove] = useAdminSave();
  const busy = status.state === "saving" || removing.state === "saving";
  const send = (apiKey: string | null) =>
    (apiKey === null ? runRemove : runSave)(async () => {
      await mutate({ action: "admin.imageLibrary", keyFor: provider, apiKey });
      setKey("");
      await load();
    });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (key.trim() && !busy) return send(key.trim());
  };
  const label = provider === "pexels" ? t("Pexels-API-Schlüssel", "Pexels API key") : t("Pixabay-API-Schlüssel", "Pixabay API key");
  const fromEnv =
    provider === "pexels"
      ? t("Aus PEXELS_API_KEY – ein hier gespeicherter Schlüssel hat Vorrang.", "From PEXELS_API_KEY – a key saved here takes precedence.")
      : t("Aus PIXABAY_API_KEY – ein hier gespeicherter Schlüssel hat Vorrang.", "From PIXABAY_API_KEY – a key saved here takes precedence.");
  const none =
    provider === "pexels"
      ? t("Pexels vergibt zurzeit keine neuen Schlüssel; ein vorhandener funktioniert weiter.", "Pexels is not issuing new keys at the moment; an existing one keeps working.")
      : t("Kostenlos mit einem Pixabay-Konto unter pixabay.com/api/docs.", "Free with a Pixabay account at pixabay.com/api/docs.");
  return (
    <>
      <SettingRow
        label={label}
        description={
          view.unreadable
            ? t("Der gespeicherte Schlüssel wurde mit einem anderen Schlüssel verschlüsselt (z. B. nach einer Wiederherstellung). Bitte neu eingeben.", "The stored key was encrypted with another key (e.g. after a restore). Please enter it again.")
            : view.source === "stored"
              ? t(`Gespeichert (…${view.hint}), verschlüsselt.`, `Stored (…${view.hint}), encrypted.`)
              : view.source === "env"
                ? fromEnv
                : none
        }
      >
        <StatusBadge tone={view.unreadable ? "error" : view.source ? "ok" : "off"}>
          {view.unreadable ? t("Nicht lesbar", "Not readable") : view.source ? t("Eingerichtet", "Set up") : t("Kein Schlüssel", "No key")}
        </StatusBadge>
      </SettingRow>
      <form method="post" action="/api/auth/no-script" className="messenger-form display-grid gap-fixed-12 p-[theme(--spacing-fixed-14)_theme(--spacing-fixed-22)_theme(--spacing-fixed-18)] [border-top:theme(--spacing-fixed-1)_solid_var(--border)]" onSubmit={submit} aria-label={label}>
        <label>
          {view.source === "stored" ? t("Neuer Schlüssel", "New key") : t("Schlüssel", "Key")}
          <input type="password" readOnly={busy} autoComplete="off" spellCheck={false} maxLength={200} value={key} onChange={(e) => setKey(e.target.value)} />
        </label>
        <div className="messenger-actions flex flex-wrap gap-fixed-8">
          <SaveState status={status} errorOnly />
          <SaveState status={removing} />
          <ConfirmButton type="submit" className="button primary" state={confirmOf(status)} done={t("Gespeichert", "Saved")} disabled={busy || !key.trim()}>
            {t("Speichern", "Save")}
          </ConfirmButton>
          {view.source === "stored" && (
            <button type="button" className="button" disabled={busy} onClick={() => send(null)}>
              {t("Schlüssel entfernen", "Remove key")}
            </button>
          )}
        </div>
      </form>
    </>
  );
}
