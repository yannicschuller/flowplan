"use client";
// Administration → Erweiterungen & Domains → "Nextcloud-Server" (#1274,
// modules/nextcloud/nextcloud.ts): the HTTPS addresses, one per line, whose public share
// links become Nextcloud embeds. Empty: no Nextcloud embeds. The server
// checks every line (HTTPS, no credentials, no internal address unless
// NEXTCLOUD_ALLOW_PRIVATE=true) and names the first it refuses.
import { useId, useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState, useSaveState } from "@/modules/ui/ui/form-primitives";
import { useInstanceSettings } from "./parts";

const listOf = (text: string) =>
  text
    .split(/[\n,]/)
    .map((line) => line.trim())
    .filter(Boolean);

export function NextcloudServers() {
  const t = useT();
  const id = useId();
  const { settings, save } = useInstanceSettings();
  const [status, run] = useSaveState();
  const stored = (settings?.nextcloudServers ?? []).join("\n");
  const [edit, setEdit] = useState<{ base: string; text: string } | null>(null);
  if (edit && edit.base !== stored) setEdit(null);
  const draft = edit?.text ?? stored;
  const dirty = listOf(draft).join("\n") !== stored;
  return (
    <SettingRow
      wide
      id={id}
      label={t("Nextcloud-Server", "Nextcloud servers")}
      description={
        <>
          {t(
            "Eine HTTPS-Adresse pro Zeile, etwa https://cloud.example.org oder https://example.org/nextcloud für eine Installation in einem Unterpfad. Öffentliche Freigabelinks dieser Server werden zu Einbettungen, die Flowplan erst beim Laden abruft. Leer: keine Nextcloud-Einbettungen. Interne Adressen nur mit",
            "One HTTPS address per line, e.g. https://cloud.example.org or https://example.org/nextcloud for an install under a subpath. Public share links of these servers become embeds that Flowplan fetches only when loaded. Empty: no Nextcloud embeds. Internal addresses only with",
          )}{" "}
          <code>NEXTCLOUD_ALLOW_PRIVATE=true</code>.
        </>
      }
    >
      <div className="admin-text-setting multiline flex-wrap items-center gap-fixed-8 w-full">
        <textarea id={id} readOnly={status.state === "saving"} rows={3} maxLength={6000} placeholder="https://cloud.example.org" value={draft} onChange={(e) => setEdit({ base: stored, text: e.target.value })} spellCheck={false} />
        {(dirty || status.state !== "idle") && (
          <span className="admin-text-actions flex flex-wrap items-center justify-end gap-fixed-8">
            {dirty && (
              <>
                <button type="button" className="button" onClick={() => setEdit(null)} disabled={status.state === "saving"}>
                  {t("Verwerfen", "Discard")}
                </button>
                <button type="button" className="button primary" onClick={() => run(() => save({ nextcloudServers: listOf(draft) }))} disabled={status.state === "saving"}>
                  {t("Speichern", "Save")}
                </button>
              </>
            )}
            <SaveState status={status} />
          </span>
        )}
      </div>
    </SettingRow>
  );
}
