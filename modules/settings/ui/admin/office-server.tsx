"use client";
// Administration → Erweiterungen & Domains → "Office-Dateien bearbeiten"
// (#1664, modules/office/office-server.ts): the address of the office server (Collabora
// Online or OnlyOffice), a connection test that reads what it can do, and
// what new files are made as. OFFICE_SERVER_URL in the environment wins; the
// address is then only shown.
import { useId, useState } from "react";
import { ConfirmButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { SaveActions, useSaveButton } from "@/modules/ui/ui/form-primitives";
import { serverMessage } from "@/modules/i18n/server-message";
import { errorText } from "@/modules/platform/error-message";
import { testOfficeServer } from "@/modules/office/office-calls";
import type { OfficeCheck } from "@/modules/office/office-server";
import { useAdminData } from "../admin-context";
import { FixLink, InstanceSelect, InstanceSwitch, useDocs, useInstanceSettings, useSettingDraft } from "./parts";

const PRODUCTS = { collabora: "Collabora Online", onlyoffice: "OnlyOffice", other: "WOPI" } as const;

export function OfficeServerSettings() {
  const t = useT();
  const docs = useDocs();
  const id = useId();
  const { data } = useAdminData();
  const { settings, save } = useInstanceSettings();
  const [status, run] = useSaveButton();
  const fixed = data?.officeServerFixed ?? null;
  const stored = fixed ?? settings?.officeServerUrl ?? "";
  const [draft, setDraft] = useSettingDraft(stored);
  // What a test said holds for the address it asked.
  const [tested, setTested] = useState<{ address: string; busy?: boolean; found?: OfficeCheck; error?: string } | null>(null);
  const check = tested?.address === draft ? tested : null;
  const dirty = draft.trim() !== stored;
  async function test() {
    const address = draft;
    const settle = (result: { found: OfficeCheck } | { error: string }) => setTested((now) => (now?.address === address ? { address, ...result } : now));
    setTested({ address, busy: true });
    try {
      settle({ found: await testOfficeServer(fixed === null ? address.trim() : undefined) });
      return true;
    } catch (e) {
      settle({ error: serverMessage(errorText(e)) });
      return false;
    }
  }
  const list = (extensions: string[]) => extensions.map((e) => `.${e}`).join(", ");
  const found = check?.found;
  return (
    <SettingGroup
      id="office-server"
      title={t("Office-Dateien bearbeiten", "Editing office files")}
      description={t(
        "Word-, Excel- und PowerPoint-Dateien direkt in K-Note bearbeiten, auch zu mehreren. Mit einem eigenen Office-Server (Collabora Online oder OnlyOffice) öffnet dieser die Dateien, auch OpenDocument und ältere Formate.",
        "Edit Word, Excel and PowerPoint files right in K-Note, several people at once too. With an office server of your own (Collabora Online or OnlyOffice) that opens the files, OpenDocument and older formats too.",
      )}
    >
      <InstanceSwitch
        field="officeEditors"
        label={t("K-Notes eigene Editoren (Beta)", "K-Note's own editors (beta)")}
        description={t("Für .docx, .xlsx und .pptx, wo kein Office-Server eingetragen ist. Ausgeschaltet bleibt es bei der Vorschau.", "For .docx, .xlsx and .pptx where no office server is set. When off, there is only the preview.")}
      />
      <SettingRow
        wide
        id={id}
        label={t("Adresse des Office-Servers", "Address of the office server")}
        description={
          fixed !== null ? (
            <>
              {t("Festgelegt in", "Set in")} <code>OFFICE_SERVER_URL</code>.
            </>
          ) : (
            <>
              {t("So wie der Browser ihn erreicht, etwa https://office.example.org. Leer: ausgeschaltet. Interne Adressen nur mit", "As the browser reaches it, e.g. https://office.example.org. Empty: switched off. Internal addresses only with")} <code>OFFICE_ALLOW_PRIVATE=true</code>.
            </>
          )
        }
      >
        <div className="admin-text-setting multiline flex-wrap items-center gap-fixed-8 w-full">
          <input id={id} type="url" inputMode="url" maxLength={500} placeholder="https://office.example.org" value={fixed === "" ? "off" : draft} disabled={fixed !== null} onChange={(e) => setDraft(e.target.value)} spellCheck={false} autoComplete="off" />
          <span className="admin-text-actions flex flex-wrap items-center justify-end gap-fixed-8">
            {fixed !== "" && draft.trim() && (
              <ConfirmButton key={draft} className="button" onClick={test} disabled={check?.busy} done={t("Verbunden", "Connected")}>
                {t("Verbindung testen", "Test connection")}
              </ConfirmButton>
            )}
            {fixed === null && <SaveActions dirty={dirty} status={status} onDiscard={() => setDraft(stored)} onSave={() => run(() => save({ officeServerUrl: draft.trim() }))} />}
          </span>
          {check?.error && (
            <p className="m-0 text-md text-danger wrap-anywhere" role="alert">
              {check.error}
            </p>
          )}
          {found && (
            <div className="flex w-full flex-col gap-1 text-md text-secondary-text wrap-anywhere" role="status">
              <p className="m-0">
                {t(`${PRODUCTS[found.product]} antwortet.`, `${PRODUCTS[found.product]} answers.`)}
                {found.edit.length > 0 && ` ${t(`Bearbeiten: ${list(found.edit)}.`, `Edits: ${list(found.edit)}.`)}`}
                {found.view.length > 0 && ` ${t(`Nur ansehen: ${list(found.view)}.`, `Shows only: ${list(found.view)}.`)}`}
              </p>
              <p className="m-0">
                {found.signed
                  ? t("Der Server signiert seine Anfragen, K-Note prüft sie.", "The server signs its requests and K-Note checks them.")
                  : t("Der Server signiert seine Anfragen nicht. Richte ein Schlüsselpaar ein, damit K-Note sie prüfen kann.", "The server doesn't sign its requests. Set up a key pair so that K-Note can check them.")}
              </p>
              <p className="m-0">{t(`Erlaube dort ${found.host} als WOPI-Host. Ob der Office-Server K-Note erreicht, zeigt erst das Öffnen einer Datei.`, `Allow ${found.host} there as a WOPI host. Whether the office server reaches K-Note only shows when a file is opened.`)}</p>
            </div>
          )}
        </div>
      </SettingRow>
      <InstanceSelect
        field="officeNewFormat"
        label={t("Format neuer Dateien", "Format of new files")}
        description={t("Als was K-Note eine neue Office-Datei in einem Ordner anlegt.", "What K-Note creates a new office file in a folder as.")}
        options={[
          { value: "ooxml", label: "Microsoft Office (.docx, .xlsx, .pptx)" },
          { value: "odf", label: "OpenDocument (.odt, .ods, .odp)" },
        ]}
      />
      <SettingRow label={t("Office-Server einrichten", "Set up an office server")} description={t("Beispiele für Collabora Online und OnlyOffice mit Docker Compose.", "Examples for Collabora Online and OnlyOffice with Docker Compose.")}>
        <FixLink href={docs("office-server")}>{t("Anleitung", "Guide")}</FixLink>
      </SettingRow>
    </SettingGroup>
  );
}
