"use client";
// A booking page on one's own website (#1657, modules/appointments/embed.ts):
// the websites that may show it, and the code to put there. A frame, no
// script; without a website in the list browsers refuse to show it.
import { useId, useState } from "react";
import { Code } from "@phosphor-icons/react";
import { EMBED_HEIGHT, embedCode, websiteOrigin, type EmbedLook } from "@/modules/appointments/embed";
import type { OwnType } from "@/modules/appointments/manage";
import { APPOINTMENT_LIMITS } from "@/modules/appointments/shared";
import { copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { SettingGroup, SettingRow, SwitchRow } from "@/modules/settings-kit/ui/settings-ui";
import { NumberField, SaveState, useSaveState } from "@/modules/ui/ui/form-primitives";
import { showToast } from "@/modules/ui/ui/toast";
import { api, Modal } from "@/modules/ui/ui/ui";
import { Button } from "@/modules/ui/ui/ui-kit";
import { FIELD, FIELD_INPUT, FIELD_LABEL, FIELD_LINE, PROBLEM, ROW, ROW_ACTIONS, ROW_BUTTON, ROW_TEXT, ROWS, SETTING_BLOCK } from "./styles";

const THEMES = ["auto", "light", "dark"] as const satisfies EmbedLook["theme"][];

type Data = { base: string; page: { slug: string; title: string; enabled: boolean; websites: string[] }; types: OwnType[] };
export function EmbedSettings({ data, workspaceId, team, onSaved }: { data: Data; workspaceId: string; team?: string; onSaved: () => Promise<void> }) {
  const t = useT();
  const id = useId();
  const [text, setText] = useState("");
  const [wrong, setWrong] = useState(false);
  const [open, setOpen] = useState(false);
  const [status, run] = useSaveState();
  const saving = status.state === "saving";
  const list = data.page.websites;
  const save = (websites: string[]) =>
    run(async () => {
      await api("/api/command", { ...(team ? { action: "appointments.team", teamId: team } : { action: "appointments.page", workspaceId }), websites });
      await onSaved();
      return true;
    });
  return (
    <SettingGroup
      id="appointment-websites"
      title={t("Auf deiner Website", "On your website")}
      description={t("Diese Websites dürfen die Buchungsseite in sich zeigen. Alle anderen nicht, und ohne Eintrag gar keine. Einmal-Links und die Links aus den E-Mails lassen sich nie einbetten.", "These websites may show the booking page inside themselves. No others may, and without an entry none at all. One-time links and the links from the e-mails can never be embedded.")}
      actions={<SaveState status={status} />}
    >
      {list.length > 0 && (
        <ul className={ROWS}>
          {list.map((site) => (
            <li key={site} className={ROW}>
              <span className={ROW_TEXT}>{site}</span>
              <span className={ROW_ACTIONS}>
                <Button variant="ghost" size="sm" className={ROW_BUTTON} disabled={saving} aria-label={t(`Entfernen: ${site}`, `Remove: ${site}`)} onClick={() => save(list.filter((x) => x !== site))}>
                  {t("Entfernen", "Remove")}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {list.length < APPOINTMENT_LIMITS.websites && (
        <form
          className={`${SETTING_BLOCK} ${FIELD_LINE}`}
          onSubmit={async (e) => {
            e.preventDefault();
            const site = websiteOrigin(text);
            setWrong(!site);
            if (site && (await save([...new Set([...list, site])]))) setText("");
          }}
        >
          <div className={FIELD}>
            <label className={FIELD_LABEL} htmlFor={`${id}-site`}>{t("Adresse der Website", "Address of the website")}</label>
            <input id={`${id}-site`} className={FIELD_INPUT} required maxLength={300} inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://www.example.com" aria-invalid={wrong} aria-describedby={wrong ? `${id}-wrong` : undefined} value={text} onChange={(e) => { setText(e.target.value); setWrong(false); }} />
            {wrong && (
              <small id={`${id}-wrong`} role="alert" className={PROBLEM}>
                {t("Nur die Adresse der Website, mit https:// und ohne Pfad. Mit und ohne www sind zwei Websites.", "Only the website’s address, with https:// and without a path. With and without www are two websites.")}
              </small>
            )}
          </div>
          <button type="submit" className="button h-11 justify-self-start" disabled={saving}>
            {t("Erlauben", "Allow")}
          </button>
        </form>
      )}
      {list.length > 0 && (
        <SettingRow label={t("Code zum Einbetten", "Code to embed")} description={data.page.enabled ? t("Ein Rahmen ohne Skript und ohne Cookies.", "A frame without a script and without cookies.") : t("Schalte zuerst die Buchungsseite ein.", "Switch the booking page on first.")}>
          <button type="button" className="button" disabled={!data.page.enabled} onClick={() => setOpen(true)}>
            <Code size={16} aria-hidden /> {t("Code anzeigen", "Show code")}
          </button>
        </SettingRow>
      )}
      {open && <EmbedDialog data={data} onClose={() => setOpen(false)} />}
    </SettingGroup>
  );
}

function EmbedDialog({ data, onClose }: { data: Data; onClose: () => void }) {
  const t = useT();
  const id = useId();
  const [type, setType] = useState("");
  const [theme, setTheme] = useState<EmbedLook["theme"]>("auto");
  const [clear, setClear] = useState(false);
  const [height, setHeight] = useState<number>(EMBED_HEIGHT.default);
  // A type that is only there by a one-time link has no address to embed.
  const types = data.types.filter((x) => x.enabled === true);
  const one = types.find((x) => x.slug === type);
  const code = embedCode(`${data.base}${data.page.slug}`, one?.name ?? (data.page.title || t("Termin buchen", "Book appointment")), { type: one?.slug ?? null, theme, clear, height });
  return (
    <Modal open title={t("Auf deiner Website einbetten", "Embed on your website")} onClose={onClose}>
      <div className="[&_.setting-row]:px-0 [&_.setting-row:first-child]:border-t-0">
        <SettingRow id={`${id}-what`} label={t("Was", "What")}>
          <Select id={`${id}-what`} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">{t("Die ganze Buchungsseite", "The whole booking page")}</option>
            {types.map((x) => (
              <option key={x.id} value={x.slug}>
                {x.name}
              </option>
            ))}
          </Select>
        </SettingRow>
        <SettingRow id={`${id}-theme`} label={t("Farben", "Colours")}>
          <Select id={`${id}-theme`} value={theme} onChange={(e) => setTheme(THEMES.find((x) => x === e.target.value) ?? "auto")}>
            <option value="auto">{t("Wie das Gerät", "As the device")}</option>
            <option value="light">{t("Hell", "Light")}</option>
            <option value="dark">{t("Dunkel", "Dark")}</option>
          </Select>
        </SettingRow>
        <SwitchRow label={t("Ohne eigenen Hintergrund", "Without its own background")} description={t("Der Hintergrund deiner Website scheint durch. Wähle dazu helle oder dunkle Farben passend zu ihr.", "Your website’s background shows through. Choose light or dark colours to match it.")} checked={clear} onChange={setClear} />
        <SettingRow id={`${id}-height`} label={t("Höhe", "Height")} description={t("Was nicht hineinpasst, lässt sich im Rahmen scrollen.", "What does not fit can be scrolled inside the frame.")}>
          <NumberField id={`${id}-height`} label={t("Höhe", "Height")} unit="px" min={EMBED_HEIGHT.min} max={EMBED_HEIGHT.max} required value={height} onChange={(n) => n !== null && setHeight(n)} />
        </SettingRow>
      </div>
      <div className={`${FIELD} my-4`}>
        <label className={FIELD_LABEL} htmlFor={`${id}-code`}>{t("Füge das in den HTML-Code deiner Website ein", "Put this into the HTML code of your website")}</label>
        <textarea id={`${id}-code`} className="w-full text-sm wrap-anywhere [font-family:var(--font-mono)]" readOnly rows={5} spellCheck={false} value={code} onFocus={(e) => e.target.select()} />
      </div>
      <div className="modal-actions">
        <button type="button" className="button" onClick={onClose}>
          {t("Schließen", "Close")}
        </button>
        <button type="button" className="button primary" onClick={async () => {
            if (await copyToClipboard(code)) showToast({ text: t("Code kopiert.", "Code copied.") });
          }}>
          {t("Code kopieren", "Copy code")}
        </button>
      </div>
    </Modal>
  );
}
