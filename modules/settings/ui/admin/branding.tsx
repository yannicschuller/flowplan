"use client";
// Administration → Name & Version → Branding (#1127, modules/publishing/branding.ts):
//   Instanz       the instance's own logo, app icon, sign-in background,
//                 app name, short name and sign-in accent (fallback:
//                 Flowplan's own)
//   Domain-Profile  a look of its own per host name the instance answers
//                 under (APP_URL, PUBLIC_PAGES_URL and APP_ALIASES –
//                 modules/instance/branding-hosts.ts): name, the same pictures and
//                 texts, and the workspace the app opens in on that host
// Branding never changes permissions or sign-in; "Mit Flowplan" stays on
// shared pages. Every change is in the audit log.
import { z } from "zod";
import { errorText } from "@/modules/platform/error-message";
import { useId, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { Globe, Plus, Trash } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { Select } from "@/modules/ui/ui/select";
import { SettingGroup, SettingRow } from "@/modules/settings-kit/ui/settings-ui";
import { EmptyState, SaveState, useSaveState } from "@/modules/ui/ui/form-primitives";
import { api } from "@/modules/ui/ui/ui";
import { useAdmin } from "../admin-context";
import { BrandAssetRow, uploadBrandFile, type BrandSlot } from "../brand-assets";
import type { JsonValue } from "@/modules/shared/json-value";

const settingsSchema = z.object({
  name: z.string().optional(), appName: z.string().optional(), shortName: z.string().optional(),
  accent: z.string().nullable().optional(), workspaceId: z.string().nullable().optional(),
});
const brandView = z.object({
  id: z.string(), host: z.string().nullable(), settings: settingsSchema,
  assets: z.record(z.string(), z.string()),
});
const adminBranding = z.object({
  instance: brandView, profiles: z.array(brandView),
  hosts: z.array(z.object({ host: z.string(), profile: z.string().nullable() })), unused: z.array(z.string()),
});
type Settings = z.infer<typeof settingsSchema>;
type View = z.infer<typeof brandView>;
type AdminBranding = z.infer<typeof adminBranding>;
type Command = Record<string, JsonValue | undefined>;
const loadBranding = () => api<AdminBranding>("/api/command", { action: "admin.branding" });

export default function BrandingSettings() {
  const t = useT();
  const { onError, data } = useAdmin();
  const [view, setView] = useState<AdminBranding | null>(null);
  const call = async (body: Command) => {
    try {
      setView(await api<AdminBranding>("/api/command", body));
      return true;
    } catch (e) {
      onError(errorText(e));
      return false;
    }
  };
  useAbortableTask(loadBranding, { onSuccess: setView, onError: (error) => onError(error.message) });
  if (!view) return null;
  const workspaces = (data?.workspaces ?? []).map((w) => ({ id: w.id, name: w.name }));
  return (
    <>
      <SettingGroup
        id="branding"
        title={t("Branding der Instanz", "Instance branding")}
        description={t(
          "Eigenes Logo, App-Symbol und Anmeldeseite statt Flowplans. Ohne eigene Bilder gilt Flowplans Darstellung. Rechte und Anmeldung ändern sich dadurch nicht; „Mit Flowplan“ bleibt im Fuß geteilter Seiten.",
          "Your own logo, app icon and sign-in page instead of Flowplan's. Without your own pictures Flowplan's look applies. Permissions and sign-in do not change; “Made with Flowplan” stays in the footer of shared pages.",
        )}
      >
        <BrandingEditor view={view.instance} onView={setView} onCall={call} />
      </SettingGroup>
      <SettingGroup
        id="branding-profiles"
        title={t("Domain-Profile", "Domain profiles")}
        description={t(
          "Eine eigene Darstellung je Adresse, unter der die Instanz erreichbar ist. Weitere Adressen trägt der Betrieb in APP_ALIASES ein; jede andere Adresse zeigt das Branding der Instanz. E-Mails tragen immer den Namen der Instanz.",
          "A look of its own per address the instance is reachable under. Further addresses are added by the operator in APP_ALIASES; any other address shows the instance branding. E-mails always carry the instance name.",
        )}
      >
        {view.profiles.length === 0 && (
          <EmptyState icon={<Globe size={20} />} title={t("Noch keine Domain-Profile", "No domain profiles yet")}>
            {t("Ohne Profil gilt auf jeder Adresse das Branding der Instanz.", "Without a profile, every address shows the instance branding.")}
          </EmptyState>
        )}
        {view.profiles.map((profile) => (
          <div key={profile.id} className="branding-profile" id={`branding-profile-${profile.id}`}>
            <div className="branding-profile-head">
              <strong>{profile.host}</strong>
              {view.unused.includes(profile.id) && (
                <span className="muted">{t("Adresse nicht mehr eingerichtet – das Profil gilt nicht.", "Address no longer set up – the profile does not apply.")}</span>
              )}
              <button
                type="button"
                className="button compact"
                onClick={async () => {
                  if (!(await confirmDanger(t(`Profil für ${profile.host} löschen? Die Adresse zeigt dann das Branding der Instanz.`, `Delete the profile for ${profile.host}? The address then shows the instance branding.`), t("Löschen", "Delete")))) return;
                  await call({ action: "admin.branding.profile.delete", brandingId: profile.id });
                }}
              >
                <Trash aria-hidden /> {t("Profil löschen", "Delete profile")}
              </button>
            </div>
            <BrandingEditor view={profile} onView={setView} onCall={call} workspaces={workspaces} />
          </div>
        ))}
        <AddProfile hosts={view.hosts} onCall={call} />
      </SettingGroup>
    </>
  );
}

function AddProfile({ hosts, onCall }: { hosts: AdminBranding["hosts"]; onCall: (body: Command) => Promise<boolean> }) {
  const t = useT();
  const id = useId();
  const free = hosts.filter((h) => !h.profile);
  const [host, setHost] = useState(free[0]?.host ?? "");
  const [name, setName] = useState("");
  const firstFree = free[0]?.host ?? "";
  if (host !== firstFree && !free.some((h) => h.host === host)) setHost(firstFree);
  if (!free.length)
    return (
      <SettingRow label={t("Neues Profil", "New profile")} description={t("Jede Adresse der Instanz hat schon ein Profil. Weitere Adressen kommen über APP_ALIASES dazu.", "Every address of the instance has a profile already. Further addresses come through APP_ALIASES.")}>
        <span className="muted">—</span>
      </SettingRow>
    );
  return (
    <SettingRow label={t("Neues Profil", "New profile")} description={t("Adresse wählen und einen Namen geben, z. B. den der Firma.", "Choose an address and give it a name, e.g. the company's.")} id={id}>
      <form
        className="branding-add"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!host || !name.trim()) return;
          if (await onCall({ action: "admin.branding.profile.create", host, name: name.trim() })) setName("");
        }}
      >
        <Select value={host} onChange={(e) => setHost(e.target.value)} aria-label={t("Adresse", "Address")}>
          {free.map((h) => (
            <option key={h.host} value={h.host}>
              {h.host}
            </option>
          ))}
        </Select>
        <input className="control-md" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("Name", "Name")} aria-label={t("Name des Profils", "Profile name")} />
        <button className="button compact" disabled={!host || !name.trim()}>
          <Plus aria-hidden /> {t("Erstellen", "Add")}
        </button>
      </form>
    </SettingRow>
  );
}

