"use client";
// The secret shown once after creating a token (or a webhook). Cut verbatim
// out of modules/auth/ui/integration-settings.tsx so the webhook settings of
// notifications and the instance move of the settings need not import the
// token settings of auth.
import { CopyButton } from "@/modules/ui/ui/confirm-button";
import { useT } from "@/modules/i18n/ui/i18n";

// The secret shown once after creating a token (or a webhook).
export function FreshSecret({ label, value }: { label: string; value: string }) {
  const t = useT();
  return (
    <div className="integration-secret" role="status">
      <strong>
        {label} {t("– nur jetzt sichtbar:", "– visible only now:")}
      </strong>
      <code>{value}</code>
      <CopyButton className="button" value={value} />
    </div>
  );
}
