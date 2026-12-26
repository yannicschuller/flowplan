"use client";
// Administration → Erweiterungen & Domains → "Office-Dateien bearbeiten"
// (#1664, lib/office-server.ts): the address of the office server (Collabora
// Online or OnlyOffice), a connection test that reads what it can do, and
// what new files are made as. OFFICE_SERVER_URL in the environment wins; the
// address is then only shown.
import { useEffect, useId, useState } from "react";
import { useT } from "../../i18n";
import { SaveState, SettingGroup, SettingRow, useSaveState } from "../../settings-ui";
import { serverMessage } from "@/lib/server-message";
import { testOfficeServer } from "@/lib/office-client";
import type { OfficeCheck } from "@/lib/office-server";
import { useAdminData } from "../admin-context";
import { FixLink, InstanceSelect, InstanceSwitch, useDocs, useInstanceSettings } from "./parts";
import "@/app/office-edit.css";

const PRODUCTS = { collabora: "Collabora Online", onlyoffice: "OnlyOffice", other: "WOPI" } as const;

export function OfficeServerSettings() {
  const t = useT();
  const docs = useDocs();
  const id = useId();
  const { data } = useAdminData();
  const { settings, save } = useInstanceSettings();
  const [status, run] = useSaveState();
  const fixed = data?.officeServerFixed ?? null;
  const stored = fixed ?? settings?.officeServerUrl ?? "";
  const [draft, setDraft] = useState(stored);
  useEffect(() => setDraft(stored), [stored]);
  const [check, setCheck] = useState<{ busy?: boolean; found?: OfficeCheck; error?: string }>({});
  useEffect(() => setCheck({}), [draft]);
  const dirty = draft.trim() !== stored;
  async function test() {
    setCheck({ busy: true });
    try {
      setCheck({ found: await testOfficeServer(fixed === null ? draft.trim() : undefined) });
    } catch (e) {
      setCheck({ error: serverMessage(e instanceof Error ? e.message : String(e)) });
    }
  }
  const list = (extensions: string[]) => extensions.map((e) => `.${e}`).join(", ");
  const { found } = check;
  return (
    <SettingGroup
      id="office-server"
      title={t("Office-Dateien bearbeiten", "Editing office files")}
      description={t(
        "Word-, Excel- und PowerPoint-Dateien direkt in Flowplan bearbeiten, auch zu mehreren. Mit einem eigenen Office-Server (Collabora Online oder OnlyOffice) öffnet dieser die Dateien, auch OpenDocument und ältere Formate.",
        "Edit Word, Excel and PowerPoint files right in Flowplan, several people at once too. With an office server of your own (Collabora Online or OnlyOffice) that opens the files, OpenDocument and older formats too.",
      )}
    >
      <InstanceSwitch
        field="officeEditors"
        label={t("Flowplans eigene Editoren (Beta)", "Flowplan's own editors (beta)")}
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
        <div className="admin-text-setting multiline">
          <input id={id} type="url" inputMode="url" maxLength={500} placeholder="https://office.example.org" value={fixed === "" ? "off" : draft} disabled={fixed !== null} onChange={(e) => setDraft(e.target.value)} spellCheck={false} autoComplete="off" />
          <span className="admin-text-actions">
            {fixed !== "" && draft.trim() && (
              <button type="button" className="button" onClick={() => void test()} disabled={check.busy}>
                {check.busy ? t("Wird geprüft …", "Testing …") : t("Verbindung testen", "Test connection")}
              </button>
            )}
            {dirty && fixed === null && (
              <>
                <button type="button" className="button" onClick={() => setDraft(stored)} disabled={status.state === "saving"}>
                  {t("Verwerfen", "Discard")}
                </button>
                <button type="button" className="button primary" onClick={() => void run(() => save({ officeServerUrl: draft.trim() }))} disabled={status.state === "saving"}>
                  {t("Speichern", "Save")}
                </button>
              </>
            )}
            <SaveState status={status} />
          </span>
          {check.error && (
            <p className="office-server-check" role="alert">
              {check.error}
            </p>
          )}
          {found && (
            <div role="status">
              <p className="office-server-check">
                {t(`${PRODUCTS[found.product]} antwortet.`, `${PRODUCTS[found.product]} answers.`)}
                {found.edit.length > 0 && ` ${t(`Bearbeiten: ${list(found.edit)}.`, `Edits: ${list(found.edit)}.`)}`}
                {found.view.length > 0 && ` ${t(`Nur ansehen: ${list(found.view)}.`, `Shows only: ${list(found.view)}.`)}`}
              </p>
              <p className="office-server-check">
                {found.signed
                  ? t("Der Server signiert seine Anfragen, Flowplan prüft sie.", "The server signs its requests and Flowplan checks them.")
                  : t("Der Server signiert seine Anfragen nicht. Richte ein Schlüsselpaar ein, damit Flowplan sie prüfen kann.", "The server doesn't sign its requests. Set up a key pair so that Flowplan can check them.")}
              </p>
              <p className="office-server-check">{t(`Erlaube dort ${found.host} als WOPI-Host. Ob der Office-Server Flowplan erreicht, zeigt erst das Öffnen einer Datei.`, `Allow ${found.host} there as a WOPI host. Whether the office server reaches Flowplan only shows when a file is opened.`)}</p>
            </div>
          )}
        </div>
      </SettingRow>
      <InstanceSelect
        field="officeNewFormat"
        label={t("Format neuer Dateien", "Format of new files")}
        description={t("Als was Flowplan eine neue Office-Datei in einem Ordner anlegt.", "What Flowplan creates a new office file in a folder as.")}
        options={[
          { value: "ooxml", label: "Microsoft Office (.docx, .xlsx, .pptx)" },
          { value: "odf", label: "OpenDocument (.odt, .ods, .odp)" },
        ]}
      />
      <SettingRow label={t("Office-Server einrichten", "Set up an office server")} description={t("Beispiele für Collabora Online und OnlyOffice mit Docker Compose.", "Examples for Collabora Online and OnlyOffice with Docker Compose.")}>
        <FixLink href={docs("office-editing")}>{t("Anleitung", "Guide")}</FixLink>
      </SettingRow>
    </SettingGroup>
  );
}
