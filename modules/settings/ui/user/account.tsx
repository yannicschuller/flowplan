"use client";
// Settings → Konto & Sicherheit, as cards: Profil, Anmeldung (password,
// passkeys), Ende-zu-Ende-Verschlüsselung, Notfallzugriff (trusted
// contacts, #281), Nachricht bei Inaktivität (#282), a line pointing to
// Speicher & KI (one's limits), Konto (two-factor, signed-in devices and
// signing out, #1374) and – at the end, apart – the danger zone (reset
// encryption keys, delete the account).
import { useRef, useState } from "react";
import { SignOut, Trash, UploadSimple } from "@phosphor-icons/react";
import { idempotencyHeaders } from "@/modules/platform/idempotency-key";
import { serverMessage } from "@/modules/i18n/server-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { ApiError, Avatar, reportError } from "@/modules/ui/ui/ui";
import { DangerZone, SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { StatusBadge } from "@/modules/ui/ui/form-primitives";
import { EmailChangeRow, PasskeysRow, PasswordRow, ProfileNameRow } from "@/modules/auth/ui/account-security";
import { TwoFactorSettings } from "@/modules/auth/ui/two-factor";
import { DeleteOwnAccount } from "@/modules/auth/ui/delete-own-account";
import { MySessions } from "@/modules/auth/ui/my-sessions";
import { AppUnlocksRow } from "@/modules/auth/ui/app-unlocks";
import { WatchDevicesRow } from "@/modules/mobile/ui/watch-devices";
import { signOutHere } from "@/modules/auth/ui/sign-out";
import dynamic from "@/modules/ui/ui/lazy-view";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { SignInMethods } from "@/modules/auth/ui/sign-in-methods";
import { settingsError, useUserSettings } from "../user-context";
import { UsageMovedNote } from "./usage";

// The cards below the fold – encryption, emergency access, the inactivity
// message – load with their own chunks once the page shows: the section's
// first chunk no longer carries their code (the encryption's crypto, the
// export of encrypted pages). The shell's anchor scroll waits for them
// (modules/settings/ui/shell.tsx).
const E2eeKeySettings = dynamic(() => loadView(() => import("@/modules/auth/ui/e2ee").then((m) => ({ default: m.E2eeKeySettings }))), { ssr: false });
const E2eeResetRow = dynamic(() => loadView(() => import("@/modules/auth/ui/e2ee").then((m) => ({ default: m.E2eeResetRow }))), { ssr: false });
const EmergencyAccessSettings = dynamic(() => loadView(() => import("@/modules/auth/ui/emergency-access").then((m) => ({ default: m.EmergencyAccessSettings }))), { ssr: false });
const DeadManSwitchSettings = dynamic(() => loadView(() => import("@/modules/auth/ui/dead-man-switch").then((m) => ({ default: m.DeadManSwitchSettings }))), { ssr: false });

// One's own profile picture (#559), for local accounts: sent as the raw
// body to /api/avatars (the server checks the type by its content, at most
// 2 MB). The reloaded boot carries the new version, so the picture's URL
// changes and every Avatar shows it.
function ProfilePictureActions({ hasPicture, onChanged, onError }: { hasPicture: boolean; onChanged: () => Promise<void>; onError: (message: string) => void }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const send = async (init: { method: "DELETE" } | { method: "POST"; body: File }) => {
    setBusy(init.method === "DELETE" ? "remove" : "upload");
    try {
      const response = await fetch("/api/avatars", { ...init, headers: { ...idempotencyHeaders(), ...(init.method === "POST" && { "Content-Type": "application/octet-stream" }) } });
      if (!response.ok) {
        const body = await response.json();
        throw new ApiError(serverMessage(body?.error) || t("Das hat nicht geklappt.", "That did not work."), response.status);
      }
      await onChanged();
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  };
  const fail = (cause: unknown) => onError(settingsError(cause));
  return (
    <span className="account-picture-actions flex flex-wrap gap-fixed-6 mt-fixed-6">
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) send({ method: "POST", body: file }).catch(fail);
        }}
      />
      <button type="button" className="button compact" disabled={!!busy} onClick={() => input.current?.click()}>
        <UploadSimple size={14} aria-hidden /> {busy === "upload" ? t("Wird hochgeladen …", "Uploading …") : t("Bild hochladen …", "Upload picture …")}
      </button>
      {hasPicture && (
        <button type="button" className="button compact" disabled={!!busy} onClick={() => { send({ method: "DELETE" }).catch(fail); }}>
          <Trash size={14} aria-hidden /> {t("Bild entfernen", "Remove picture")}
        </button>
      )}
    </span>
  );
}