// The pictures and texts of the instance's branding or of one profile.
function BrandingEditor({
  view,
  onView,
  onCall,
  workspaces,
}: {
  view: View;
  onView: (view: AdminBranding) => void;
  onCall: (body: Command) => Promise<boolean>;
  // Only profiles choose a workspace.
  workspaces?: { id: string; name: string }[];
}) {
  const t = useT();
  const { onError } = useAdmin();
  const profile = view.id !== "instance";
  const upload = (slot: BrandSlot) => async (file: File) => {
    try {
      onView(adminBranding.parse(await uploadBrandFile({ brandingId: view.id }, slot, file, t("Hochladen fehlgeschlagen. Versuche es noch einmal.", "Upload failed. Try again."))));
    } catch (e) {
      onError(errorText(e));
    }
  };
  const remove = (slot: BrandSlot) => async () => {
    await onCall({ action: "admin.branding.remove", brandingId: view.id, slot });
  };
  return (
    <>
      <BrandAssetRow
        slot="logo"
        anchor={profile ? undefined : "branding-logo"}
        label={t("Logo", "Logo")}
        description={t("SVG, PNG oder WebP bis 1 MB. Auf der Anmeldeseite, in der Seitenleiste und im Kopf geteilter Seiten (wenn der Arbeitsbereich kein eigenes hat).", "SVG, PNG or WebP up to 1 MB. On the sign-in page, in the sidebar and in the header of shared pages (when the workspace has none of its own).")}
        url={view.assets.logo}
        editable
        onUpload={upload("logo")}
        onRemove={remove("logo")}
      />
      <BrandAssetRow
        slot="icon"
        anchor={profile ? undefined : "branding-icon"}
        label={t("App-Symbol und Favicon", "App icon and favicon")}
        description={t("Quadratisch: SVG oder PNG/WebP ab 512 × 512 Pixel, bis 2 MB. Der Server erzeugt daraus Browser-Tab (32 px), Apple-Touch-Icon (180 px), die Symbole der installierten App (192 und 512 px) und ein maskierbares Symbol.", "Square: SVG or PNG/WebP of at least 512 × 512 pixels, up to 2 MB. The server draws the browser tab (32 px), the Apple touch icon (180 px), the installed app's icons (192 and 512 px) and a maskable icon from it.")}
        url={view.assets.icon}
        editable
        onUpload={upload("icon")}
        onRemove={remove("icon")}
      />
      <BrandAssetRow
        slot="background"
        anchor={profile ? undefined : "branding-background"}
        label={t("Bild der Anmeldeseite", "Sign-in page picture")}
        description={t("PNG, WebP oder JPEG bis 5 MB, im farbigen Feld der Anmeldeseite auf breiten Bildschirmen.", "PNG, WebP or JPEG up to 5 MB, in the coloured panel of the sign-in page on wide screens.")}
        url={view.assets.background}
        editable
        onUpload={upload("background")}
        onRemove={remove("background")}
      />
      <BrandingTexts view={view} onCall={onCall} workspaces={workspaces} />
    </>
  );
}

