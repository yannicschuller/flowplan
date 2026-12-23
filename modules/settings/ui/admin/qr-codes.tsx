"use client";
// QR codes with a title and a text: of a display's playlist (#1473) and of a
// meeting room (#1472, the guest Wi-Fi beside its bookings).
import { useId } from "react";
import { Plus, Trash } from "@phosphor-icons/react";
import { QR_MAX_BYTES, qrBytes, qrFits } from "@/modules/shared/qr";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingsBlock, SettingsRow } from "@/modules/settings-kit/ui/settings-dialog";
import "@/modules/settings/ui/displays.css";

export type QrCode = { title: string; text: string; qr: string };
export const EMPTY_QR: QrCode = { title: "", text: "", qr: "" };
export const MAX_QR_CODES = 6;
export const qrReady = (code: QrCode) => !!code.title.trim() && !!code.qr.trim() && qrFits(code.qr.trim());

export function QrCodes({ codes, onChange, min = 1 }: { codes: QrCode[]; onChange: (codes: QrCode[]) => void; min?: number }) {
  const t = useT();
  const id = useId();
  return (
    <>
      {codes.map((code, i) => {
        const set = (patch: Partial<QrCode>) => onChange(codes.map((c, j) => (j === i ? { ...c, ...patch } : c)));
        const fits = qrFits(code.qr.trim());
        return (
          <div key={i} className="display-qr">
            <SettingsRow label={t("Titel", "Title")} htmlFor={`${id}-${i}-title`}>
              <input id={`${id}-${i}-title`} placeholder={t("z. B. Gäste-WLAN", "e.g. guest Wi-Fi")} maxLength={80} value={code.title} onChange={(e) => set({ title: e.target.value })} />
            </SettingsRow>
            <SettingsRow label={t("Text", "Text")} htmlFor={`${id}-${i}-text`}>
              <input id={`${id}-${i}-text`} placeholder={t("Optional", "Optional")} maxLength={200} value={code.text} onChange={(e) => set({ text: e.target.value })} />
            </SettingsRow>
            <SettingsRow
              label={t("Inhalt des QR-Codes", "Content of the QR code")}
              htmlFor={`${id}-${i}-qr`}
              wide
              hint={
                !fits && (
                  <span role="alert" className="display-error">
                    {t(`Zu lang für einen QR-Code: ${qrBytes(code.qr.trim())} Zeichen, höchstens ${QR_MAX_BYTES}.`, `Too long for a QR code: ${qrBytes(code.qr.trim())} characters, at most ${QR_MAX_BYTES}.`)}
                  </span>
                )
              }
            >
              <input id={`${id}-${i}-qr`} placeholder="https://" maxLength={1000} aria-invalid={!fits || undefined} value={code.qr} onChange={(e) => set({ qr: e.target.value })} />
            </SettingsRow>
            {codes.length > min && (
              <button type="button" className="text-button display-add" onClick={() => onChange(codes.filter((_, j) => j !== i))}>
                <Trash size={16} aria-hidden />
                {t("Code entfernen", "Remove code")}
              </button>
            )}
          </div>
        );
      })}
      {codes.length < MAX_QR_CODES && (
        <SettingsBlock>
          <button type="button" className="text-button display-add" onClick={() => onChange([...codes, EMPTY_QR])}>
            <Plus size={16} aria-hidden />
            {codes.length ? t("Weiterer Code", "Another code") : t("QR-Code hinzufügen", "Add a QR code")}
          </button>
        </SettingsBlock>
      )}
    </>
  );
}