export default function AccountSection() {
  const t = useT();
  const { boot, onRefresh, onError } = useUserSettings();
  const local = !!boot.localAccount;
  // A local account whose password was removed (SSO only, #101) changes none.
  const password = local && boot.hasPassword !== false;
  const demo = !!boot.user.demo;
  // LDAP accounts sign in with a password: the authenticator app applies to them too.
  const twoFactor = local || !!boot.ldapAccount;
  return (
    <>
      <SettingGroup id="profile" title={t("Profil", "Profile")} description={t("So sehen dich andere in Kommentaren, Erwähnungen und der Mitgliederliste.", "How others see you in comments, mentions and the member list.")}>
        <div className="setting-row account-identity">
          <Avatar name={boot.user.name} userId={boot.user.id} />
          <span className="account-identity-text display-grid gap-fixed-2 min-w-[0]">
            <strong>{boot.user.name}</strong>
            <small>{boot.user.email}</small>
            {local ? (
              <ProfilePictureActions hasPicture={!!boot.user.avatar} onChanged={onRefresh} onError={onError} />
            ) : (
              !boot.ldapAccount && (
                <small className="account-picture-hint">
                  {t("Dein Profilbild kommt von deinem Identitätsanbieter und wird bei jeder Anmeldung aktualisiert.", "Your profile picture comes from your identity provider and is updated at each sign-in.")}
                </small>
              )
            )}
          </span>
          <StatusBadge tone="info">{local ? (boot.ssoLinked ? t("E-Mail-Konto · SSO", "E-mail account · SSO") : t("E-Mail-Konto", "E-mail account")) : boot.ldapAccount ? "LDAP" : "SSO"}</StatusBadge>
        </div>
        {local ? (
          <>
            <ProfileNameRow name={boot.user.name} onRenamed={onRefresh} />
            {!demo && <EmailChangeRow />}
          </>
        ) : (
          <SettingRow label={t("Name und E-Mail", "Name and e-mail")} description={t("Werden von deinem Identitätsanbieter übernommen und lassen sich nur dort ändern.", "Come from your identity provider and can only be changed there.")}>
            {null}
          </SettingRow>
        )}
      </SettingGroup>

      {!demo && <SignInMethods onChanged={onRefresh} />}

      {(password || local) && (
        <SettingGroup id="signin" title={t("Anmeldung & Sicherheit", "Sign-in & security")} description={t("Dein Passwort und deine Passkeys.", "Your password and your passkeys.")}>
          {password && <PasswordRow />}
          {local && <PasskeysRow />}
          {/* Face ID in the iPhone, iPad and Android app (modules/auth/app-unlock.ts). */}
          {!demo && <AppUnlocksRow />}
        </SettingGroup>
      )}

      {!demo && <E2eeKeySettings userId={boot.user.id} onError={onError} />}

      {!demo && <EmergencyAccessSettings userId={boot.user.id} onError={onError} />}

      {!demo && <DeadManSwitchSettings onError={onError} />}

      {/* "Deine Grenzen" moved to Speicher & KI (0.11.3). */}
      <UsageMovedNote />

      {/* The account's actions (#1374): the second factor, the devices one
          is signed in on and signing out here – just above the danger zone
          and apart from it. */}
      <SettingGroup id="account-actions" title={t("Konto", "Account actions")} description={t("Zweiter Faktor, angemeldete Geräte und Abmelden.", "Second factor, signed-in devices and signing out.")}>
        {twoFactor && <TwoFactorSettings row />}
        {!demo && <MySessions onError={onError} />}
        {/* The Apple Watch and its quick actions (#1471). */}
        {!demo && <WatchDevicesRow />}
        {!demo && !(password || local) && <AppUnlocksRow />}
        <SettingRow anchor="sign-out" label={t("Abmelden", "Sign out")} description={t("Beendet deine Sitzung auf diesem Gerät.", "Ends your session on this device.")}>
          <button type="button" className="button account-sign-out" onClick={() => { signOutHere().catch(reportError); }}>
            <SignOut size={15} aria-hidden /> {t("Abmelden", "Sign out")}
          </button>
        </SettingRow>
      </SettingGroup>

      {!demo && (
        <DangerZone id="danger" description={t("Was du hier tust, lässt sich nicht rückgängig machen.", "What you do here cannot be undone.")}>
          <E2eeResetRow onError={onError} />
          <SettingRow
            anchor="delete-account"
            label={t("Konto löschen", "Delete account")}
            description={t("Löscht dein Konto und deine persönlichen Daten. Vorher siehst du, was mit deinen Arbeitsbereichen passiert.", "Deletes your account and your personal data. You see first what happens to your workspaces.")}
          >
            <DeleteOwnAccount />
          </SettingRow>
        </DangerZone>
      )}
    </>
  );
}