function BrandingTexts({ view, onCall, workspaces }: { view: View; onCall: (body: Command) => Promise<boolean>; workspaces?: { id: string; name: string }[] }) {
  const t = useT();
  const id = useId();
  const profile = view.id !== "instance";
  const [draft, setDraft] = useState<Settings>(view.settings);
  const stored = JSON.stringify(view.settings);
  // A saved or reloaded profile: the form starts again from what is stored.
  const [draftOf, setDraftOf] = useState(stored);
  if (draftOf !== stored) {
    setDraftOf(stored);
    setDraft(view.settings);
  }
  const [status, run] = useSaveState();
  const dirty = JSON.stringify(draft) !== stored;
  const set = (key: keyof Settings, value: string | null) => setDraft((d) => ({ ...d, [key]: value || undefined }));
  const save = async () => {
    await run(async () => {
      if (!(await onCall({ action: "admin.branding.save", brandingId: view.id, settings: draft }))) throw new Error(t("Nicht gespeichert.", "Not saved."));
    });
  };
  return (
    <>
      {profile && (
        <SettingRow label={t("Name", "Name")} description={t("Erscheint bei der Anmeldung unter dieser Adresse, statt des Namens der Instanz.", "Shown when signing in on this address, instead of the instance name.")} id={`${id}-name`}>
          <input className="control-lg" maxLength={60} value={draft.name ?? ""} onChange={(e) => set("name", e.target.value)} />
        </SettingRow>
      )}
      <SettingRow
        label={t("Name der installierten App", "Installed app name")}
        description={t("Im Web-App-Manifest und als Titel der Startseite; leer: Flowplan.", "In the web app manifest and as the start page's title; empty: Flowplan.")}
        id={`${id}-app`}
        anchor={profile ? undefined : "branding-app-name"}
      >
        <input className="control-lg" maxLength={45} value={draft.appName ?? ""} placeholder="Flowplan" onChange={(e) => set("appName", e.target.value)} />
      </SettingRow>
      <SettingRow label={t("Kurzname", "Short name")} description={t("Unter dem Symbol auf dem Startbildschirm (bis 15 Zeichen); leer: der Name der App.", "Under the icon on the home screen (up to 15 characters); empty: the app name.")} id={`${id}-short`}>
        <input className="control-md" maxLength={15} value={draft.shortName ?? ""} placeholder="Flowplan" onChange={(e) => set("shortName", e.target.value)} />
      </SettingRow>
      <SettingRow
        label={t("Akzentfarbe der Anmeldung", "Sign-in accent colour")}
        description={t("Für die Seiten vor der Anmeldung; hell und dunkel werden für gut lesbaren Kontrast abgeleitet. Im Arbeitsbereich gilt seine eigene Darstellung.", "For the pages before signing in; light and dark are derived for readable contrast. Inside a workspace its own look applies.")}
        id={`${id}-accent`}
      >
        <span className="branding-accent">
          <input type="color" value={draft.accent || "#3b3fd8"} onChange={(e) => set("accent", e.target.value)} aria-label={t("Akzentfarbe", "Accent colour")} />
          <code>{draft.accent || t("Standard", "Default")}</code>
          {draft.accent && (
            <button type="button" className="button compact" onClick={() => set("accent", null)}>
              {t("Zurücksetzen", "Reset")}
            </button>
          )}
        </span>
      </SettingRow>
      {profile && workspaces && (
        <SettingRow
          label={t("Arbeitsbereich dieser Adresse", "Workspace of this address")}
          description={t("Mitglieder landen unter dieser Adresse zuerst hier, bis sie dort einen anderen öffnen. Rechte ändern sich dadurch nicht.", "Members land here first on this address until they open another one there. Permissions do not change.")}
          id={`${id}-workspace`}
        >
          <Select value={draft.workspaceId ?? ""} onChange={(e) => set("workspaceId", e.target.value || null)} aria-label={t("Arbeitsbereich", "Workspace")}>
            <option value="">{t("Keiner", "None")}</option>
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </Select>
        </SettingRow>
      )}
      {(dirty || status.state !== "idle") && (
        <div className="branding-save">
          {dirty && (
            <>
              <button type="button" className="button" onClick={() => setDraft(view.settings)} disabled={status.state === "saving"}>
                {t("Verwerfen", "Discard")}
              </button>
              <button type="button" className="button primary" onClick={save} disabled={status.state === "saving"}>
                {t("Speichern", "Save")}
              </button>
            </>
          )}
          <SaveState status={status} />
        </div>
      )}
    </>
  );
}
