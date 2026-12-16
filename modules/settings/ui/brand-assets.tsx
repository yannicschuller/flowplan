"use client";
// One picture of a branding (#1127, modules/publishing/branding.ts) in the settings: its
// preview, "Hochladen" and "Entfernen". Used by the workspace's appearance
// (logo, icon) and the administration's branding (instance and domain
// profiles: logo, icon, sign-in background). The upload goes to
// POST /api/branding/upload; the server checks the type by the bytes,
// cleans SVGs and draws the icon sizes.
import { storedObject } from "@/modules/shared/stored-object";
import { z } from "zod";
import { useRef, useState } from "react";
import { Trash, UploadSimple } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { idempotencyHeaders } from "@/modules/platform/idempotency-key";

export type BrandSlot = "logo" | "icon" | "background";
const ACCEPT = {
  logo: ".svg,.png,.webp,image/svg+xml,image/png,image/webp",
  icon: ".svg,.png,.webp,image/svg+xml,image/png,image/webp",
  background: ".png,.webp,.jpg,.jpeg,image/png,image/webp,image/jpeg",
} satisfies Record<BrandSlot, string>;

// Sends one file; answers what the server answers (the branding's view).
export async function uploadBrandFile(target: { workspaceId: string } | { brandingId: string }, slot: BrandSlot, file: File, failed: string) {
  const form = new FormData();
  if ("workspaceId" in target) form.append("workspaceId", target.workspaceId);
  else form.append("brandingId", target.brandingId);
  form.append("slot", slot);
  form.append("file", file);
  const response = await fetch("/api/branding/upload", { method: "POST", body: form, headers: idempotencyHeaders() });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(z.object({ error: z.string() }).safeParse(body).data?.error || failed);
  return storedObject.parse(body);
}

export function BrandAssetRow({
  slot,
  label,
  description,
  url,
  editable,
  onUpload,
  onRemove,
  anchor,
}: {
  slot: BrandSlot;
  label: string;
  description: string;
  url?: string;
  editable: boolean;
  onUpload: (file: File) => Promise<void>;
  onRemove: () => Promise<void>;
  anchor?: string;
}) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const run = async (step: () => Promise<void>) => {
    setBusy(true);
    try {
      await step();
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <SettingRow label={label} description={description} anchor={anchor} wide>
      <div className="brand-asset" data-slot={slot}>
        <span className="brand-asset-preview" data-empty={url ? undefined : ""}>
          {url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={label} />
          ) : (
            <span className="muted">{t("Standard", "Default")}</span>
          )}
        </span>
        {editable && (
          <span className="brand-asset-actions">
            <input
              ref={input}
              type="file"
              accept={ACCEPT[slot]}
              hidden
              aria-label={label}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) await run(() => onUpload(file));
              }}
            />
            <button type="button" className="button compact" disabled={busy} onClick={() => input.current?.click()}>
              <UploadSimple aria-hidden /> {busy ? t("Lädt hoch …", "Uploading …") : t("Hochladen", "Upload")}
            </button>
            {url && (
              <button
                type="button"
                className="button compact"
                disabled={busy}
                onClick={async () => {
                  await run(onRemove);
                }}
              >
                <Trash aria-hidden /> {t("Entfernen", "Remove")}
              </button>
            )}
          </span>
        )}
      </div>
    </SettingRow>
  );
}
