"use client";
// Administration → Erweiterungen & Domains → Bildbibliothek (#831,
// lib/image-library.ts): the switch and the Pexels API key. The key is
// stored sealed and never comes back – only where it comes from and its
// last characters.
import { useState, type FormEvent } from "react";
import { useT } from "../../i18n";
import { SaveState, SettingGroup, SettingRow, StatusBadge, useSaveState } from "../../settings-ui";
import { useAdmin, type AdminData } from "../admin-context";
import { FixLink, InstanceSwitch, useDocs } from "./parts";

export function ImageLibrarySettings({ view }: { view: NonNullable<AdminData["imageLibrary"]> }) {
  const t = useT();
  const docs = useDocs();
  const { mutate, load } = useAdmin();
  const [key, setKey] = useState("");
  const [status, run] = useSaveState();
  const send = (apiKey: string | null) =>
    run(async () => {
      await mutate({ action: "admin.imageLibrary", apiKey });
      setKey("");
      await load();
    });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (key.trim()) void send(key.trim());
  };
  return (
    <SettingGroup
      id="image-library"
      title={t("Bildbibliothek", "Image library")}
      description={t(
        "Fotos von Pexels als Cover für Seiten und Einträge: suchen, zufällig wählen, in den Arbeitsbereich übernehmen. Nur der Server spricht mit Pexels (api.pexels.com, images.pexels.com); ein gewähltes Foto wird wie ein Upload gespeichert.",
        "Photos from Pexels as covers for pages and records: search, pick at random, take them into the workspace. Only the server talks to Pexels (api.pexels.com, images.pexels.com); a chosen photo is stored like an upload.",
      )}
    >
      <InstanceSwitch
        field="imageLibrary"
        label={t("Bildbibliothek im Cover-Dialog", "Image library in the cover dialog")}
        description={t(
          "Ausgeschaltet oder ohne API-Schlüssel gibt es den Reiter nicht, und der Server fragt Pexels nie an.",
          "When off or without an API key, the tab is not there and the server never contacts Pexels.",
        )}
      />
      <SettingRow
        label={t("Pexels-API-Schlüssel", "Pexels API key")}
        description={
          view.unreadable
            ? t("Der gespeicherte Schlüssel wurde mit einem anderen Schlüssel verschlüsselt (z. B. nach einer Wiederherstellung). Bitte neu eingeben.", "The stored key was encrypted with another key (e.g. after a restore). Please enter it again.")
            : view.source === "stored"
              ? t(`Gespeichert (…${view.hint}), verschlüsselt.`, `Stored (…${view.hint}), encrypted.`)
              : view.source === "env"
                ? t("Aus PEXELS_API_KEY – ein hier gespeicherter Schlüssel hat Vorrang.", "From PEXELS_API_KEY – a key saved here takes precedence.")
                : t("Kostenlos unter pexels.com/api. Ohne Schlüssel bleibt die Bildbibliothek aus.", "Free at pexels.com/api. Without a key the image library stays off.")
        }
      >
        <StatusBadge tone={view.unreadable ? "error" : view.source ? "ok" : "off"}>
          {view.unreadable ? t("Nicht lesbar", "Not readable") : view.source ? t("Eingerichtet", "Set up") : t("Kein Schlüssel", "No key")}
        </StatusBadge>
      </SettingRow>
      <form method="post" action="/api/auth/no-script" className="messenger-form" onSubmit={submit} aria-label={t("Pexels-API-Schlüssel", "Pexels API key")}>
        <label>
          {view.source === "stored" ? t("Neuer Schlüssel", "New key") : t("Schlüssel", "Key")}
          <input type="password" autoComplete="off" spellCheck={false} maxLength={200} value={key} onChange={(e) => setKey(e.target.value)} />
        </label>
        <div className="messenger-actions">
          <SaveState status={status} />
          <button className="button primary" disabled={status.state === "saving" || !key.trim()}>
            {t("Speichern", "Save")}
          </button>
          {view.source === "stored" && (
            <button type="button" className="button" disabled={status.state === "saving"} onClick={() => void send(null)}>
              {t("Schlüssel entfernen", "Remove key")}
            </button>
          )}
        </div>
      </form>
      <SettingRow label={t("So funktioniert die Bildbibliothek", "How the image library works")} description={t("Schlüssel, Namensnennung und Datenschutz.", "Key, attribution and privacy.")}>
        <FixLink href={docs("configuration-integrations", "bildbibliothek-pexels", "image-library-pexels")}>{t("Anleitung", "Guide")}</FixLink>
      </SettingRow>
    </SettingGroup>
  );
}
