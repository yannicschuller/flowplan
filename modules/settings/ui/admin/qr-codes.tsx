"use client";
// QR codes with a title and a text: of a display's playlist (#1473) and of a
// meeting room (#1472, the guest Wi-Fi beside its bookings).
import { Plus } from "@phosphor-icons/react";
import { QR_MAX_BYTES, qrBytes, qrFits } from "@/modules/shared/qr";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingsBlock } from "@/modules/settings-kit/ui/settings-dialog";
import "@/modules/settings/ui/displays.css";

export type QrCode = { title: string; text: string; qr: string };
export const EMPTY_QR: QrCode = { title: "", text: "", qr: "" };
export const MAX_QR_CODES = 6;
export const qrReady = (code: QrCode) => !!code.title.trim() && !!code.qr.trim() && qrFits(code.qr.trim());

export function QrCodes({ codes, onChange, min = 1 }: { codes: QrCode[]; onChange: (codes: QrCode[]) => void; min?: number }) {
  const t = useT();
  return (
    <>
      {codes.map((code, i) => {
        const set = (patch: Partial<QrCode>) => onChange(codes.map((c, j) => (j === i ? { ...c, ...patch } : c)));
        return (
          <SettingsBlock key={i} className="display-qr">
            <input aria-label={t("Titel", "Title")} placeholder={t("Titel, z. B. Gäste-WLAN", "Title, e.g. guest Wi-Fi")} maxLength={80} value={code.title} onChange={(e) => set({ title: e.target.value })} />
            <input aria-label={t("Text", "Text")} placeholder={t("Text darunter (optional)", "Text below it (optional)")} maxLength={200} value={code.text} onChange={(e) => set({ text: e.target.value })} />
            <input aria-label={t("Inhalt des QR-Codes", "Content of the QR code")} placeholder="https://" maxLength={1000} aria-invalid={!qrFits(code.qr.trim()) || undefined} value={code.qr} onChange={(e) => set({ qr: e.target.value })} />
            {!qrFits(code.qr.trim()) && (
              <span role="alert" className="error">
                {t(`Zu lang für einen QR-Code: ${qrBytes(code.qr.trim())} Zeichen, höchstens ${QR_MAX_BYTES}.`, `Too long for a QR code: ${qrBytes(code.qr.trim())} characters, at most ${QR_MAX_BYTES}.`)}
              </span>
            )}
            {codes.length > min && (
              <button type="button" className="text-button display-add" onClick={() => onChange(codes.filter((_, j) => j !== i))}>
                {t("Code entfernen", "Remove code")}
              </button>
            )}
          </SettingsBlock>
        );
      })}
      {codes.length < MAX_QR_CODES && (
        <SettingsBlock>
          <button type="button" className="button compact display-add" onClick={() => onChange([...codes, EMPTY_QR])}>
            <Plus size={16} aria-hidden />
            {codes.length ? t("Weiterer Code", "Another code") : t("QR-Code hinzufügen", "Add a QR code")}
          </button>
        </SettingsBlock>
      )}
    </>
  );
}
