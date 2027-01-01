import { z } from "zod";
import { all, run } from "./db";
import { HttpError } from "./auth";
import { memoized } from "./read-memo";
import { updateNotesLevelSchema } from "./update-notes-pref";
import { settingsLevelSchema } from "./settings-level";
import { hiddenModulesOf } from "./feature-modules";
import { hiddenModulesSchema } from "./feature-modules-schema";
import { isDefaultToolbarLayout, parsedToolbarLayout, toolbarLayoutSchema, type ToolbarLayout } from "./toolbar-layout";
import { MAX_UPLOAD_MB } from "./upload-limit";
import { nextcloudServersOf } from "./nextcloud-links";
import { OFFICE_FORMATS } from "./office-edit";
import { mailRelayHostEntry } from "./mail-relay-filter";

// The instance's default formatting toolbar, as stored: read leniently
// (a button a later version drops does not void every setting), saved
// strictly (below). The built-in default is null.
const storedToolbarLayout = (value: unknown): ToolbarLayout | null => {
  const layout = value ? parsedToolbarLayout(value) : null;
  return layout && !isDefaultToolbarLayout(layout) ? layout : null;
};

// Instance-wide settings admins change in the interface. Environment
// variables stay the defaults; stored values take precedence.
export const instanceSettingsSchema = z.object({
  name: z.string().trim().max(60),
  announcement: z.string().trim().max(500),
  defaultQuotaMb: z.number().int().min(0).max(10_000_000).nullable(),
  retentionDays: z.number().int().min(0).max(36500).nullable(),
  // Days in the trash before pages, spaces, records and templates are
  // deleted for good (0 = never; lib/trash.ts).
  trashDays: z.number().int().min(0).max(3650).default(30),
  // Earlier versions of a file (#1659, lib/file-versions.ts): at most this
  // many (0 = none are kept) and for this many days after they were
  // replaced (0 = no limit).
  fileVersionsMax: z.number().int().min(0).max(1000).default(20),
  fileVersionsDays: z.number().int().min(0).max(3650).default(90),
  maxUploadMb: z.number().int().min(1).max(MAX_UPLOAD_MB),
  allowWorkspaceCreation: z.boolean(),
  // Anyone may create an account with e-mail and password (the first
  // account of an instance always may; invited addresses always may).
  allowSignup: z.boolean().default(false),
  // "Demo ausprobieren" on the start page: throwaway accounts for visitors.
  publicDemo: z.boolean().default(false),
  // Daily database copy (S3 bucket or backups/ in the data folder).
  backupSchedule: z.boolean().default(true),
  backupKeep: z.number().int().min(1).max(365).default(7),
  // Hourly instead of daily: for encrypted copies in place of Litestream.
  backupInterval: z.enum(["daily", "hourly"]).default("daily"),
  // Accounts without sign-in for this many days are disabled (null = never).
  inactiveDays: z.number().int().min(30).max(3650).nullable().default(null),
  // Accounts without any use for this many days are deleted, after an
  // e-mail 14 and 3 days before (null = never; lib/inactive-accounts.ts).
  deleteInactiveDays: z.number().int().min(60).max(3650).nullable().default(null),
  // Accounts whose address is still unconfirmed this many days after they
  // were created are marked for deletion, with the same 14-day warning as
  // marking by hand (null = never; lib/unconfirmed-deletion.ts, #436).
  unconfirmedAutoDays: z.number().int().min(7).max(3650).nullable().default(null),
  // Defaults for every account without its own limits (0 = unlimited).
  defaultUserStorageMb: z.number().int().min(0).max(10_000_000).nullable().default(null),
  defaultUserWorkspaces: z.number().int().min(0).max(10_000).nullable().default(null),
  // "Link für mehr Speicher oder KI": an address shown in "Deine Grenzen"
  // (Settings → Account) – a plain link, no tokens ('' = none).
  moreLimitsUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === "" || (/^https?:\/\/\S+$/i.test(v) && URL.canParse(v)), "Bitte eine Adresse mit http:// oder https:// angeben.")
    .default(""),
  // Two-factor sign-in for accounts with e-mail and password: not required,
  // required for administrators, or for everyone (lib/two-factor-policy.ts).
  twoFactor: z.enum(["off", "admins", "all"]).default("off"),
  // Block extensions from any HTTPS address, not only the origins listed in
  // PLUGIN_ALLOWED_ORIGINS (lib/plugins.ts).
  pluginsAnyOrigin: z.boolean().default(false),
  // Flowlets (#1318, lib/flowlets.ts): block extensions Flowplan hosts
  // itself. FLOWLETS=off in the environment switches them off regardless.
  flowlets: z.boolean().default(true),
  // The HTTPS origins Flowlets may reach when their approved grants ask for
  // them (the served policy's connect-src); empty: none.
  // FLOWLETS_NETWORK=off keeps every Flowlet off the network regardless.
  flowletNetworkOrigins: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/, "Bitte Ursprünge wie https://api.example.org angeben."),
    )
    .max(50)
    .default([]),
  // Owners may serve publications under their own domain (lib/custom-domains.ts).
  customDomains: z.boolean().default(false),
  // Publishing to and importing from the Flowplan Marketplace (lib/marketplace-config.ts);
  // FLOWPLAN_MARKETPLACE_URL=off switches it off regardless.
  marketplace: z.boolean().default(true),
  // "Bildbibliothek" in the cover dialog (#831, lib/image-library.ts):
  // pictures from the provider below; off, the tab is gone and the server
  // never asks a provider.
  imageLibrary: z.boolean().default(true),
  // Where the image library's pictures come from (#1128): "auto" – Pexels
  // while a Pexels key is set (as before), else Openverse, which needs no
  // key; or one provider. Pexels and Pixabay need their key.
  imageLibraryProvider: z.enum(["auto", "pexels", "pixabay", "openverse"]).default("auto"),
  // "Google-Einbettungen erlauben" (#1095, lib/embed-providers.ts): Google
  // Drive, Docs, Sheets, Slides, Forms and Maps (#1220) as click-to-load embeds. Off, new
  // ones are refused, existing ones show as link cards and the Content
  // Security Policy (proxy.ts) no longer allows Google's frames.
  googleEmbeds: z.boolean().default(true),
  // "Nextcloud-Server" (#1274, lib/nextcloud.ts): the HTTPS addresses whose
  // public share links become Nextcloud embeds, loaded through this server.
  // Empty (the default): no Nextcloud embeds. Read leniently, saved
  // strictly (checkedNextcloudServers, below).
  nextcloudServers: z.unknown().transform(nextcloudServersOf),
  // "Office-Dateien bearbeiten" (#1664, lib/office-server.ts): the address of
  // the instance's own Collabora Online or OnlyOffice; "" (the default):
  // office files are only shown. OFFICE_SERVER_URL in the environment wins.
  // Saved strictly (checkedOfficeServer, below).
  officeServerUrl: z.string().max(500).default(""),
  // Flowplan's own editors for docx, xlsx and pptx (lib/office-live.ts) where
  // there is no office server.
  officeEditors: z.boolean().default(true),
  // What a new text document, spreadsheet or presentation is made as.
  officeNewFormat: z.enum(OFFICE_FORMATS).default("ooxml"),
  // "Ordner über WebDAV" (#1663, lib/webdav.ts): folders as a network drive
  // with app passwords. Off, the address answers 404.
  webdav: z.boolean().default(false),
  // "Apps per Anmeldung verbinden" (#1862, lib/oauth.ts): ChatGPT and other
  // AI apps connect to /api/mcp by signing in. Off, the sign-in addresses
  // answer 404 and existing connections are refused until it is on again.
  connectedApps: z.boolean().default(true),
  // Asking GitHub once a day for a newer release, shown to administrators
  // (lib/update-check.ts); FLOWPLAN_UPDATE_CHECK=off switches it off regardless.
  updateCheck: z.boolean().default(true),
  // How long sessions last (lib/session-policy.ts). null follows the
  // environment (SESSION_HOURS, SESSION_REMEMBER, SESSION_IDLE_HOURS,
  // SESSION_APP_REMEMBER, SESSION_APP_DAYS) and its defaults.
  // Hours after signing in for a session without "Stay signed in".
  sessionHours: z.number().int().min(1).max(24).nullable().default(null),
  // Browsers offer "Stay signed in".
  sessionRemember: z.boolean().nullable().default(null),
  // Days without use until a remembered browser session ends.
  rememberDays: z.number().int().min(1).max(365).nullable().default(null),
  // The desktop and mobile apps stay signed in ("remember"), or their
  // sessions end like a browser's without "Stay signed in" ("off").
  appSessions: z.enum(["remember", "off"]).nullable().default(null),
  // Days without use until an app's session ends.
  appDays: z.number().int().min(1).max(365).nullable().default(null),
  // "Neuigkeiten nach Updates" that new accounts start with (#223,
  // lib/update-notes-pref.ts); existing accounts keep theirs.
  updateNotesDefault: updateNotesLevelSchema.default("all"),
  // The settings level of accounts without one of their own (#294,
  // lib/settings-level.ts): new accounts and those an administrator set to
  // "Instanz-Standard". Accounts from before #294 got "expert" once.
  settingsLevelDefault: settingsLevelSchema.default("normal"),
  // Emergency access for trusted contacts (#281, lib/emergency-access.ts):
  // on by default; off suspends every granted access and refuses new
  // requests. FLOWPLAN_EMERGENCY_ACCESS=off switches it off regardless.
  emergencyAccess: z.boolean().default(true),
  // Inactivity message per workspace ("dead man's switch", #282,
  // lib/dead-man-switch.ts): on by default (needs e-mail delivery); off
  // nothing is warned about or sent. FLOWPLAN_DEAD_MAN_SWITCH=off wins.
  deadManSwitch: z.boolean().default(true),
  // Invitation links for several people (#320, lib/invite-links.ts): on by
  // default; off, no link can be created or opened. FLOWPLAN_INVITE_LINKS=off
  // in the environment wins.
  inviteLinks: z.boolean().default(true),
  // "Standard-Formatierungsleiste" (#292, lib/toolbar-layout.ts): the
  // formatting toolbar of everyone without a layout of their own (null =
  // the built-in one).
  toolbarLayoutDefault: z.unknown().transform(storedToolbarLayout),
  // "Startinhalt für neue Konten" (#381, lib/starter-content.ts): the space
  // whose pages every new personal workspace gets a copy of (null = the
  // built-in welcome page and examples), the administrator who chose it
  // (set by the server, the pages are read as them) and whether the
  // built-in welcome page stays in front of them.
  starterSpace: z.string().uuid().nullable().default(null),
  starterBy: z.string().max(200).nullable().default(null),
  starterKeepWelcome: z.boolean().default(true),
  // "Funktionen für neue Konten" (#378, lib/feature-modules.ts): the
  // features hidden for everyone without a choice of their own. Read
  // leniently (a feature a later version drops), saved strictly (below).
  modulesDefault: z.unknown().transform(hiddenModulesOf),
  // "Funktionen dieser Instanz" (#386, lib/instance-modules.ts): the
  // features switched off for everyone, on the server as well. Read and
  // saved like modulesDefault.
  modulesOff: z.unknown().transform(hiddenModulesOf),
  // Chat (#951) in new workspaces: on from the start (workspaces.modules_on,
  // lib/seed.ts); off (the default), owners switch it on themselves.
  // "Jetzt überall einschalten": admin.chatOnAll.
  chatDefault: z.boolean().default(false),
  // "Meldungen auf öffentlichen Seiten" (lib/content-reports.ts): visitors
  // of published and shared pages and public forms may report content
  // ("Inhalt melden"). On by default; off, no link shows and the report
  // page and its API answer 404.
  contentReports: z.boolean().default(true),
  // An optional contact line for reports: shown on the report form and
  // named in the notices as where to turn to ('' = the administration of
  // the instance). Plain text, e.g. an address or a page.
  contentReportsContact: z.string().trim().max(300).default(""),
  // Who may make something public (#819, lib/public-sharing.ts): accounts
  // only this many days after they were created and with a confirmed
  // e-mail address (0 = off; hosted instances use 7), and at most this many
  // new public links and publications per person within 24 hours
  // (0 = unlimited). Both can differ per group and account
  // (lib/user-limits.ts); admins are exempt.
  publicMinAgeDays: z.number().int().min(0).max(3650).default(0),
  publicDailyLimit: z.number().int().min(0).max(10_000).default(0),
  // "Feedback geht an" (#846, lib/feedback-target.ts): the Feedback entries
  // of the help menu lead to the Flowplan project on GitHub, to a form of
  // this instance (its database page and form view) or nowhere.
  // Calls with the media server (#954, lib/calls/recording.ts): days a
  // recording is kept before it is deleted (0 = until someone deletes it),
  // and the speech recognition for their transcripts (null: the local
  // service when there is one, lib/calls/transcription.ts).
  callRecordingDays: z.number().int().min(0).max(3650).default(30),
  callTranscription: z.enum(["off", "local", "external"]).nullable().default(null),
  // The mail client (docs/specs/mail.md, lib/mail-client-config.ts): off
  // by default. On, every person may add their own mail accounts; the
  // browser speaks TLS with the mail server itself and this server only
  // relays the encrypted bytes (lib/mail-relay.ts). FLOWPLAN_MAIL_CLIENT=off
  // in the environment switches it off regardless.
  mailClient: z.boolean().default(false),
  // "KI für Mail": summaries, tasks and drafts from a mail – only when a
  // person asks, and then the mail's text goes through this server to the
  // AI provider. Off by default.
  mailClientAi: z.boolean().default(false),
  // "Postfächer teilen erlauben" (docs/specs/mail.md "Shared mailboxes"):
  // a person may share a connected mailbox, end-to-end encrypted, with
  // people or a workspace. Off: nothing new is shared; existing shared
  // mailboxes keep working until their owners end them.
  mailClientShare: z.boolean().default(true),
  // "Serienmails erlauben" (#1441, docs/specs/mail.md "Serial mail"):
  // "An diese Ansicht senden …" on a database view – one mail per record,
  // sent from the person's browser over their own SMTP. Off: the entry
  // is gone and the server refuses to start a run; unsubscribe links of
  // mails already sent keep working.
  mailClientSerial: z.boolean().default(true),
  // "Website-Symbole neben Mails erlauben" (#1995, lib/mail-icons.ts): a
  // person may switch them on for an account. Off: the server asks no
  // website for an icon, whatever the person chose, and keeps none.
  mailClientIcons: z.boolean().default(true),
  // The public OAuth client id of a Microsoft app (its GUID; PKCE in the
  // browser, no client secret ever). '' = no sign-in with Microsoft. Gmail
  // works with an app password only: Google's token endpoint wants a client
  // secret for web clients, which would put the token on the server. A
  // stored mailClientGoogleId of an earlier beta is ignored.
  mailClientMicrosoftId: z
    .string()
    .trim()
    .toLowerCase()
    .refine((v) => v === "" || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v), "Bitte die Anwendungs-ID (Client-ID) von Microsoft angeben, kein Client-Secret.")
    .default(""),
  // The relay's limits per person: connections at once (in each server
  // process) and megabytes a day (both directions; 0 = unlimited).
  mailRelayConnections: z.number().int().min(1).max(50).default(4),
  mailRelayDailyMb: z.number().int().min(0).max(1_000_000).default(2048),
  // Mail servers the relay never connects to, and – when not empty – the
  // only ones it connects to: host names (with their subdomains),
  // "*.example.org", IP addresses or CIDR ranges (lib/mail-relay-filter.ts).
  // Internal addresses are refused either way.
  mailRelayDenyHosts: z
    .array(z.string().trim().toLowerCase().max(260).refine(mailRelayHostEntry, "Bitte Hostnamen, *.domain, IP-Adressen oder CIDR-Bereiche angeben."))
    .max(500)
    .default([]),
  mailRelayAllowHosts: z
    .array(z.string().trim().toLowerCase().max(260).refine(mailRelayHostEntry, "Bitte Hostnamen, *.domain, IP-Adressen oder CIDR-Bereiche angeben."))
    .max(500)
    .default([]),
  // Displays (#1473, docs/specs/displays.md): TVs and tablets paired as
  // devices. Off (the default), nothing can be paired and paired displays
  // get no answer; their entries stay.
  displays: z.boolean().default(false),
  // Members pair displays of their own (#1516, lib/displays/member.ts), only
  // while displays are on. Off, what they paired keeps running.
  memberDisplays: z.boolean().default(true),
  feedback: z.enum(["github", "form", "off"]).default("github"),
  feedbackForm: z
    .object({ pageId: z.string().uuid(), viewId: z.string().regex(/^[\w-]{1,64}$/) })
    .strict()
    .nullable()
    .default(null),
});
export type InstanceSettings = z.infer<typeof instanceSettingsSchema>;
const defaults: InstanceSettings = {
  name: "",
  announcement: "",
  defaultQuotaMb: null,
  retentionDays: null,
  trashDays: 30,
  fileVersionsMax: 20,
  fileVersionsDays: 90,
  maxUploadMb: 10,
  allowWorkspaceCreation: true,
  allowSignup: false,
  publicDemo: false,
  backupSchedule: true,
  backupKeep: 7,
  backupInterval: "daily",
  inactiveDays: null,
  deleteInactiveDays: null,
  unconfirmedAutoDays: null,
  defaultUserStorageMb: null,
  defaultUserWorkspaces: null,
  moreLimitsUrl: "",
  twoFactor: "off",
  pluginsAnyOrigin: false,
  flowlets: true,
  flowletNetworkOrigins: [],
  customDomains: false,
  marketplace: true,
  imageLibrary: true,
  imageLibraryProvider: "auto",
  googleEmbeds: true,
  nextcloudServers: [],
  officeServerUrl: "",
  officeEditors: true,
  officeNewFormat: "ooxml",
  webdav: false,
  connectedApps: true,
  updateCheck: true,
  sessionHours: null,
  sessionRemember: null,
  rememberDays: null,
  appSessions: null,
  appDays: null,
  updateNotesDefault: "all",
  settingsLevelDefault: "normal",
  emergencyAccess: true,
  deadManSwitch: true,
  inviteLinks: true,
  toolbarLayoutDefault: null,
  starterSpace: null,
  starterBy: null,
  starterKeepWelcome: true,
  modulesDefault: [],
  modulesOff: [],
  chatDefault: false,
  contentReports: true,
  contentReportsContact: "",
  publicMinAgeDays: 0,
  publicDailyLimit: 0,
  mailClient: false,
  mailClientAi: false,
  mailClientShare: true,
  mailClientSerial: true,
  mailClientIcons: true,
  mailClientMicrosoftId: "",
  mailRelayConnections: 4,
  mailRelayDailyMb: 2048,
  mailRelayDenyHosts: [],
  mailRelayAllowHosts: [],
  displays: false,
  memberDisplays: true,
  feedback: "github",
  feedbackForm: null,
  callRecordingDays: 30,
  callTranscription: null,
};
// Read again for every request: route handlers and pages run as separate
// module instances, so an in-memory cache would go stale. Within a request
// or command once until the next write (lib/read-memo.ts); shared there, so
// callers do not change the object.
export async function instanceSettings(): Promise<InstanceSettings> {
  try {
    return await memoized("instance-settings", async () =>
      parsedSettings(
        Object.fromEntries(
          (await all<{ key: string; value: string }>(
            "SELECT key,value FROM instance_settings",
          )).map((row) => [row.key, JSON.parse(row.value)]),
        ),
      ),
    );
  } catch {
    return parsedSettings({});
  }
}
function parsedSettings(stored: Record<string, unknown>): InstanceSettings {
  const parsed = instanceSettingsSchema.safeParse({ ...defaults, ...stored });
  return parsed.success ? parsed.data : defaults;
}
export async function saveInstanceSettings(input: unknown) {
  // The toolbar layout strictly: only known buttons, each once, bounded.
  if (input && typeof input === "object" && "toolbarLayoutDefault" in input) toolbarLayoutSchema.parse((input as { toolbarLayoutDefault: unknown }).toolbarLayoutDefault);
  // Nextcloud servers strictly: HTTPS, no credentials, no internal
  // addresses unless NEXTCLOUD_ALLOW_PRIVATE=true (lib/nextcloud.ts).
  if (input && typeof input === "object" && "nextcloudServers" in input)
    input = { ...input, nextcloudServers: (await import("./nextcloud")).checkedNextcloudServers((input as { nextcloudServers: unknown }).nextcloudServers) };
  // The office server's address strictly (lib/office-server.ts).
  if (input && typeof input === "object" && "officeServerUrl" in input) {
    const office = await import("./office-server");
    if (office.officeServerFromEnv() !== undefined) throw new HttpError(409, office.OFFICE_TEXTS.fixed);
    input = { ...input, officeServerUrl: office.checkedOfficeServer((input as { officeServerUrl: unknown }).officeServerUrl) };
  }
  for (const key of ["modulesDefault", "modulesOff"] as const)
    if (input && typeof input === "object" && key in input) hiddenModulesSchema.parse((input as Record<string, unknown>)[key]);
  // Fields a form does not send keep their stored value.
  const next = instanceSettingsSchema.parse({
    ...(await instanceSettings()),
    ...(input && typeof input === "object" ? input : {}),
  });
  // Deleting comes after blocking, never before it.
  if (next.deleteInactiveDays && next.inactiveDays && next.deleteInactiveDays <= next.inactiveDays)
    throw new HttpError(400, "Löschen muss später kommen als Sperren: mehr Tage als bei „Inaktive Konten sperren“.");
  for (const [key, value] of Object.entries(next))
    await run(
      "INSERT INTO instance_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      key,
      JSON.stringify(value),
    );
  if (!next.mailClientIcons) await run("DELETE FROM mail_icons");
  return await instanceSettings();
}
