// The settings and the administration as one list of areas, groups and
// sections (docs/settings-architecture.md). This file is plain data – no
// React – so routing, tests and the search can use it; the components that
// render a section are attached in components/settings/registry.tsx.
//
// Every section has a stable id: it is the address of the section
// (#settings/<id>, #settings/instance/<id>) and must not change once released. Texts are
// { de, en } pairs (French and further languages come from locales/ via
// `npm run i18n`).
//
// Levels (#294, lib/settings-level.ts): every personal setting (area
// "settings") has a level – "beginner" (Einsteiger), "normal" or "expert"
// (Experte). A person sees the settings up to their level; the search finds
// all of them. The rule for a new setting: give its section a `level` (none
// means "beginner"), and give an entry a `level` when it differs from its
// section's. Beginner is what everyone needs on day one (language, theme,
// name, password, passkeys, the basics of notifications and capture);
// normal most appearance, editor and workspace options; expert tokens,
// webhooks, developer and advanced options, toolbar layout, anything
// experimental. The panel marks the setting's row or card with the same
// anchor (SettingRow anchor / SettingGroup id, components/settings-ui.tsx),
// which takes the level from here; rows without an entry take their card's,
// else the section's (or say `level` themselves). Administration sections
// (area "admin") have no level: admins see all of them.
// tests/settings-level.test.ts checks that every level is valid.
import { entryLevel, sectionMinLevel, type SettingsLevel } from "./settings-level";
import type { DesktopSettingsSection } from "./desktop-settings";

export type SettingsArea = "settings" | "admin";
export type Text = { de: string; en: string };

// A single setting inside a section, for the search ("Passkeys" finds
// Konto & Sicherheit). `anchor` is the id of an element in the section the
// result scrolls to (#settings/account/passkeys); without it the section
// opens at the top.
//
// `keywords` name what the setting is about; `words` are the everyday words
// people type for it ("dark mode", "hotkeys", "API key") where title and
// keywords do not have them. A new setting gets them when its title is not
// what one would look for (tests/settings-search.test.ts).
//
// Inside the desktop app only (flowplan#1191, lib/desktop-settings.ts):
// `desktopOnly` entries are found only there (their anchor exists only
// there), and `desktop` entries are settings of the app itself – the
// result opens the app's own settings window at that section instead of a
// section here.
export type SettingsEntry = { title: Text; keywords?: Text; words?: Text; anchor?: string; level?: SettingsLevel; desktopOnly?: boolean; desktop?: DesktopSettingsSection };

export type SectionMeta = {
  id: string;
  area: SettingsArea;
  group: string;
  // Phosphor icon name, resolved in components/settings/registry.tsx.
  icon: string;
  title: Text;
  description: Text;
  keywords: Text;
  words?: Text;
  entries?: SettingsEntry[];
  // The level of the section and, by default, of its entries (#294).
  level?: SettingsLevel;
};

export type GroupMeta = { id: string; area: SettingsArea; title: Text };

// The groups in the order of the landing page. The workspace group shows the
// workspace's name ("Arbeitsbereich „Team“"): its title has {name}.
export const SETTINGS_GROUPS: GroupMeta[] = [
  { id: "personal", area: "settings", title: { de: "Persönlich", en: "Personal" } },
  { id: "connections", area: "settings", title: { de: "Verbindungen", en: "Connections" } },
  { id: "workspace", area: "settings", title: { de: "Arbeitsbereich", en: "Workspace" } },
  { id: "help", area: "settings", title: { de: "Hilfe & Info", en: "Help & info" } },
  { id: "people", area: "admin", title: { de: "Personen", en: "People" } },
  { id: "data", area: "admin", title: { de: "Daten", en: "Data" } },
  { id: "services", area: "admin", title: { de: "Dienste", en: "Services" } },
  { id: "security", area: "admin", title: { de: "Sicherheit", en: "Security" } },
  { id: "operations", area: "admin", title: { de: "Betrieb", en: "Operations" } },
];

export const SETTINGS_SECTIONS: SectionMeta[] = [
  // ---------------------------------------------------------------- personal
  {
    // Storage and AI in one place (components/settings/user/usage.tsx):
    // what applies, where it comes from, and the instance's link for more.
    // "Deine Grenzen" (Konto & Sicherheit) and "KI-Kontingent" (KI) lived
    // elsewhere before 0.11.3: LEGACY_ANCHORS leads their addresses here.
    id: "usage",
    area: "settings",
    level: "beginner",
    group: "personal",
    icon: "Gauge",
    title: { de: "Speicher & KI", en: "Storage & AI" },
    description: { de: "Wie viel Speicher und KI du hast, was davon belegt ist und woher es kommt.", en: "How much storage and AI you have, how much is used and where it comes from." },
    keywords: {
      de: "speicher speicherplatz kontingent ki-kontingent ki limit limits grenze grenzen deine grenzen upload hochladen dateigröße tarif plan abo mehr speicher arbeitsbereiche tokens modell voll belegt",
      en: "storage space quota ai quota ai limit limits your limits upload file size plan tariff subscription more storage workspaces tokens model full used",
    },
    entries: [
      { title: { de: "Speicher", en: "Storage" }, keywords: { de: "speicherplatz belegt voll dateien bilder", en: "space used full files images" }, anchor: "storage" },
      { title: { de: "Größte Datei beim Hochladen", en: "Largest upload" }, keywords: { de: "upload hochladen dateigröße", en: "upload file size" }, anchor: "upload" },
      { title: { de: "Eigene Arbeitsbereiche", en: "Own workspaces" }, keywords: { de: "anzahl grenze", en: "number limit" }, anchor: "workspaces" },
      {
        title: { de: "KI-Kontingent", en: "AI quota" },
        keywords: { de: "kontingent limit grenze tokens kosten übrig verbraucht zurückgesetzt", en: "quota limit tokens cost left used remaining reset" },
        anchor: "ai",
      },
      { title: { de: "Deine KI-Modelle", en: "Your AI models" }, keywords: { de: "modell modelle anbieter", en: "model models provider" }, anchor: "models" },
      { title: { de: "Mehr Speicher oder KI?", en: "More storage or AI?" }, keywords: { de: "tarif plan abo upgrade erweitern", en: "plan tariff subscription upgrade extend" }, anchor: "more" },
    ],
  },
  {
    id: "account",
    area: "settings",
    level: "beginner",
    group: "personal",
    icon: "UserCircle",
    title: { de: "Konto & Sicherheit", en: "Account & security" },
    description: { de: "Profil, Anmeldung, angemeldete Geräte und Verschlüsselung.", en: "Profile, sign-in, signed-in devices and encryption." },
    keywords: { de: "profil name anzeigename passwort passkey zwei-faktor 2fa authenticator sitzungen geräte abmelden verschlüsselung e2ee konto löschen", en: "profile name display name password passkey two-factor 2fa authenticator sessions devices sign out encryption e2ee delete account" },
    entries: [
      { title: { de: "Anzeigename", en: "Display name" }, words: { de: "profilbild avatar foto benutzername namen ändern", en: "profile picture avatar photo username change name" }, keywords: { de: "profil name", en: "profile name" }, anchor: "profile" },
      { title: { de: "E-Mail-Adresse ändern", en: "Change e-mail address" }, words: { de: "mailadresse e-mail wechseln", en: "new email switch email" }, keywords: { de: "email mail adresse ändern", en: "email mail address change" }, anchor: "email" },
      { title: { de: "Anmeldemethoden", en: "Sign-in methods" }, keywords: { de: "sso oidc verbinden trennen single sign-on passwort entfernen", en: "sso oidc connect disconnect link single sign-on remove password" }, anchor: "sign-in-methods", level: "normal" },
      { title: { de: "Passwort ändern", en: "Change password" }, words: { de: "kennwort neues passwort passwort vergessen zurücksetzen login", en: "new password reset password forgot password login" }, anchor: "password" },
      { title: { de: "Passkeys", en: "Passkeys" }, words: { de: "fingerabdruck face id touch id ohne passwort anmelden sicherheitsschlüssel", en: "fingerprint face id touch id sign in without a password security key" }, anchor: "passkeys" },
      { title: { de: "Zwei-Faktor-Anmeldung", en: "Two-factor sign-in" }, words: { de: "zwei faktor authentifizierung 2 faktor mfa zweiter faktor einmalcode google authenticator", en: "two-factor authentication 2 factor mfa two-step verification second factor one-time code google authenticator" }, keywords: { de: "2fa authenticator code wiederherstellungscodes", en: "2fa authenticator code recovery codes" }, anchor: "two-factor" },
      { title: { de: "Angemeldete Geräte", en: "Signed-in devices" }, words: { de: "überall abmelden andere geräte logins", en: "log out everywhere other devices logins" }, keywords: { de: "sitzungen abmelden", en: "sessions sign out" }, anchor: "sessions" },
      { title: { de: "Abmelden", en: "Sign out" }, keywords: { de: "abmelden ausloggen logout dieses gerät", en: "sign out log out logout this device" }, anchor: "sign-out" },
      { title: { de: "Ende-zu-Ende-Verschlüsselung", en: "End-to-end encryption" }, keywords: { de: "e2ee schlüssel passphrase wiederherstellungsschlüssel", en: "e2ee key passphrase recovery key" }, anchor: "encryption", level: "expert" },
      {
        title: { de: "Notfallzugriff", en: "Emergency access" },
        keywords: { de: "vertrauensperson notfall zugriff erbe angehörige wartezeit anfragen ablehnen", en: "trusted contact emergency access legacy relatives waiting period request deny" },
        anchor: "emergency",
        level: "normal",
      },
      {
        title: { de: "Nachricht bei Inaktivität", en: "Inactivity message" },
        keywords: {
          de: "totmannschalter lebenszeichen inaktivität nachricht angehörige familie notiz empfänger ich bin da",
          en: "dead man's switch sign of life inactivity message relatives family note recipients i'm here",
        },
        anchor: "deadman",
        level: "normal",
      },
      { title: { de: "Konto löschen", en: "Delete account" }, words: { de: "account löschen konto schließen kündigen profil löschen", en: "close account remove account cancel delete profile" }, anchor: "delete-account" },
    ],
  },
  {
    // Everything one shared (#1232, components/settings/user/sharing.tsx):
    // publications, links, people and groups, invitations, public forms –
    // for administrators also everyone's (#settings/sharing/all).
    id: "sharing",
    area: "settings",
    level: "normal",
    group: "personal",
    icon: "ShareNetwork",
    title: { de: "Freigaben", en: "Sharing" },
    description: { de: "Alles, was du geteilt hast: im Web veröffentlicht, per Link, mit Personen und Gruppen, Einladungen und Formulare.", en: "Everything you shared: published on the web, by link, with people and groups, invitations and forms." },
    keywords: {
      de: "freigaben geteilt teilen freigabelinks links öffentlich veröffentlicht veröffentlichung web domain personen gruppen gäste einladungen formulare zugriff entziehen widerrufen übersicht",
      en: "sharing shared share links public published publication web domain people groups guests invitations forms access remove revoke overview",
    },
    entries: [
      { title: { de: "Was du geteilt hast", en: "What you shared" }, keywords: { de: "geteilte seiten datenbanken übersicht", en: "shared pages databases overview" }, anchor: "shares" },
      { title: { de: "Veröffentlichte Seiten", en: "Published pages" }, keywords: { de: "öffentlich web domain veröffentlichung beenden", en: "public web domain stop publishing" }, anchor: "shares" },
      { title: { de: "Freigabelinks", en: "Share links" }, words: { de: "link teilen link zurückziehen", en: "share a link stop sharing" }, keywords: { de: "link recht passwort ablauf löschen", en: "link right password expiry delete" }, anchor: "shares" },
      { title: { de: "Personen, Gruppen und Einladungen", en: "People, groups and invitations" }, keywords: { de: "gäste zugriff entziehen einladung zurückziehen", en: "guests remove access withdraw invitation" }, anchor: "shares" },
      { title: { de: "Öffentliche Formulare", en: "Public forms" }, keywords: { de: "formular schließen", en: "form close" }, anchor: "shares" },
    ],
  },
  {
    id: "security",
    area: "settings",
    level: "normal",
    group: "personal",
    icon: "ShieldCheck",
    title: { de: "Sicherheitscheck", en: "Security check" },
    description: { de: "Wie gut dein Konto geschützt ist, was du geteilt hast und deine letzten Anmeldungen.", en: "How well your account is protected, what you shared and your latest sign-ins." },
    keywords: {
      de: "sicherheit sicherheitscheck konto schützen zwei-faktor 2fa passkey wiederherstellungscodes geteilt freigabelinks öffentlich zugriff entziehen anmeldungen fehlgeschlagen geräte tipps",
      en: "security check protect account two-factor 2fa passkey recovery codes shared share links public access remove sign-ins failed devices tips",
    },
    entries: [
      { title: { de: "Sicherheitscheck", en: "Security check" }, anchor: "checks" },
      { title: { de: "Was du geteilt hast", en: "What you shared" }, keywords: { de: "freigabelinks öffentliche seiten personen", en: "share links public pages people" }, anchor: "shared" },
      { title: { de: "HTML-Dateien mit Skripten", en: "HTML files with scripts" }, keywords: { de: "html skripte immer zulassen vorschau", en: "html scripts always allow preview" }, anchor: "html-scripts" },
      { title: { de: "Anmeldungen & Änderungen", en: "Sign-ins & changes" }, anchor: "activity" },
      { title: { de: "Tipps", en: "Tips" }, anchor: "tips" },
    ],
  },
  {
    id: "appearance",
    area: "settings",
    level: "beginner",
    group: "personal",
    icon: "Palette",
    title: { de: "Darstellung & Sprache", en: "Appearance & language" },
    description: { de: "Sprache, Hell oder Dunkel, Zeilennummern im Code, Tastenkürzel und die Einführung.", en: "Language, light or dark, line numbers in code, keyboard shortcuts and the introduction." },
    keywords: { de: "sprache deutsch englisch französisch design hell dunkel theme editor griffe blockgriffe code zeilennummern tastenkürzel shortcuts einführung tour", en: "language german english french theme light dark appearance editor handles block handles code line numbers keyboard shortcuts introduction tour" },
    entries: [
      { title: { de: "Sprache", en: "Language" }, words: { de: "sprache ändern umstellen übersetzung deutsch englisch", en: "change language translation english german" }, anchor: "ui-language" },
      {
        title: { de: "Uhrzeit", en: "Time format" },
        words: { de: "24h 12h zeitanzeige", en: "24h 12h clock format" },
        keywords: { de: "uhrzeit 24 stunden 12 stunden am pm zeitformat uhr", en: "time clock 24-hour 12-hour am pm time format hours" },
        anchor: "clock",
      },
      { title: { de: "Design", en: "Theme" }, words: { de: "dunkelmodus dark mode darkmode nachtmodus dunkles design hellmodus light mode helles design schwarz weiß", en: "dark mode night mode dark theme light mode light theme black white" }, keywords: { de: "hell dunkel erscheinungsbild wie das gerät automatisch", en: "light dark appearance follow device automatic" }, anchor: "color-theme" },
      {
        title: { de: "Whiteboard-Fläche", en: "Whiteboard canvas" },
        keywords: { de: "whiteboard board fläche hintergrund dunkel hell dunkelmodus farbschema wie das gerät immer hell immer dunkel", en: "whiteboard board canvas background dark light dark mode colour scheme color follow device always light always dark" },
        anchor: "whiteboard-canvas",
        level: "normal",
      },
      {
        title: { de: "Themes", en: "Themes" },
        words: { de: "farbe farbschema hintergrundfarbe", en: "colour scheme color scheme background colour" },
        keywords: {
          de: "theme themes design aussehen farben schriften seitenleiste anpassen eigenes theme marketplace importieren exportieren klar lagune atelier notion",
          en: "theme themes design look colours colors typefaces sidebar customise customize own theme marketplace import export clear lagoon atelier notion",
        },
        anchor: "themes",
      },
      {
        title: { de: "Ecken", en: "Corners" },
        keywords: { de: "ecken rund eckig abgerundet radius kanten form stil", en: "corners round rounded sharp square radius edges shape style" },
        anchor: "corners",
      },
      {
        title: { de: "Animationen", en: "Animations" },
        keywords: { de: "bewegung animation reduziert aus übergänge einblenden barrierefreiheit", en: "motion animation reduced off transitions fade accessibility" },
        anchor: "motion",
        level: "normal",
      },
      {
        title: { de: "Beim Öffnen auf dem Handy", en: "When opening on a phone" },
        words: { de: "startseite ändern homepage hauptseite", en: "start page home page main page" },
        keywords: { de: "start startbildschirm startseite schnellerfassung erfassen handy telefon öffnen app", en: "start start screen home quick capture capture phone open app" },
        anchor: "start-screen",
        level: "normal",
      },
      {
        title: { de: "Seiten öffnen", en: "Open pages" },
        keywords: { de: "öffnen seiten mitte mittig zentriert fenster daneben seitenleiste ganz vollbild klick übersicht datenbank suche standard", en: "open pages centred centered centre center middle window beside side peek side panel full click overview database search default" },
        anchor: "page-open",
        level: "normal",
      },
      {
        title: { de: "Seiten öffnen zum", en: "Open pages for" },
        keywords: { de: "lesemodus lesen bearbeiten standard wiki öffnen versehentlich ändern nur lesen schreibgeschützt", en: "reading mode read edit editing default wiki open accidental change read only" },
        anchor: "page-mode",
        level: "normal",
      },
      { title: { de: "Darstellung in Arbeitsbereichen", en: "Look in workspaces" }, keywords: { de: "akzentfarbe eigene farbe hintergrund schrift standard flowplan", en: "accent colour own color background font default flowplan" }, anchor: "workspace-look", level: "normal" },
      { title: { de: "Schriftart", en: "Font" }, keywords: { de: "schrift schriftart typografie lesbarkeit systemschrift serifen", en: "font typeface typography readability system font serif" }, anchor: "font", level: "normal" },
      {
        title: { de: "Textgröße", en: "Text size" },
        words: { de: "schrift größer schrift vergrößern text größer kleine schrift", en: "bigger text larger text bigger font small text" },
        keywords: { de: "textgröße schriftgröße größer kleiner lesbarkeit lesen sehen zoom groß klein", en: "text size font size larger smaller bigger readability reading zoom large small" },
        anchor: "text-size",
        level: "beginner",
      },
      {
        title: { de: "Symbole unten in der Seitenleiste", en: "Symbols at the bottom of the sidebar" },
        words: { de: "seitenleiste anpassen navigation menü", en: "customise sidebar customize sidebar navigation menu" },
        keywords: {
          de: "seitenleiste leiste symbole icons werkzeuge ausblenden einblenden vorlagen medien lernen tags graph papierkorb einstellungen tastenkürzel aufgeräumt",
          en: "sidebar toolbar symbols icons tools hide show templates media study tags graph trash settings keyboard shortcuts tidy",
        },
        anchor: "sidebar-tools",
      },
      {
        title: { de: "Seitenleiste mit Tabs", en: "Sidebar with tabs" },
        keywords: { de: "seitenleiste tabs reiter seiten chat kalender meetings liste umschalten", en: "sidebar tabs pages chat calendar meetings list switch" },
        anchor: "sidebar-tabs",
        level: "normal",
      },
      {
        title: { de: "Seitensymbol", en: "Page icon" },
        keywords: { de: "symbol icon emoji titel neben über klein groß cover kopf", en: "icon emoji title next to inline above small large cover header" },
        anchor: "page-icon",
        level: "normal",
      },
      {
        title: { de: "Symbol bei externen Links", en: "Icon on external links" },
        keywords: { de: "link links pfeil extern web adresse url symbol icon", en: "link links arrow external web address url symbol icon" },
        anchor: "external-link-icon",
        level: "normal",
      },
      {
        title: { de: "Google-Einbettungen immer laden", en: "Always load Google embeds" },
        keywords: { de: "google drive docs tabellen präsentationen maps karten einbettung laden karte datenschutz", en: "google drive docs sheets slides maps my maps embed load card privacy" },
        anchor: "google-embeds",
        level: "normal",
      },
      {
        title: { de: "Nextcloud-Einbettungen immer laden", en: "Always load Nextcloud embeds" },
        keywords: { de: "nextcloud freigabe einbettung laden karte datenschutz", en: "nextcloud share embed load card privacy" },
        anchor: "nextcloud-embeds",
        level: "normal",
      },
      {
        title: { de: "Menü bei Textauswahl", en: "Menu on text selection" },
        keywords: { de: "textmenü markieren auswahl popup reaktionen formatieren handy tablet", en: "text menu select selection popup reactions formatting phone tablet" },
        anchor: "text-menu",
        level: "normal",
      },
      {
        title: { de: "Seiten in voller Breite anzeigen", en: "Show pages at full width" },
        keywords: { de: "volle breite breit seitenbreite layout einträge standard", en: "full width wide page width layout records default" },
        anchor: "full-width-pages",
        level: "normal",
      },
      {
        title: { de: "Textkommentare", en: "Text comments" },
        keywords: { de: "kommentare rand randspalte seitenrand neben dem text unter dem dokument textstelle karten", en: "comments margin side column next to the text below the document passage cards" },
        anchor: "comment-margin",
        level: "normal",
      },
      {
        title: { de: "Seitenkommentare", en: "Page comments" },
        keywords: { de: "kommentare sprechblase rechts über dem text oben seitenleiste panel notion diskussion", en: "comments speech bubble right above the text top side panel notion discussion" },
        anchor: "page-comments",
        level: "normal",
      },
      {
        title: { de: "Erledigte Aufgaben durchstreichen", en: "Strike through done tasks" },
        keywords: { de: "durchgestrichen durchstreichen erledigt aufgaben häkchen abgehakt blass checkliste", en: "strikethrough strike through done completed tasks tick checked faded checklist" },
        anchor: "strike-done-tasks",
        level: "normal",
      },
      {
        title: { de: "Aufgaben verschieben", en: "Postponing tasks" },
        keywords: {
          de: "verschieben später morgen nächste woche wochenende heute abend schlummern zurückstellen meine aufgaben fälligkeit uhrzeit optionen",
          en: "postpone snooze defer later today tomorrow next week weekend this evening my tasks due date time options move to",
        },
        anchor: "postpone-options",
        level: "normal",
      },
      {
        title: { de: "Formatierungsleiste", en: "Formatting toolbar" },
        keywords: { de: "symbolleiste toolbar leiste ausblenden fokusmodus formatieren", en: "toolbar bar hide focus mode formatting" },
        anchor: "formatting-toolbar",
        level: "normal",
      },
      {
        title: { de: "Formatierungsleiste anpassen", en: "Customise formatting toolbar" },
        keywords: { de: "symbolleiste toolbar leiste schaltflächen knöpfe reihenfolge sortieren gruppen trennlinie ausblenden anpassen blöcke tabelle code formel vorschau zurücksetzen", en: "toolbar bar buttons order reorder sort groups divider separator hide customise customize blocks table code formula preview reset" },
        anchor: "toolbar-layout",
        level: "expert",
      },
      {
        title: { de: "„>“ erzeugt", en: "“>” creates" },
        keywords: { de: "zitat aufklappbarer block toggle markdown kürzel tippen größer-zeichen", en: "quote blockquote toggle markdown shortcut typing greater-than" },
        anchor: "quote-shortcut",
        level: "expert",
      },
      {
        title: { de: "Wischen vom linken Rand", en: "Swipe from the left edge" },
        keywords: { de: "wischen rand geste zurück vorwärts rechter rand seitenleiste navigation iphone ipad android app", en: "swipe edge gesture back forward right edge sidebar navigation iphone ipad android app" },
        anchor: "edge-swipe",
        level: "normal",
      },
      {
        title: { de: "Verwandte Seiten und Rückverweise", en: "Related pages and backlinks" },
        keywords: { de: "verlinkt von verknüpft erwähnungen backlinks unter seiten einträgen ausblenden standard", en: "linked from mentions backlinks related below pages records hide default" },
        anchor: "discovery",
        level: "normal",
      },
      { title: { de: "Verwandte Seiten anzeigen", en: "Show related pages" }, keywords: { de: "ähnliche seiten vorschläge", en: "similar pages suggestions" }, anchor: "discovery-related", level: "normal" },
      { title: { de: "„Verlinkt von“ anzeigen", en: "Show “Linked from”" }, keywords: { de: "rückverweise backlinks verknüpft von", en: "backlinks linked from" }, anchor: "discovery-backlinks", level: "normal" },
      { title: { de: "Nicht verlinkte Erwähnungen anzeigen", en: "Show unlinked mentions" }, keywords: { de: "erwähnungen verlinken", en: "mentions link" }, anchor: "discovery-mentions", level: "normal" },
      {
        title: { de: "Unterseiten-Liste", en: "Sub-page list" },
        keywords: { de: "unterseiten liste unter der seite verlinkt doppelt ausblenden immer zeigen kinder", en: "sub-pages subpages list below the page linked duplicate hide always show children" },
        anchor: "subpage-list",
        level: "normal",
      },
      { title: { de: "Griffe immer anzeigen", en: "Always show block handles" }, keywords: { de: "blockgriff griff ziehen editor blöcke", en: "block handle drag editor blocks grip" }, anchor: "block-handles", level: "normal" },
      { title: { de: "Zeilennummern standardmäßig anzeigen", en: "Show line numbers by default" }, keywords: { de: "code codeblock editor", en: "code block editor" }, anchor: "line-numbers", level: "normal" },
      { title: { de: "draw.io-Design", en: "draw.io theme" }, keywords: { de: "drawio diagramm hell dunkel", en: "drawio diagram light dark" }, anchor: "drawio-theme", level: "normal" },
      { title: { de: "draw.io-Oberfläche", en: "draw.io interface" }, keywords: { de: "drawio diagramm kennedy minimal sketch skizze", en: "drawio diagram kennedy minimal sketch" }, anchor: "drawio-ui", level: "expert" },
      { title: { de: "Tastenkürzel", en: "Keyboard shortcuts" }, words: { de: "shortcuts hotkeys tastenkombination tastaturkürzel tasten belegen", en: "shortcuts hotkeys key combination key bindings keys" }, anchor: "keyboard-shortcuts", level: "normal" },
      { title: { de: "Einführung ansehen", en: "Show introduction" }, words: { de: "anleitung hilfe tutorial erste schritte tour", en: "guide help tutorial getting started tour" }, anchor: "introduction" },
      {
        title: { de: "Neuigkeiten nach Updates", en: "What’s new after updates" },
        keywords: { de: "neu update version änderungen versionshinweise breaking changes stumm aus", en: "new update version changes release notes changelog breaking changes mute off" },
        anchor: "update-notes",
        level: "normal",
      },
      { title: { de: "Was ist neu", en: "What’s new" }, keywords: { de: "neuigkeiten versionshinweise", en: "release notes changelog" }, anchor: "whats-new" },
    ],
  },
  {
    id: "notifications",
    area: "settings",
    level: "beginner",
    group: "personal",
    icon: "BellSimple",
    title: { de: "Benachrichtigungen", en: "Notifications" },
    description: { de: "Was dich im Posteingang, per Push, per E-Mail und in Chat-Apps erreicht.", en: "What reaches you in the inbox, as push, by e-mail and in chat apps." },
    words: { de: "mitteilungen meldungen erinnerungen", en: "alerts messages reminders" },
    keywords: {
      de: "posteingang push e-mail erwähnungen kommentare wöchentliche zusammenfassung digest chat-apps messenger telegram gotify ntfy matrix",
      en: "inbox push email mentions comments weekly digest chat apps messenger telegram gotify ntfy matrix",
    },
    entries: [
      { title: { de: "Benachrichtigungsarten", en: "Notification kinds" }, words: { de: "mitteilungen ausschalten stummschalten e-mails abbestellen", en: "turn off notifications mute unsubscribe from e-mails" }, keywords: { de: "posteingang push e-mail erwähnungen kommentare", en: "inbox push email mentions comments" }, anchor: "kinds" },
      {
        title: { de: "Ton bei neuen Benachrichtigungen", en: "Sound for new notifications" },
        keywords: { de: "ton klang sound signalton geräusch hinweiston audio lautlos stumm sanft klar glocke anhören", en: "sound tone chime audio beep silent mute soft clear bell preview listen" },
        anchor: "notification-sound",
      },
      {
        title: { de: "Ton beim Abhaken von Aufgaben", en: "Sound when ticking off tasks" },
        keywords: { de: "ton klang sound erledigt abhaken häkchen aufgaben meine aufgaben stumm lautlos", en: "sound chime tone done tick off check off tasks my tasks mute silent" },
        anchor: "task-done-sound",
      },
      {
        title: { de: "Chat-Apps", en: "Chat apps" },
        keywords: { de: "messenger telegram gotify ntfy matrix bot testnachricht", en: "messenger telegram gotify ntfy matrix bot test message" },
        anchor: "messengers",
        level: "normal",
      },
      { title: { de: "Wöchentliche Zusammenfassung", en: "Weekly digest" }, words: { de: "wochenbericht newsletter überblick", en: "weekly summary newsletter overview" }, anchor: "weekly-digest" },
      { title: { de: "Push-Benachrichtigungen", en: "Push notifications" }, words: { de: "handy mitteilungen auf dem handy", en: "phone alerts mobile notifications" }, keywords: { de: "desktop-app mitteilungen", en: "desktop app notifications" }, anchor: "push" },
      { title: { de: "Testbenachrichtigung", en: "Test notification" }, keywords: { de: "test push relay app gerät zustellung", en: "test push relay app device delivery" }, anchor: "push-test", level: "normal" },
    ],
  },
  {
    id: "ai",
    area: "settings",
    level: "normal",
    group: "personal",
    icon: "Sparkle",
    title: { de: "KI", en: "AI" },
    description: { de: "Deine KI-Funktionen, ein eigener Anbieter und worauf die KI zugreifen darf.", en: "Your AI features, an own provider and what the AI may access." },
    words: { de: "chatbot assistent chatgpt claude gemini", en: "chatbot assistant chatgpt claude gemini" },
    keywords: { de: "ki künstliche intelligenz anbieter ollama openai schlüssel zugriff", en: "ai artificial intelligence provider ollama openai key access" },
    entries: [
      {
        title: { de: "Meine Anweisungen", en: "My instructions" },
        keywords: { de: "anweisungen systemprompt sprache stil ton schreibweise", en: "instructions system prompt language style tone spelling" },
        anchor: "ai-my-instructions",
      },
    ],
  },
  {
    id: "devices",
    area: "settings",
    level: "beginner",
    group: "personal",
    icon: "DeviceMobile",
    title: { de: "Offline & Geräte", en: "Offline & devices" },
    description: { de: "Inhalte auf diesem Gerät für die Nutzung ohne Verbindung, Apps und deine Displays.", en: "Content on this device for use without a connection, apps and your displays." },
    keywords: { de: "offline synchronisierung gerät kopie cache", en: "offline sync device copy cache" },
    entries: [
      { title: { de: "Offline-Nutzung", en: "Offline use" }, words: { de: "ohne internet flugmodus unterwegs synchronisieren", en: "without internet aeroplane mode airplane mode on the go sync" }, anchor: "offline", level: "normal" },
      { title: { de: "Apps für Computer, Android, iPhone und iPad", en: "Apps for computers, Android, iPhone and iPad" }, words: { de: "app installieren app laden handy-app play store", en: "install the app get the app mobile app play store" }, keywords: { de: "app herunterladen app store apk android iphone ipad desktop windows macos linux", en: "app download app store apk android iphone ipad desktop windows macos linux" }, anchor: "apps" },
      { title: { de: "Hinweis „App installieren“", en: "“Install the app” hint" }, keywords: { de: "app installieren hinweis seitenleiste ausblenden nicht mehr zeigen", en: "install app hint sidebar hide do not show again" }, anchor: "install-hint" },
      // Displays of one's own (#1516, components/settings/user/displays.tsx);
      // left out by settingsWithoutDisplays when there are none to have.
      {
        title: { de: "Eigene Displays", en: "Your displays" },
        keywords: { de: "display fernseher tv apple tv tablet bildschirm playlist zeitplan zuhause koppeln code qr verbinden", en: "display television tv apple tv tablet screen playlist schedule home pair code qr connect" },
        anchor: "displays",
      },
      // The desktop app (flowplan#1191): its card, and its own settings,
      // which open in the app's settings window (lib/desktop-settings.ts).
      {
        title: { de: "Desktop-App", en: "Desktop app" },
        keywords: { de: "desktop computer einstellungen app-einstellungen menüleiste alt datei", en: "desktop computer settings app settings menu bar alt file" },
        anchor: "desktop-app",
        desktopOnly: true,
      },
      {
        title: { de: "Leiste mit Instanzen", en: "Instance rail" },
        keywords: { de: "leiste instanzen profile seitenleiste links kacheln wechseln entladen", en: "rail instances profiles sidebar left tiles switch unload" },
        anchor: "desktop-app",
        desktop: "rail",
      },
      {
        title: { de: "Symbol in Taskleiste und Menüleiste", en: "Tray and menu bar icon" },
        keywords: { de: "symbol icon tray infobereich taskleiste menüleiste hintergrund", en: "icon tray notification area taskbar menu bar background" },
        anchor: "desktop-app",
        desktop: "tray",
      },
      {
        title: { de: "Beim Anmelden starten", en: "Launch at login" },
        keywords: { de: "autostart start anmelden hochfahren ohne fenster", en: "autostart start login startup without window" },
        anchor: "desktop-app",
        desktop: "start",
      },
      {
        title: { de: "Kurzbefehl für Schnell erfassen", en: "Quick capture shortcut" },
        keywords: { de: "schnell erfassen kurzbefehl tastenkürzel tastenkombination global", en: "quick capture shortcut keyboard key combination global hotkey" },
        anchor: "desktop-app",
        desktop: "capture",
      },
      {
        title: { de: "Offline-Platz der Desktop-App", en: "Desktop app offline room" },
        keywords: { de: "offline platz speicher größe grenze warteschlange", en: "offline room storage size limit queue" },
        anchor: "desktop-app",
        desktop: "offline",
      },
      {
        title: { de: "Updates und Beta-Versionen", en: "Updates and beta versions" },
        keywords: { de: "update aktualisieren version beta vorabversion neuigkeiten", en: "update version beta pre-release what's new" },
        anchor: "desktop-app",
        desktop: "updates",
      },
      {
        title: { de: "Speicherort der App-Daten", en: "App data folder" },
        keywords: { de: "speicherort ordner daten festplatte verschieben", en: "storage location folder data disk move" },
        anchor: "desktop-app",
        desktop: "data",
      },
    ],
  },
  // ------------------------------------------------------------- connections
  {
    id: "api",
    area: "settings",
    level: "expert",
    group: "connections",
    icon: "PlugsConnected",
    title: { de: "API & KI-Assistenten", en: "API & AI assistants" },
    description: { de: "Persönliche API-Tokens und KI-Assistenten über MCP.", en: "Personal API tokens and AI assistants over MCP." },
    keywords: { de: "api token schlüssel mcp claude chatgpt cursor n8n home assistant browser-erweiterung", en: "api token key mcp claude chatgpt cursor n8n home assistant browser extension" },
    entries: [
      { title: { de: "Persönliche API-Tokens", en: "Personal API tokens" }, words: { de: "api key api-schlüssel apikey zugriffsschlüssel entwickler", en: "api key apikey access key developer" }, anchor: "tokens" },
      { title: { de: "KI-Assistenten (MCP)", en: "AI assistants (MCP)" }, words: { de: "chatgpt verbinden claude verbinden assistent", en: "connect chatgpt connect claude assistant" }, anchor: "mcp" },
    ],
  },
  {
    id: "webhooks",
    area: "settings",
    level: "expert",
    group: "connections",
    icon: "WebhooksLogo",
    title: { de: "Webhooks", en: "Webhooks" },
    description: { de: "Ereignisse des Arbeitsbereichs an n8n, Slack, Matrix, Teams oder Discord.", en: "The workspace's events to n8n, Slack, Matrix, Teams or Discord." },
    keywords: { de: "webhook n8n home assistant slack matrix teams discord automationen ereignisse chat", en: "webhook n8n home assistant slack matrix teams discord automations events chat" },
    entries: [{ title: { de: "Webhook erstellen", en: "Create webhook" }, words: { de: "automatisieren integration", en: "automate integration" }, anchor: "new" }],
  },
  {
    id: "connections",
    area: "settings",
    level: "normal",
    group: "connections",
    icon: "CalendarBlank",
    title: { de: "Kalender & Issues", en: "Calendars & issues" },
    description: { de: "Google- und Microsoft-Kalender, Apple Kalender, Issues aus GitHub, GitLab und Forgejo/Gitea.", en: "Google and Microsoft calendars, Apple Calendar, GitHub, GitLab and Forgejo/Gitea issues." },
    keywords: { de: "kalender google outlook microsoft github gitlab forgejo gitea codeberg issues synchronisierung", en: "calendar google outlook microsoft github gitlab forgejo gitea codeberg issues sync" },
    entries: [
      { title: { de: "Kalender verbinden", en: "Connect calendar" }, words: { de: "google kalender apple kalender outlook ical termine abgleichen abonnieren", en: "google calendar apple calendar outlook ical sync events subscribe" }, anchor: "calendar" },
      { title: { de: "Kalender auf iPhone, iPad und Mac", en: "Calendars on iPhone, iPad and Mac" }, keywords: { de: "caldav apple kalender profil konfigurationsprofil mobileconfig", en: "caldav apple calendar profile configuration profile mobileconfig" }, anchor: "caldav-profile" },
      { title: { de: "Gerätekalender", en: "Device calendars" }, keywords: { de: "iphone ipad android mac gerät kalender app übernehmen", en: "iphone ipad android mac device calendar app import" }, anchor: "device-calendars" },
      { title: { de: "GitHub, GitLab oder Forgejo verbinden", en: "Connect GitHub, GitLab or Forgejo" }, keywords: { de: "forgejo gitea codeberg", en: "forgejo gitea codeberg" }, anchor: "issues" },
    ],
  },
  {
    // Folders over WebDAV (#1663, components/settings/user/drive.tsx); left
    // out by settingsWithoutDrive while the instance has it switched off.
    id: "drive",
    area: "settings",
    level: "normal",
    group: "connections",
    icon: "HardDrives",
    title: { de: "Netzlaufwerk", en: "Network drive" },
    description: { de: "Ordner in Finder, Windows-Explorer und anderen Apps öffnen, mit App-Passwörtern.", en: "Open folders in Finder, Windows Explorer and other apps, with app passwords." },
    keywords: { de: "netzlaufwerk webdav finder explorer laufwerk ordner dateien verbinden einbinden rclone davfs app-passwort synchronisieren", en: "network drive webdav finder explorer folder files connect mount rclone davfs app password sync" },
    entries: [
      { title: { de: "Adresse des Netzlaufwerks", en: "Address of the network drive" }, keywords: { de: "webdav url server verbinden", en: "webdav url server connect" }, anchor: "drive" },
      { title: { de: "App-Passwörter", en: "App passwords" }, keywords: { de: "webdav passwort erstellen widerrufen gerät", en: "webdav password create revoke device" }, anchor: "drive-passwords" },
    ],
  },
  {
    id: "clipper",
    area: "settings",
    level: "beginner",
    group: "connections",
    icon: "BookmarkSimple",
    title: { de: "Web-Clipper", en: "Web clipper" },
    description: { de: "Webseiten speichern, Lesezeichen importieren, Schnell erfassen.", en: "Save web pages, import bookmarks, quick capture." },
    keywords: { de: "clipper lesezeichen bookmarklet browser erweiterung erfassen chrome web store", en: "clipper bookmarks bookmarklet browser extension capture chrome web store" },
    entries: [
      { title: { de: "Erfassen", en: "Capture" }, keywords: { de: "schnell erfassen datenbank eingang", en: "quick capture database inbox" }, anchor: "capture" },
      { title: { de: "Browser-Lesezeichen importieren", en: "Import browser bookmarks" }, anchor: "bookmarks", level: "normal" },
    ],
  },
  {
    // The building blocks as cards (#836, components/feature-cards.tsx):
    // "Funktionen" was a card of Darstellung & Sprache before 0.13.0
    // (LEGACY_ANCHORS leads appearance/modules here).
    id: "features",
    area: "settings",
    level: "beginner",
    group: "personal",
    icon: "SquaresFour",
    title: { de: "Funktionen", en: "Features" },
    description: { de: "Welche Bausteine du siehst: Whiteboards, Lernkarten, Workflows, KI und mehr.", en: "Which building blocks you see: whiteboards, flashcards, workflows, AI and more." },
    keywords: {
      de: "funktionen module bausteine ausblenden einblenden aufgeräumt übersichtlich lernkarten whiteboards notizbücher pdf anmerkungen journal dashboards workflows draw.io ki ansichten board kalender abgleich zeiterfassung veröffentlichen öffentliche links marketplace erweiterungen formulare besprechungen kommentare",
      en: "features modules building blocks hide show clean tidy flashcards whiteboards notebooks pdf annotation journal dashboards workflows draw.io ai views board calendar sync time tracking publishing public links marketplace plugins forms meetings comments",
    },
    entries: [
      { title: { de: "Funktionen", en: "Features" }, words: { de: "funktionen einschalten ausschalten mehr funktionen aktivieren deaktivieren", en: "turn features on turn features off more features enable disable" }, anchor: "modules" },
      // The feature assistant again (#838, components/feature-assistant.tsx).
      {
        title: { de: "Funktionsassistent", en: "Feature assistant" },
        keywords: { de: "assistent fragen vorschlag was brauche ich einrichten auswahl", en: "assistant questions proposal what do i need set up choose" },
        anchor: "feature-assistant",
      },
    ],
  },
  // --------------------------------------------------------------- workspace
  {
    id: "workspace",
    area: "settings",
    level: "beginner",
    group: "workspace",
    icon: "SlidersHorizontal",
    title: { de: "Allgemein", en: "General" },
    description: { de: "Name und Symbol, Bibliothek, E-Mail-Eingang, Verlassen und Löschen.", en: "Name and icon, library, inbound e-mail, leaving and deleting." },
    keywords: {
      de: "arbeitsbereich name symbol icon emoji bild bibliothek handbuch e-mail-eingang webhook imap verlassen löschen gefahrenzone",
      en: "workspace name icon emoji image library handbook inbound email webhook imap leave delete danger zone",
    },
    entries: [
      { title: { de: "Name & Symbol des Arbeitsbereichs", en: "Workspace name & icon" }, words: { de: "arbeitsbereich umbenennen bild ändern", en: "rename workspace change picture" }, anchor: "identity" },
      {
        title: { de: "Arbeitsbereich als Bibliothek", en: "Workspace as library" },
        keywords: {
          de: "bibliothek regale bücher handbuch wissensbasis wiki ausblenden seitenleiste meine aufgaben journal lernen graph",
          en: "library shelves books handbook knowledge base wiki hide sidebar my tasks journal study graph",
        },
        anchor: "library-mode",
      },
      {
        title: { de: "Verwandte Seiten und Rückverweise für Mitglieder", en: "Related pages and backlinks for members" },
        keywords: {
          de: "verwandte seiten verlinkt von verknüpft von nicht verlinkte erwähnungen rückverweise backlinks standard mitglieder ausblenden",
          en: "related pages linked from unlinked mentions backlinks default members hide",
        },
        anchor: "workspace-discovery",
      },
      {
        title: { de: "Inhaltspflege", en: "Content upkeep" },
        keywords: {
          de: "inhaltspflege archiv archivieren veraltet besitzer prüfung überfällig geprüft wissensbasis",
          en: "content manager upkeep archive stale owner review overdue verified knowledge base",
        },
        anchor: "content-upkeep",
      },
      { title: { de: "E-Mail-Eingang", en: "Inbound e-mail" }, keywords: { de: "weiterleiten mailgun postmark", en: "forward mailgun postmark" }, anchor: "inbound-mail", level: "expert" },
      { title: { de: "Arbeitsbereich verlassen", en: "Leave workspace" }, anchor: "danger" },
      { title: { de: "Arbeitsbereich löschen", en: "Delete workspace" }, anchor: "danger" },
    ],
  },
  {
    id: "look",
    area: "settings",
    level: "normal",
    group: "workspace",
    icon: "PaintBrush",
    title: { de: "Erscheinungsbild", en: "Appearance" },
    description: { de: "Akzentfarbe, Hintergrund und Schriften für alle im Arbeitsbereich.", en: "Accent colour, background and typefaces for everyone in the workspace." },
    keywords: {
      de: "erscheinungsbild design aussehen farbe akzentfarbe hintergrund schrift schriftart font eigene schrift hochladen branding corporate design",
      en: "appearance design look colour color accent background font typeface own font upload branding corporate design",
    },
    entries: [
      { title: { de: "Akzentfarbe", en: "Accent colour" }, words: { de: "farben ändern markenfarbe", en: "change colours colors brand colour" }, keywords: { de: "farbe", en: "colour color" }, anchor: "look-colours" },
      { title: { de: "Logo und Symbol", en: "Logo and icon" }, keywords: { de: "logo favicon symbol branding geteilte links veröffentlichungen", en: "logo favicon icon branding shared links publications" }, anchor: "look-branding" },
      { title: { de: "Schriften", en: "Typefaces" }, keywords: { de: "schriftart font", en: "font" }, anchor: "look-fonts" },
      { title: { de: "Eigene Schriften", en: "Own fonts" }, keywords: { de: "hochladen woff2 ttf otf", en: "upload woff2 ttf otf" }, anchor: "look-uploads" },
    ],
  },
  {
    id: "printpresets",
    area: "settings",
    level: "normal",
    group: "workspace",
    icon: "Printer",
    title: { de: "Druckvorlagen", en: "Print presets" },
    description: { de: "Einstellungen für Drucken und PDF, die alle im Arbeitsbereich wählen können.", en: "Print and PDF settings that everyone in the workspace can pick." },
    keywords: {
      de: "drucken pdf druckvorlage vorlage seitenzahlen titelbild tags eigenschaften inhaltsverzeichnis titelseite schrift links papier a4 letter pdf-vorlage typst",
      en: "print pdf print preset preset page numbers cover tags properties table of contents title page font links paper a4 letter pdf template typst",
    },
    entries: [
      { title: { de: "Standardvorlage", en: "Default preset" }, anchor: "workspace-print-presets" },
      { title: { de: "PDF-Vorlagen", en: "PDF templates" }, anchor: "workspace-pdf-templates" },
    ],
  },
  {
    id: "print",
    area: "settings",
    level: "normal",
    group: "personal",
    icon: "Printer",
    title: { de: "Drucken / PDF", en: "Print / PDF" },
    description: { de: "Deine Druckvorlagen: was beim Drucken und im PDF erscheint und wie es aussieht.", en: "Your print presets: what appears in print and PDF and how it looks." },
    keywords: {
      de: "drucken pdf druckvorlage vorlage seitenzahlen titelbild icon tags eigenschaften schrift links papier",
      en: "print pdf print preset preset page numbers cover icon tags properties font links paper",
    },
    entries: [{ title: { de: "Meine Druckvorlagen", en: "My print presets" }, anchor: "print-presets" }],
  },
  {
    id: "autolinks",
    area: "settings",
    level: "expert",
    group: "workspace",
    icon: "LinkSimple",
    title: { de: "Automatische Links", en: "Automatic links" },
    description: { de: "Muster wie ABC-123 beim Tippen und Einfügen zu Links machen.", en: "Turn patterns like ABC-123 into links while typing and pasting." },
    keywords: {
      de: "automatische links autolink verlinken regex regulärer ausdruck muster vorlage ticket jira github issue linkify",
      en: "automatic links autolink linkify regex regular expression pattern template ticket jira github issue",
    },
    entries: [
      { title: { de: "Regeln für automatische Links", en: "Automatic link rules" }, anchor: "link-rules" },
      { title: { de: "Regeln ausprobieren", en: "Try the rules" }, anchor: "link-rules-test" },
    ],
  },
  {
    id: "members",
    area: "settings",
    level: "beginner",
    group: "workspace",
    icon: "UsersThree",
    title: { de: "Mitglieder", en: "Members" },
    description: { de: "Wer zum Arbeitsbereich gehört, mit welcher Rolle, und wer eingeladen ist.", en: "Who belongs to the workspace, in which role, and who is invited." },
    words: { de: "team personen nutzer", en: "team people users" },
    keywords: { de: "mitglieder einladen einladung rolle gast eigentümer entfernen", en: "members invite invitation role guest owner remove" },
    entries: [
      { title: { de: "Mitglied einladen", en: "Invite member" }, words: { de: "einladen personen hinzufügen freunde familie kollegen team", en: "invite people add people friends family colleagues team" }, anchor: "members" },
      { title: { de: "Ausstehende Einladungen", en: "Pending invitations" }, keywords: { de: "einladungslink", en: "invitation link" }, anchor: "invitations" },
    ],
  },
  {
    id: "groups",
    area: "settings",
    level: "normal",
    group: "workspace",
    icon: "ShieldCheck",
    title: { de: "Gruppen & Rechte", en: "Groups & permissions" },
    description: { de: "Gruppen bilden, SSO-Gruppen zuordnen und Zugriff auf Bereiche geben.", en: "Form groups, map SSO groups and give access to spaces." },
    keywords: { de: "gruppen rechte berechtigungen sso zugriff sichtbarkeit", en: "groups permissions sso access visibility" },
    entries: [
      { title: { de: "SSO-Gruppen zuordnen", en: "Map SSO groups" }, anchor: "sso", level: "expert" },
      { title: { de: "Zugriff auf Bereiche", en: "Access to spaces" }, words: { de: "zugriffsrechte wer darf was sehen", en: "access rights who can see what" }, keywords: { de: "privat sichtbarkeit", en: "private visibility" }, anchor: "access" },
    ],
  },
  {
    id: "spaces",
    area: "settings",
    level: "beginner",
    group: "workspace",
    icon: "FolderSimple",
    title: { de: "Bereiche", en: "Spaces" },
    description: { de: "Bereiche erstellen, umbenennen, freigeben und ihr Aussehen festlegen.", en: "Create, rename and share spaces and set their appearance." },
    keywords: { de: "bereiche teamspace privat freigeben farbe", en: "spaces teamspace private share colour" },
  },
  {
    id: "tags",
    area: "settings",
    level: "normal",
    group: "workspace",
    icon: "Tag",
    title: { de: "Tags & Eigenschaften", en: "Tags & properties" },
    description: { de: "Tags und Seiteneigenschaften des Arbeitsbereichs: umbenennen, einfärben, zusammenführen.", en: "The workspace's tags and page properties: rename, colour, merge." },
    keywords: { de: "tags schlagwörter etiketten eigenschaften felder metadaten farbe zusammenführen", en: "tags labels properties fields metadata colour merge" },
    entries: [
      { title: { de: "Tags", en: "Tags" }, anchor: "tags" },
      { title: { de: "Seiteneigenschaften", en: "Page properties" }, anchor: "properties" },
    ],
  },
  {
    id: "extensions",
    area: "settings",
    level: "expert",
    group: "workspace",
    icon: "PuzzlePiece",
    title: { de: "Block-Erweiterungen", en: "Block extensions" },
    description: { de: "Flowlets und eigene Blocktypen von freigegebenen Webadressen.", en: "Flowlets and own block types from allowed web addresses." },
    keywords: { de: "erweiterungen plugins blöcke flowlets eigene blöcke zip", en: "extensions plugins blocks flowlets custom blocks zip" },
    entries: [{ title: { de: "Flowlets", en: "Flowlets" }, keywords: { de: "hochladen zip versionen eigene blöcke", en: "upload zip versions custom blocks" }, anchor: "flowlets" }],
  },
  {
    id: "data",
    area: "settings",
    level: "beginner",
    group: "workspace",
    icon: "Database",
    title: { de: "Import & Export", en: "Import & export" },
    description: { de: "Importieren, exportieren, Archive wiederherstellen und der Papierkorb.", en: "Import, export, restore archives and the trash." },
    keywords: { de: "export import zip json markdown pdf epub notion appflowy jira trello affine confluence evernote google docs goodnotes notizbuch obsidian backup sicherung wiederherstellen papierkorb aufbewahrung versionen", en: "export import zip json markdown pdf epub notion appflowy jira trello affine confluence evernote google docs goodnotes notebook obsidian backup restore trash retention versions" },
    entries: [
      { title: { de: "Aus Notion, AppFlowy, Confluence, Evernote oder Obsidian importieren", en: "Import from Notion, AppFlowy, Confluence, Evernote or Obsidian" }, words: { de: "umziehen daten übernehmen wechseln", en: "migrate move my data switch" }, keywords: { de: "google docs markdown zip", en: "google docs markdown zip" }, anchor: "import" },
      { title: { de: "Direkt aus Notion importieren (Integrations-Token)", en: "Import straight from Notion (integration token)" }, keywords: { de: "notion api token integration verbindung importbericht", en: "notion api token integration connection import report" }, anchor: "import-tools" },
      { title: { de: "Aus GoodNotes importieren", en: "Import from GoodNotes" }, keywords: { de: "pdf notizbuch handschrift ipad", en: "pdf notebook handwriting ipad" }, anchor: "import" },
      { title: { de: "Aus Jira oder Trello importieren", en: "Import from Jira or Trello" }, anchor: "import" },
      { title: { de: "Slack-Export importieren", en: "Import a Slack export" }, keywords: { de: "chat kanäle nachrichten zip", en: "chat channels messages zip" }, anchor: "slack", level: "normal" },
      { title: { de: "Vorlage aus Datei importieren", en: "Import template from file" }, keywords: { de: "marketplace flowplan-template", en: "marketplace flowplan-template" }, anchor: "marketplace-file", level: "normal" },
      { title: { de: "Arbeitsbereich exportieren", en: "Export workspace" }, words: { de: "daten herunterladen alles sichern backup sicherung", en: "download my data back up everything backup" }, anchor: "export" },
      { title: { de: "Bereich als Markdown exportieren", en: "Export space as Markdown" }, keywords: { de: "pdf epub e-book", en: "pdf epub e-book" }, anchor: "export" },
      { title: { de: "Flowplan-Archiv wiederherstellen", en: "Restore a Flowplan archive" }, words: { de: "backup einspielen sicherungskopie", en: "restore a backup backup copy" }, keywords: { de: "backup importieren sicherung", en: "import backup" }, anchor: "backups", level: "normal" },
      { title: { de: "Papierkorb & Aufbewahrung", en: "Trash & retention" }, words: { de: "gelöschte seiten wiederherstellen papierkorb leeren", en: "deleted pages recover undelete recycle bin empty trash" }, anchor: "trash" },
    ],
  },
  {
    id: "meetings",
    area: "settings",
    level: "normal",
    group: "workspace",
    icon: "Microphone",
    title: { de: "Besprechungen", en: "Meetings" },
    description: { de: "Anweisungen für Zusammenfassungen, Aufbewahrung des Audios und Einwilligung.", en: "Instructions for summaries, keeping the audio and consent." },
    keywords: {
      de: "besprechung meeting protokoll aufnahme transkript zusammenfassung audio aufbewahren löschen einwilligung zustimmung dsgvo",
      en: "meeting minutes recording transcript summary audio retention delete consent gdpr",
    },
    entries: [
      { title: { de: "Sprachen der Besprechungen", en: "Meeting languages" }, keywords: { de: "sprache zusammenfassung erkennung spanisch", en: "language summary detection spanish" }, anchor: "languages" },
      { title: { de: "Einwilligung erforderlich", en: "Consent required" }, anchor: "consent" },
      { title: { de: "Audio aufbewahren", en: "Keep audio" }, anchor: "audio" },
    ],
  },
  {
    // One's own booking page (#1655, components/settings/user/appointments.tsx).
    id: "appointments",
    area: "settings",
    level: "normal",
    group: "workspace",
    icon: "CalendarPlus",
    title: { de: "Terminbuchung", en: "Appointments" },
    description: { de: "Deine Buchungsseite: Andere wählen eine freie Zeit in deinem Kalender.", en: "Your booking page: others choose a free time in your calendar." },
    keywords: {
      de: "terminbuchung termin buchen buchungsseite terminart team sprechstunde verfügbarkeit freie zeiten calendly link kalender google outlook caldav",
      en: "appointments appointment book booking page type team office hours availability free times scheduling calendly link calendar google outlook caldav",
    },
    entries: [
      { title: { de: "Deine Buchungsseite", en: "Your booking page" }, keywords: { de: "adresse link einschalten", en: "address link switch on" }, anchor: "appointment-page" },
      { title: { de: "Terminarten", en: "Appointment types" }, keywords: { de: "dauer zeiten ort fragen erinnerung", en: "length times place questions reminder" }, anchor: "appointment-types" },
      { title: { de: "Deine Kalender", en: "Your calendars" }, keywords: { de: "belegt eintragen google outlook microsoft caldav verbinden", en: "busy enter google outlook microsoft caldav connect" }, anchor: "appointment-calendars" },
      { title: { de: "Team-Buchungsseiten", en: "Team booking pages" }, keywords: { de: "team gemeinsam reihum mitglieder", en: "team together in turn members" }, anchor: "appointment-teams" },
      { title: { de: "Einmal-Links", en: "One-time links" }, keywords: { de: "einzelne buchung zurückziehen", en: "single booking withdraw" }, anchor: "appointment-links" },
      { title: { de: "Auf deiner Website", en: "On your website" }, keywords: { de: "einbetten iframe homepage webseite", en: "embed iframe homepage site" }, anchor: "appointment-websites" },
      { title: { de: "Vergangene Buchungen", en: "Past bookings" }, keywords: { de: "nicht erschienen no-show", en: "did not show up no-show" }, anchor: "appointment-past" },
      { title: { de: "Deine Zahlen", en: "Your numbers" }, keywords: { de: "statistik buchungen absagen monat", en: "statistics bookings cancellations month" }, anchor: "appointment-numbers" },
    ],
  },
  {
    id: "time",
    area: "settings",
    level: "normal",
    group: "workspace",
    icon: "Timer",
    title: { de: "Zeiten", en: "Time" },
    description: { de: "Erfasste Zeiten aller Datenbanken auswerten, abrechnen und exportieren.", en: "Report, bill and export the time tracked in all databases." },
    words: { de: "arbeitszeit stundenzettel stoppuhr", en: "working hours timesheet stopwatch" },
    keywords: { de: "zeiterfassung stunden abrechnung bericht", en: "time tracking hours billing report" },
  },
  {
    // Building blocks switched off for the workspace by its owners (#836,
    // lib/workspace-modules.ts).
    id: "workspacefeatures",
    area: "settings",
    level: "normal",
    group: "workspace",
    icon: "SquaresFour",
    title: { de: "Funktionen", en: "Features" },
    description: { de: "Was in diesem Arbeitsbereich erstellt werden kann – für alle Mitglieder.", en: "What can be created in this workspace – for every member." },
    keywords: {
      de: "funktionen module bausteine ausschalten arbeitsbereich mitglieder lernkarten whiteboards ki workflows veröffentlichen kommentare",
      en: "features modules building blocks switch off workspace members flashcards whiteboards ai workflows publishing comments",
    },
    entries: [{ title: { de: "Funktionen dieses Arbeitsbereichs", en: "Features of this workspace" }, anchor: "workspace-modules" }],
  },
  // -------------------------------------------------------------------- help
  {
    id: "about",
    area: "settings",
    level: "beginner",
    group: "help",
    icon: "Info",
    title: { de: "Über Flowplan", en: "About Flowplan" },
    description: { de: "Version, Lizenz und Quellcode, Links zu Hilfe und Community.", en: "Version, licence and source code, links to help and community." },
    keywords: {
      de: "über info version build commit beta release lizenz agpl quellcode source github website dokumentation hilfe discord community fehler melden bug unterstützen sponsor spenden",
      en: "about info version build commit beta release licence license agpl source code github website documentation help discord community report bug support sponsor donate",
    },
    entries: [
      { title: { de: "Version", en: "Version" }, words: { de: "welche version aktualisieren neueste version", en: "which version upgrade latest version" }, keywords: { de: "build commit beta release update", en: "build commit beta release update" }, anchor: "version" },
      { title: { de: "Lizenz & Quellcode", en: "Licence & source code" }, keywords: { de: "lizenz agpl quellcode source github", en: "licence license agpl source code github" }, anchor: "licence" },
      { title: { de: "Für Bug-Report kopieren", en: "Copy for bug report" }, keywords: { de: "bug report fehlerbericht installation details diagnose kopieren zwischenablage gerät browser", en: "bug report installation details diagnostics copy clipboard device browser" }, anchor: "bug-report" },
      { title: { de: "Begriffe für Umsteiger", en: "Terms for switchers" }, keywords: { de: "begriffe glossar umzug umsteigen notion affine obsidian anytype evernote confluence bookstack wie heißt", en: "terms glossary moving switching notion affine obsidian anytype evernote confluence bookstack what is it called" }, anchor: "glossary" },
      { title: { de: "Fehler melden", en: "Report a bug" }, words: { de: "support kontakt problem funktioniert nicht feedback", en: "support contact problem not working feedback" }, keywords: { de: "bug issue github", en: "bug issue github" }, anchor: "bug" },
      { title: { de: "Flowplan unterstützen", en: "Support Flowplan" }, keywords: { de: "unterstützen sponsor spenden github sponsors", en: "support sponsor donate github sponsors" }, anchor: "support" },
    ],
  },
  // ------------------------------------------------------------------ admin
  {
    id: "users",
    area: "admin",
    group: "people",
    icon: "Users",
    title: { de: "Benutzer", en: "Users" },
    description: { de: "Konten der Instanz: Status, Grenzen, Sitzungen, Sperren und Löschen.", en: "Accounts of the instance: state, limits, sessions, blocking and deleting." },
    words: { de: "nutzer mitarbeiter accounts verwalten", en: "staff manage accounts" },
    keywords: { de: "benutzer konten personen sperren deaktivieren aktivieren inaktiv sitzungen admin grenzen speicher passwort zurücksetzen löschen", en: "users accounts people block disable enable inactive sessions admin limits storage reset password delete" },
    entries: [
      { title: { de: "Konto deaktivieren", en: "Disable account" }, keywords: { de: "sperren", en: "block lock" } },
      { title: { de: "Grenzen einer Person", en: "Limits of a person" }, keywords: { de: "speicher upload", en: "storage upload" } },
      { title: { de: "Link zum Zurücksetzen des Passworts", en: "Password reset link" } },
      { title: { de: "Konten zusammenführen", en: "Merge accounts" }, keywords: { de: "doppelt duplikat sso verbinden", en: "duplicate sso link merge" } },
      { title: { de: "Einstellungsstufe einer Person", en: "Settings level of a person" }, keywords: { de: "stufe einsteiger normal experte", en: "level beginner normal expert" } },
      { title: { de: "Unbestätigte Konten zur Löschung vormerken", en: "Mark unconfirmed accounts for deletion" }, keywords: { de: "e-mail unbestätigt spam löschen", en: "e-mail unconfirmed spam delete" } },
    ],
  },
  {
    id: "signin",
    area: "admin",
    group: "people",
    icon: "Key",
    title: { de: "Anmeldung & SSO", en: "Sign-in & SSO" },
    description: { de: "Registrierung, Zwei-Faktor-Pflicht, Sitzungsdauer, SSO mit Gruppen, SCIM und LDAP.", en: "Sign-up, required two-factor, session lifetime, SSO with groups, SCIM and LDAP." },
    keywords: { de: "registrierung anmeldung zwei-faktor 2fa sso oidc keycloak scim ldap verzeichnis gruppen zuordnen inaktive konten arbeitsbereiche erstellen", en: "sign-up registration sign-in two-factor 2fa sso oidc keycloak scim ldap directory groups mapping inactive accounts create workspaces" },
    entries: [
      { title: { de: "Registrierung mit E-Mail und Passwort", en: "Sign-up with e-mail and password" }, words: { de: "registrieren neue nutzer konto erstellen", en: "register signup new users create an account" }, anchor: "registration" },
      { title: { de: "Inaktive Konten sperren", en: "Block inactive accounts" }, anchor: "registration" },
      { title: { de: "Unbestätigte Konten automatisch vormerken", en: "Automatically mark unconfirmed accounts" }, keywords: { de: "e-mail unbestätigt spam löschen", en: "e-mail unconfirmed spam delete" }, anchor: "registration" },
      { title: { de: "Zwei-Faktor-Anmeldung verlangen", en: "Require two-factor sign-in" }, keywords: { de: "2fa", en: "2fa" }, anchor: "two-factor" },
      { title: { de: "Notfallzugriff erlauben", en: "Allow emergency access" }, keywords: { de: "vertrauensperson notfall", en: "trusted contact emergency" }, anchor: "emergency" },
      { title: { de: "Nachricht bei Inaktivität erlauben", en: "Allow inactivity messages" }, keywords: { de: "totmannschalter inaktivität", en: "dead man's switch inactivity" }, anchor: "deadman" },
      { title: { de: "Sitzungen", en: "Sessions" }, keywords: { de: "sitzungsdauer angemeldet bleiben abgemeldet timeout apps gerät merken", en: "session lifetime stay signed in signed out timeout apps remember device" }, anchor: "sessions" },
      { title: { de: "SSO-Gruppen zentral zuordnen", en: "Map SSO groups centrally" }, anchor: "sso-groups" },
      { title: { de: "SCIM-Token", en: "SCIM tokens" }, anchor: "scim" },
      { title: { de: "LDAP-Verzeichnis", en: "LDAP directory" }, anchor: "ldap" },
      { title: { de: "Kontakte aus LDAP", en: "Contacts from LDAP" }, keywords: { de: "kontakte adressbuch ou organisationseinheit", en: "contacts address book ou organisational organizational unit" }, anchor: "ldap-contacts" },
    ],
  },
  {
    id: "workspaces",
    area: "admin",
    group: "people",
    icon: "Stack",
    title: { de: "Arbeitsbereiche", en: "Workspaces" },
    description: { de: "Alle Arbeitsbereiche mit Belegung und eigenem Speicherkontingent.", en: "All workspaces with usage and own storage quota." },
    keywords: { de: "arbeitsbereiche kontingent speicher belegung voll", en: "workspaces quota storage usage full" },
  },
  {
    id: "storage",
    area: "admin",
    group: "data",
    icon: "HardDrives",
    title: { de: "Speicher & Sicherung", en: "Storage & backup" },
    description: { de: "Belegung, S3, Litestream, geplante Sicherung und die Sicherung der gesamten Instanz.", en: "Usage, S3, Litestream, scheduled backup and the backup of the whole instance." },
    keywords: { de: "speicher s3 bucket litestream sicherung backup stündlich aufbewahren wiederherstellen restore herunterladen sftp", en: "storage s3 bucket litestream backup hourly keep restore download sftp" },
    entries: [
      { title: { de: "Überblick der Sicherung", en: "Backup overview" }, keywords: { de: "ziel zeitplan letzte sicherung enthalten aufbewahrung schlüssel", en: "target schedule last backup included retention keys" }, anchor: "backup-overview" },
      { title: { de: "Vorhandene Sicherungen", en: "Existing backups" }, keywords: { de: "liste prüfen wiederherstellen lokal datenordner sftp s3", en: "list verify restore local data folder sftp s3" }, anchor: "backup-list" },
      { title: { de: "Geplante Sicherung", en: "Scheduled backup" }, keywords: { de: "täglich stündlich jetzt sichern", en: "daily hourly back up now" }, anchor: "backup" },
      { title: { de: "SFTP-Ziel", en: "SFTP target" }, keywords: { de: "sftp ssh server hostschlüssel nas smb nfs", en: "sftp ssh server host key nas smb nfs" }, anchor: "sftp-backup" },
      { title: { de: "Sicherung der gesamten Instanz", en: "Backup of the whole instance" }, anchor: "instance-backup" },
      { title: { de: "Aus Sicherung wiederherstellen", en: "Restore from backup" }, anchor: "restore" },
    ],
  },
  {
    id: "limits",
    area: "admin",
    group: "data",
    icon: "Gauge",
    title: { de: "Grenzen & Aufbewahrung", en: "Limits & retention" },
    description: { de: "Standard-Kontingente, größte Datei und wie lange Versionen bleiben.", en: "Default quotas, largest file and how long versions are kept." },
    keywords: { de: "grenzen kontingent speicher upload datei größe versionen aufbewahrung standard workflows gruppe", en: "limits quota storage upload file size versions retention default workflows group" },
    entries: [
      { title: { de: "Größte Datei beim Hochladen", en: "Largest upload" }, anchor: "storage-limits" },
      { title: { de: "Speicher je Arbeitsbereich", en: "Storage per workspace" }, anchor: "storage-limits" },
      { title: { de: "Link für mehr Speicher oder KI", en: "Link for more storage or AI" }, anchor: "storage-limits" },
      { title: { de: "Grenzen pro Gruppe", en: "Limits per group" }, keywords: { de: "gruppe scim ldap sso verzeichnis speicher arbeitsbereiche upload", en: "group scim ldap sso directory storage workspaces upload" }, anchor: "group-limits" },
      { title: { de: "Export / Import", en: "Export / import" }, keywords: { de: "tarife pläne datei json import export abrechnung ki kontingent modell", en: "plans file json import export billing ai quota model" }, anchor: "limits-file" },
      { title: { de: "Versionen aufbewahren", en: "Keep versions" }, anchor: "retention" },
      { title: { de: "Versionen je Datei", en: "Versions per file" }, keywords: { de: "dateiversionen frühere versionen anzahl tage", en: "file versions earlier versions number days" }, anchor: "retention" },
      { title: { de: "Workflows", en: "Workflows" }, keywords: { de: "automation läufe ablauf grenzen warteschlange", en: "automation runs flow limits queue" }, anchor: "workflows" },
      {
        title: { de: "KI-Tokens pro Workflow und Tag", en: "AI tokens per workflow per day" },
        keywords: { de: "ki budget tokens workflow tag kontingent knoten", en: "ai budget tokens workflow day quota nodes" },
        anchor: "workflow-ai-tokens",
      },
    ],
  },
  {
    id: "export",
    area: "admin",
    group: "data",
    icon: "FileArrowDown",
    title: { de: "Markdown- & Git-Export", en: "Markdown & Git export" },
    description: { de: "Eine lesbare Kopie gewählter Seiten außerhalb von Flowplan.", en: "A readable copy of chosen pages outside Flowplan." },
    keywords: { de: "markdown export git repository forgejo gitea github", en: "markdown export git repository forgejo gitea github" },
  },
  {
    id: "mail",
    area: "admin",
    group: "services",
    icon: "EnvelopeSimple",
    title: { de: "E-Mail", en: "E-mail" },
    description: { de: "Versand über SMTP, die Warteschlange und eine Test-E-Mail.", en: "Sending over SMTP, the queue and a test e-mail." },
    words: { de: "mailserver absender postausgang", en: "mail server sender outgoing mail" },
    keywords: { de: "e-mail smtp versand test warteschlange aufgegeben", en: "email smtp sending test queue given up" },
    entries: [
      { title: { de: "Test-E-Mail senden", en: "Send test email" }, anchor: "test" },
      // #1208: shown while there are given-up e-mails.
      { title: { de: "Aufgegebene E-Mails", en: "Given-up e-mails" }, keywords: { de: "fehlgeschlagen erneut senden erledigt verwerfen", en: "failed send again resolved discard" }, anchor: "given-up" },
    ],
  },
  {
    id: "push",
    area: "admin",
    group: "services",
    icon: "BellRinging",
    title: { de: "Push-Benachrichtigungen", en: "Push notifications" },
    description: { de: "Push-Relay für die Apps, Erreichbarkeit, Expo, Web Push und Zustellungen.", en: "Push relay for the apps, reachability, Expo, Web Push and deliveries." },
    keywords: {
      de: "push relay push-relay push.flowplan.org apps iphone android erreichbarkeit healthz well-known signaturschlüssel schlüssel wechseln rotieren expo web push vapid zustellung testbenachrichtigung",
      en: "push relay push.flowplan.org apps iphone android reachability healthz well-known signing key rotate expo web push vapid delivery test notification",
    },
    entries: [
      { title: { de: "Push-Relay", en: "Push relay" }, keywords: { de: "erreichbar app_url", en: "reachable app_url" }, anchor: "relay" },
      { title: { de: "Signaturschlüssel wechseln", en: "Rotate the signing key" }, keywords: { de: "rotieren", en: "rotation" }, anchor: "keys" },
      { title: { de: "Zustellungen der letzten 24 Stunden", en: "Deliveries of the last 24 hours" }, anchor: "deliveries" },
      { title: { de: "Expo und Web Push", en: "Expo and Web Push" }, keywords: { de: "vapid mobile_push", en: "vapid mobile_push" }, anchor: "channels" },
    ],
  },
  {
    id: "messengers",
    area: "admin",
    group: "services",
    icon: "ChatCircleDots",
    title: { de: "Chat-Apps", en: "Chat apps" },
    description: { de: "Telegram, Gotify, ntfy und Matrix für Benachrichtigungen: erlaubte Dienste, Server und der Telegram-Bot der Instanz.", en: "Telegram, Gotify, ntfy and Matrix for notifications: allowed services, servers and the instance's Telegram bot." },
    keywords: {
      de: "chat-apps messenger telegram bot gotify ntfy matrix benachrichtigungen server adressen erlauben sperren api relay",
      en: "chat apps messenger telegram bot gotify ntfy matrix notifications server addresses allow block api relay",
    },
    entries: [
      { title: { de: "Erlaubte Dienste", en: "Allowed services" }, anchor: "services" },
      { title: { de: "Telegram-Bot der Instanz", en: "Instance Telegram bot" }, keywords: { de: "bot token api-adresse", en: "bot token api address" }, anchor: "bot" },
      { title: { de: "Server-Adressen", en: "Server addresses" }, keywords: { de: "eigene server einschränken", en: "own servers restrict" }, anchor: "hosts" },
    ],
  },
  {
    id: "displays",
    area: "admin",
    group: "services",
    icon: "Monitor",
    title: { de: "Displays", en: "Displays" },
    description: { de: "Fernseher und Tablets koppeln, ihre Inhalte und Zeiten festlegen.", en: "Pair TVs and tablets, set what they show and when." },
    keywords: {
      de: "displays bildschirm fernseher tv apple tv tablet raumdisplay türschild signage koppeln code qr playlist zeitplan nachricht büro",
      en: "displays screen television tv apple tv tablet room display door sign signage pair code qr playlist schedule message office",
    },
    entries: [
      { title: { de: "Display koppeln", en: "Pair a display" }, keywords: { de: "code qr fernseher", en: "code qr tv" }, anchor: "pair" },
      { title: { de: "Gekoppelte Displays", en: "Paired displays" }, keywords: { de: "online offline playlist zeitplan nachricht", en: "online offline playlist schedule message" }, anchor: "display-list" },
    ],
  },
  {
    id: "rooms",
    area: "admin",
    group: "services",
    icon: "MapPin",
    title: { de: "Räume", en: "Rooms" },
    description: { de: "Besprechungsräume mit Ausstattung, wer sie bucht, externe Kalender, Einchecken und spontane Buchungen am Display.", en: "Meeting rooms with their equipment, who books them, external calendars, check-in and booking on the spot at the display." },
    keywords: {
      de: "räume raum besprechungsraum meetingraum konferenzraum buchen buchung ausstattung plätze einchecken check-in display belegt frei externer raumkalender caldav ical ics",
      en: "rooms room meeting room conference room book booking equipment seats check in check-in display taken free external room calendar caldav ical ics",
    },
    entries: [{ title: { de: "Räume", en: "Rooms" }, anchor: "list" }],
  },
  {
    id: "ai",
    area: "admin",
    group: "services",
    icon: "Sparkle",
    title: { de: "KI", en: "AI" },
    description: { de: "Anbieter, wer KI nutzen darf und welche Funktionen es gibt.", en: "Provider, who may use AI and which features exist." },
    keywords: { de: "ki anbieter ollama openai funktionen zugriff semantische suche", en: "ai provider ollama openai features access semantic search" },
    entries: [
      {
        title: { de: "Eigene Anweisungen", en: "Custom instructions" },
        keywords: { de: "anweisungen systemprompt sprache stil ton schreibweise alle", en: "instructions system prompt language style tone spelling everyone" },
        anchor: "ai-instructions",
      },
      {
        title: { de: "Kontingente", en: "Quotas" },
        keywords: { de: "kontingent limit grenze tokens kosten zeitzone woche hinweis workflows", en: "quota limit tokens cost time zone week warning workflows" },
        anchor: "quotas",
      },
      {
        title: { de: "Grenzen je Instanz, Gruppe und Person", en: "Limits per instance, group and person" },
        keywords: { de: "kontingent standard gruppe rolle gäste administratoren ausgenommen ausnahme tag woche monat jahr", en: "quota default group role guests administrators exempt exception day week month year" },
        anchor: "quota-limits",
      },
      {
        title: { de: "KI-Nutzung je Person, Gruppe und Modell", en: "AI usage per person, group and model" },
        keywords: { de: "kontingent verbrauch übrig tokens kosten", en: "quota usage left tokens cost" },
        anchor: "quota-usage",
      },
    ],
  },
  {
    id: "extensions",
    area: "admin",
    group: "services",
    icon: "PuzzlePiece",
    title: { de: "Erweiterungen & Domains", en: "Extensions & domains" },
    description: { de: "Woher Block-Erweiterungen kommen dürfen, eigene Domains für Veröffentlichungen, der Marketplace, Google- und Nextcloud-Einbettungen, der Office-Server, Netzlaufwerke und die Bildbibliothek.", en: "Where block extensions may come from, custom domains for publications, the marketplace, Google and Nextcloud embeds, the office server, network drives and the image library." },
    keywords: { de: "erweiterungen plugins blöcke https domains eigene domain veröffentlichen dns marketplace vorlagen google drive docs maps nextcloud einbettungen bildbibliothek pexels pixabay openverse fotos cover", en: "extensions plugins blocks https domains custom domain publish dns marketplace templates google drive docs maps nextcloud embeds image library pexels pixabay openverse photos cover" },
    entries: [
      { title: { de: "Block-Erweiterungen von jeder HTTPS-Adresse", en: "Block extensions from any HTTPS address" }, anchor: "plugins" },
      { title: { de: "Flowlets", en: "Flowlets" }, keywords: { de: "eigene blöcke netzwerk sperren", en: "custom blocks network block" }, anchor: "flowlets" },
      { title: { de: "Eigene Domains für Veröffentlichungen", en: "Custom domains for publications" }, anchor: "domains" },
      { title: { de: "Marketplace", en: "Marketplace" }, keywords: { de: "vorlagen veröffentlichen teilen ausschalten", en: "templates publish share switch off" }, anchor: "marketplace" },
      { title: { de: "Google-Einbettungen erlauben", en: "Allow Google embeds" }, keywords: { de: "google drive docs tabellen präsentationen formulare maps karten einbetten datenschutz", en: "google drive docs sheets slides forms maps my maps embed privacy" }, anchor: "google-embeds" },
      { title: { de: "Nextcloud-Server", en: "Nextcloud servers" }, keywords: { de: "nextcloud freigabe freigabelink cloud einbetten selbst gehostet dateien", en: "nextcloud share share link cloud embed self-hosted files" }, anchor: "nextcloud-embeds" },
      { title: { de: "Office-Dateien bearbeiten", en: "Editing office files" }, keywords: { de: "office collabora onlyoffice wopi word excel powerpoint opendocument docx xlsx pptx odt bearbeiten office-server", en: "office collabora onlyoffice wopi word excel powerpoint opendocument docx xlsx pptx odt edit office server" }, anchor: "office-server" },
      { title: { de: "Ordner als Netzlaufwerk (WebDAV)", en: "Folders as a network drive (WebDAV)" }, keywords: { de: "webdav netzlaufwerk finder explorer rclone laufwerk app-passwort", en: "webdav network drive finder explorer rclone mount app password" }, anchor: "webdav" },
      { title: { de: "Bildbibliothek", en: "Image library" }, keywords: { de: "pexels pixabay openverse anbieter fotos cover titelbild api-schlüssel lizenz", en: "pexels pixabay openverse provider photos cover api key licence license" }, anchor: "image-library" },
    ],
  },
  {
    id: "threats",
    area: "admin",
    group: "security",
    icon: "ShieldCheck",
    title: { de: "Angriffe & Vorfälle", en: "Threats & incidents" },
    description: { de: "Vorfälle, Anmeldeversuche, Sperren, Sitzungen und offene Zugänge – mit dem, was zu tun ist.", en: "Incidents, sign-in attempts, blocks, sessions and open ways in – with what to do." },
    keywords: {
      de: "sicherheit angriff vorfall brute force passwort raten credential stuffing sperren blockieren ip adresse netz sitzungen abmelden token freigabelinks öffentlich siem log otel opentelemetry prometheus fail2ban crowdsec erkennung",
      en: "security attack incident brute force password guessing credential stuffing block ip address network sessions sign out tokens share links public siem log otel opentelemetry prometheus fail2ban crowdsec detection",
    },
    entries: [
      { title: { de: "Vorfälle", en: "Incidents" }, anchor: "incidents" },
      { title: { de: "Adressen mit Fehlversuchen", en: "Addresses with failures" }, anchor: "addresses" },
      { title: { de: "Sicherheitsereignisse", en: "Security events" }, keywords: { de: "export csv json", en: "export csv json" }, anchor: "events" },
      { title: { de: "Angemeldete Personen", en: "Signed-in people" }, keywords: { de: "sitzungen beenden", en: "end sessions" }, anchor: "sessions" },
      { title: { de: "Offene Zugänge", en: "Open ways in" }, keywords: { de: "api-tokens freigabelinks öffentliche seiten", en: "api tokens share links public pages" }, anchor: "access" },
      { title: { de: "Sperren", en: "Blocks||ip" }, keywords: { de: "ip netz sperren", en: "ip network block" }, anchor: "blocks" },
      { title: { de: "Erkennung & Anbindung", en: "Detection & connection" }, keywords: { de: "regeln opentelemetry prometheus log", en: "rules opentelemetry prometheus log" }, anchor: "setup" },
    ],
  },
  {
    // "Inhalt melden" on public pages (lib/content-reports.ts): the reports
    // of visitors, their decision and the switch.
    // A report's own page: #settings/instance/reports/report/<id>.
    id: "reports",
    area: "admin",
    group: "security",
    icon: "Flag",
    title: { de: "Meldungen", en: "Reports" },
    description: { de: "Was Besucher auf veröffentlichten und geteilten Seiten melden – prüfen, Veröffentlichung beenden oder abweisen.", en: "What visitors report on published and shared pages – review, end the publication or dismiss." },
    keywords: {
      de: "melden meldung inhalt melden rechtswidrig missbrauch urheberrecht phishing spam dsa digital services act notice and action veröffentlichung beenden freigabe deaktivieren konto sperren abweisen begründung",
      en: "report reports report content illegal abuse copyright phishing spam dsa digital services act notice and action end publication disable share suspend account dismiss statement of reasons",
    },
    entries: [
      { title: { de: "Offene Meldungen", en: "Open reports" }, anchor: "list" },
      { title: { de: "Meldungen auf öffentlichen Seiten", en: "Reports on public pages" }, keywords: { de: "einschalten ausschalten kontakt", en: "switch on off contact" }, anchor: "settings" },
    ],
  },
  {
    id: "security",
    area: "admin",
    group: "security",
    icon: "LockKey",
    title: { de: "Verschlüsselung", en: "Encryption" },
    description: { de: "Schlüssel für Bucket, Sicherungen und Exporte.", en: "Key for the bucket, backups and exports." },
    keywords: { de: "verschlüsselung schlüssel encryption key", en: "encryption key" },
  },
  {
    id: "audit",
    area: "admin",
    group: "security",
    icon: "ListChecks",
    title: { de: "Aktivitätsprotokoll", en: "Activity log" },
    description: { de: "Die letzten Änderungen mit Person und betroffener Ressource.", en: "The latest changes with person and affected resource." },
    keywords: { de: "protokoll audit änderungen export csv json", en: "log audit changes export csv json" },
    entries: [{ title: { de: "Protokoll exportieren", en: "Export the log" }, anchor: "export" }],
  },
  {
    id: "monitoring",
    area: "admin",
    group: "operations",
    icon: "Pulse",
    title: { de: "Überwachung", en: "Monitoring" },
    description: { de: "Zustand, Nutzung und Ereignisse der Instanz – live.", en: "Health, usage and events of the instance – live." },
    keywords: {
      de: "betrieb metriken statistik dashboard live anfragen fehler 5xx antwortzeit latenz aktive personen anmeldungen warnungen alarm webhook hintergrunddienste worker zustellung warteschlangen ki tokens speicher datenträger",
      en: "operations metrics statistics dashboard live requests errors 5xx response time latency active people sign-ins alerts alarm webhook background workers delivery queues ai tokens storage disk",
    },
    entries: [
      { title: { de: "Zustand der Dienste", en: "Health of the services" }, anchor: "health" },
      { title: { de: "Anfragen & Fehler", en: "Requests & errors" }, anchor: "traffic" },
      { title: { de: "Fehler im Detail", en: "Errors in detail" }, keywords: { de: "fehler-id stack 500 ausnahme github issue melden signatur wöchentliche fehlerübersicht stummschalten", en: "error id request id stack 500 exception github issue report signature weekly error summary digest mute" }, anchor: "errors" },
      { title: { de: "Fehler bei Fremddiensten", en: "Errors from external services" }, keywords: { de: "502 503 504 ki-anbieter einbettung bildsuche kalender extern", en: "502 503 504 upstream ai provider embed image search calendar external" }, anchor: "upstream" },
      { title: { de: "Neustarts", en: "Restarts" }, keywords: { de: "absturz oom speicher neustart log protokoll", en: "crash oom memory restart log" }, anchor: "restarts" },
      { title: { de: "Aktive Personen", en: "Active people" }, anchor: "people" },
      {
        // Live and historical numbers of chat and calls (lib/comms-stats.ts).
        title: { de: "Chat & Anrufe", en: "Chat & calls" },
        keywords: {
          de: "anrufe statistik gesprächsminuten teilnehmende gäste medienserver livekit turn relay whisper untertitel aufzeichnungen transkription nachrichten kanäle",
          en: "calls statistics call minutes participants guests media server livekit turn relay whisper captions recordings transcription messages channels",
        },
        anchor: "chat-calls",
      },
      { title: { de: "Anmeldungen", en: "Sign-ins" }, anchor: "signins" },
      { title: { de: "Abgewiesene Anfragen", en: "Refused requests" }, anchor: "refused" },
      { title: { de: "KI-Nutzung", en: "AI usage" }, keywords: { de: "tokens", en: "tokens" }, anchor: "ai" },
      { title: { de: "Warteschlangen", en: "Queues" }, anchor: "queues" },
      { title: { de: "Ereignisse", en: "Events" }, anchor: "events" },
      { title: { de: "Hintergrunddienste", en: "Background workers" }, anchor: "workers" },
      {
        title: { de: "Warnungen zum Server", en: "Server warnings" },
        keywords: { de: "schwellen grenzwerte arbeitsspeicher ram speicherplatz festplatte voll cpu warteschlange s3 datenbank alarm benachrichtigung", en: "thresholds limits memory ram disk space full cpu queue s3 database alarm notification" },
        anchor: "warnings",
      },
      { title: { de: "Warnungen per Webhook", en: "Alerts by webhook" }, anchor: "alerts" },
      { title: { de: "Nutzungsstatistik erfassen", en: "Collect usage statistics" }, anchor: "metrics" },
    ],
  },
  {
    id: "maintenance",
    area: "admin",
    group: "operations",
    icon: "Megaphone",
    title: { de: "Wartung & Hinweise", en: "Maintenance & notices" },
    description: { de: "Ein Hinweis für alle, angekündigte Wartungen und Banner, die man einmal wegklickt.", en: "A notice for everyone, announced maintenance and banners people click away once." },
    keywords: { de: "wartung hinweis banner ankündigung ausfall update feedback", en: "maintenance notice banner announcement downtime update feedback" },
    entries: [
      { title: { de: "Hinweis für alle Personen", en: "Notice for everyone" }, anchor: "notice" },
      { title: { de: "Wartungshinweis", en: "Maintenance notice" }, anchor: "maintenance-window" },
      { title: { de: "Banner zum Wegklicken", en: "Banners to click away" }, keywords: { de: "werbung app discord community neuigkeit einmalig schließen", en: "promotion app discord community news once close" }, anchor: "banners" },
      {
        title: { de: "Feedback geht an", en: "Feedback goes to" },
        keywords: { de: "feedback fehler melden idee vorschlagen bug github discord formular hilfe-menü", en: "feedback report a bug suggest an idea github discord form help menu" },
        anchor: "feedback",
      },
    ],
  },
  {
    id: "general",
    area: "admin",
    group: "operations",
    icon: "SlidersHorizontal",
    title: { de: "Name & Version", en: "Name & version" },
    description: { de: "Name, Branding, öffentliche Demo, Version und Aktualisierung der Instanz.", en: "Name, branding, public demo, version and update of the instance." },
    keywords: { de: "instanz name demo version update aktualisieren commit bug-report diagnose admin-gruppe formatierungsleiste startinhalt onboarding", en: "instance name demo version update commit bug report diagnostics admin group formatting toolbar starter content onboarding" },
    entries: [
      { title: { de: "Name der Instanz", en: "Instance name" }, anchor: "instance" },
      { title: { de: "Öffentliche Demo", en: "Public demo" }, anchor: "instance" },
      {
        title: { de: "Branding der Instanz", en: "Instance branding" },
        keywords: { de: "logo favicon app-symbol icon pwa anmeldeseite hintergrund akzent marke eigenes logo", en: "logo favicon app icon pwa sign-in page background accent brand own logo" },
        anchor: "branding",
      },
      {
        title: { de: "Domain-Profile", en: "Domain profiles" },
        keywords: { de: "domain subdomain adresse host branding profil app_aliases", en: "domain subdomain address host branding profile app_aliases" },
        anchor: "branding-profiles",
      },
      {
        title: { de: "Nach neuen Versionen suchen", en: "Check for new versions" },
        keywords: { de: "update aktualisieren release github neue version sicherheitsupdate", en: "update release github new version security update" },
        anchor: "version",
      },
      {
        title: { de: "Neuigkeiten nach Updates für neue Konten", en: "What’s new after updates for new accounts" },
        keywords: { de: "versionshinweise neu update standard", en: "release notes new update default" },
        anchor: "version",
      },
      {
        title: { de: "Einstellungsstufe für neue Konten", en: "Settings level for new accounts" },
        keywords: { de: "stufe einsteiger normal experte standard einstellungen", en: "level beginner normal expert default settings" },
        anchor: "version",
      },
      {
        title: { de: "Standard-Formatierungsleiste", en: "Default formatting toolbar" },
        keywords: { de: "symbolleiste toolbar leiste schaltflächen reihenfolge gruppen trennlinie blöcke standard alle personen", en: "toolbar bar buttons order groups divider blocks default everyone" },
        anchor: "toolbar-layout-default",
      },
      {
        title: { de: "Startinhalt für neue Konten", en: "Starter content for new accounts" },
        keywords: { de: "onboarding vorlage startseiten willkommensseite neue konten bereich kopieren", en: "onboarding template starter pages welcome page new accounts space copy" },
        anchor: "starter",
      },
      {
        title: { de: "Funktionen dieser Instanz", en: "Features of this instance" },
        keywords: {
          de: "funktionen module ausschalten abschalten deaktivieren instanz server alle lernkarten whiteboards notizbücher journal dashboards workflows draw.io ki ansichten formulare besprechungen",
          en: "features modules switch off turn off disable instance server everyone flashcards whiteboards notebooks journal dashboards workflows draw.io ai views forms meetings",
        },
        anchor: "modules-off",
      },
      {
        // The feature assistant for the instance (#838).
        title: { de: "Funktionsassistent der Instanz", en: "Instance feature assistant" },
        keywords: { de: "assistent fragen vorschlag registrierung schutz veröffentlichen grenzen abschalten neue konten", en: "assistant questions proposal sign-up protection publishing limits switch off new accounts" },
        anchor: "instance-feature-assistant",
      },
      {
        title: { de: "Funktionen für neue Konten", en: "Features for new accounts" },
        keywords: { de: "funktionen module ausblenden standard neue konten alle konten zuweisen lernkarten whiteboards ki", en: "features modules hide default new accounts apply all accounts flashcards whiteboards ai" },
        anchor: "modules-default",
      },
      {
        // The mail client (docs/specs/mail.md): switch, AI, OAuth, relay limits.
        title: { de: "Mail-Client", en: "Mail client" },
        keywords: {
          de: "mail e-mail imap smtp postfach client relay ki oauth google microsoft gmail outlook client-id grenzen verbindungen sperren erlauben",
          en: "mail email imap smtp mailbox client relay ai oauth google microsoft gmail outlook client id limits connections block allow",
        },
        anchor: "mail-client",
      },
      {
        // Recordings and transcripts of calls with the media server (#954).
        title: { de: "Anrufe: Aufzeichnungen und Transkripte", en: "Calls: recordings and transcripts" },
        keywords: {
          de: "anrufe medienserver livekit aufzeichnung aufzeichnungen aufbewahren tage löschen transkript spracherkennung whisper lokal extern",
          en: "calls media server livekit recording recordings keep days delete transcript speech recognition whisper local external",
        },
        anchor: "calls-media",
      },
      {
        title: { de: "Einstellungen exportieren / importieren", en: "Export / import settings" },
        keywords: {
          de: "einstellungen datei json export import sichern übertragen andere instanz versionskontrolle wiederherstellen ki grenzen konfiguration",
          en: "settings file json export import back up transfer move other instance version control restore ai limits configuration",
        },
        anchor: "settings-file",
      },
    ],
  },
];

// The tabs before the landing page, for old links (#settings/integrations).
export const LEGACY_SECTIONS: Record<SettingsArea, Record<string, string>> = {
  settings: {
    account: "account",
    workspace: "workspace",
    spaces: "spaces",
    members: "members",
    groups: "groups",
    data: "data",
    notifications: "notifications",
    ai: "ai",
    integrations: "api",
    time: "time",
  },
  admin: {
    users: "users",
    workspaces: "workspaces",
    operations: "monitoring",
    instance: "general",
    ai: "ai",
    audit: "audit",
  },
};

// Places that moved to another section ("<section>/<anchor>" → the new
// address), for links in old e-mails, bookmarks and other apps.
export const LEGACY_ANCHORS: Record<SettingsArea, Record<string, { section: string; anchor: string | null }>> = {
  settings: {
    // "Deine Grenzen" and "KI-Kontingent" before 0.11.3.
    "account/limits": { section: "usage", anchor: "storage" },
    "ai/quota": { section: "usage", anchor: "ai" },
    // "Funktionen" before 0.13.0 (#836).
    "appearance/modules": { section: "features", anchor: "modules" },
  },
  admin: {},
};

export type SettingsRoute = { area: SettingsArea; section: string | null; anchor: string | null };

export const findSection = (area: SettingsArea, id: string | null | undefined) =>
  id ? SETTINGS_SECTIONS.find((s) => s.area === area && s.id === id) || null : null;

// One screen, one address space (#532): the personal settings at
// #settings/<section>[/<anchor>], the instance (area "admin", admins only)
// at #settings/instance/<section>[/<anchor>] – "instance" is no section id
// of the personal settings, so both stay unique. #settings/instance alone
// is the start page at its instance overview. The old addresses of the
// separate administration (#admin, #admin/<section>/…) still lead there:
// they come back as `redirected` (the screen replaces the address, no new
// history step). `tail` keeps what follows the anchor (an incident's own
// page, #settings/instance/threats/incident/<id>).
export const INSTANCE_SEGMENT = "instance";
export type ParsedSettingsHash = SettingsRoute & { redirected: boolean; tail?: string };
export function parseSettingsHash(hash: string): ParsedSettingsHash | null {
  const parts = hash.replace(/^#/, "").split("/");
  let area: SettingsArea;
  let rest: string[];
  let redirected = false;
  if (parts[0] === "settings" && parts[1] === INSTANCE_SEGMENT) {
    area = "admin";
    rest = parts.slice(2);
  } else if (parts[0] === "settings") {
    area = "settings";
    rest = parts.slice(1);
  } else if (parts[0] === "admin") {
    area = "admin";
    rest = parts.slice(1);
    redirected = true;
  } else return null;
  const raw = decodeURIComponent(rest[0] || "");
  const anchor = rest[1] ? decodeURIComponent(rest[1]) : null;
  const tail = rest.length > 2 ? rest.slice(2).join("/") : undefined;
  const route = (section: string | null, a: string | null, moved: boolean): ParsedSettingsHash => ({
    area,
    section,
    anchor: a,
    redirected: redirected || moved,
    ...(tail && section && a ? { tail } : {}),
  });
  if (!raw) return route(null, null, false);
  const moved = anchor ? LEGACY_ANCHORS[area][`${raw}/${anchor}`] : undefined;
  if (moved && findSection(area, moved.section)) return route(moved.section, moved.anchor, true);
  if (findSection(area, raw)) return route(raw, anchor, false);
  // The address in a display's QR code (docs/specs/displays.md §2) names no
  // "instance": screens in use carry it, so it leads there (and from there
  // members to their own displays, settingsRouteFor).
  if (area === "settings" && raw === "displays") {
    area = "admin";
    return route(raw, anchor, true);
  }
  const legacy = LEGACY_SECTIONS[area][raw];
  if (legacy && findSection(area, legacy)) return route(legacy, anchor, true);
  return route(null, null, true);
}

// Displays are the administration's or one's own (#1516): for everybody else
// the instance's address – also from a display's QR code – leads to their own
// under Offline & devices, with the code.
export function settingsRouteFor(parsed: ParsedSettingsHash | null, admin: boolean): ParsedSettingsHash | null {
  if (admin || parsed?.area !== "admin" || parsed.section !== "displays") return parsed;
  const pairing = parsed.anchor === "pair";
  return { area: "settings", section: "devices", anchor: pairing ? "pair" : "displays", redirected: true, ...(pairing && parsed.tail ? { tail: parsed.tail } : {}) };
}
const DEVICES_WITHOUT_DISPLAYS: Text = { de: "Inhalte auf diesem Gerät für die Nutzung ohne Verbindung und Apps.", en: "Content on this device for use without a connection, and apps." };
// The personal sections for somebody who can't have displays of their own
// (bootstrap's instance.ownDisplays): the search does not offer them,
// and the page's description does not promise them (#1598).
export function settingsWithoutDisplays<S extends SectionMeta>(sections: S[]): S[] {
  return sections.map((s) => (s.area === "settings" && s.id === "devices" ? { ...s, description: DEVICES_WITHOUT_DISPLAYS, entries: s.entries?.filter((e) => e.anchor !== "displays") } : s));
}

// Folders as a network drive (#1663): no section while the instance has it
// switched off (bootstrap's instance.webdav).
export const settingsWithoutDrive = <S extends SectionMeta>(sections: S[]): S[] => sections.filter((s) => !(s.area === "settings" && s.id === "drive"));

// The address of a route; `tail` as parseSettingsHash returns it.
export function settingsHash(route: { area: SettingsArea; section?: string | null; anchor?: string | null; tail?: string }) {
  const base = route.area === "admin" ? `#settings/${INSTANCE_SEGMENT}` : "#settings";
  if (!route.section) return base;
  const anchor = route.anchor ? `/${encodeURIComponent(route.anchor)}${route.tail ? `/${route.tail}` : ""}` : "";
  return `${base}/${encodeURIComponent(route.section)}${anchor}`;
}

// The address an old or moved one stands for ("#admin/users" →
// "#settings/instance/users"), or null when it is current or no settings
// address at all.
export function redirectedSettingsHash(hash: string): string | null {
  const parsed = parseSettingsHash(hash);
  return parsed?.redirected ? settingsHash(parsed) : null;
}

// Lower case, without accents and hyphens: "email" finds "E-Mail", "two
// factor" finds "two-factor".
const foldQuery = (s: string) =>
  s
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[-\u2010\u2011]/g, "")
    .replace(/ß/g, "ss");

// Matches a query against texts in every language at once: a French reader
// who types "password" finds the section too. All words must occur.
export function matchesQuery(haystack: string[], query: string) {
  const text = foldQuery(haystack.join(" "));
  const words = foldQuery(query).split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => text.includes(w));
}

// How well a match fits, the higher the better: the title as typed, a title
// with it as a word of its own; then the keywords and everyday words, as a
// word before the start of one; last anything that only contains it ("ton"
// in "button"). A hyphen counts as nothing or as a space ("two factor").
function matchRank(titles: string[], keywords: string[], query: string) {
  const rank = (fold: (s: string) => string) => {
    const q = fold(query).trim().replace(/\s+/g, " ");
    const start = `(?<![\\p{L}\\p{N}])${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`;
    const starts = new RegExp(start, "u"),
      whole = new RegExp(`${start}(?![\\p{L}\\p{N}])`, "u");
    const heads = titles.map(fold),
      words = keywords.map(fold);
    if (heads.includes(q)) return 6;
    if (heads.some((h) => whole.test(h))) return 5;
    if (words.some((w) => whole.test(w))) return 4;
    if (heads.some((h) => h.includes(q))) return 3;
    if (words.some((w) => starts.test(w))) return 2;
    return words.some((w) => w.includes(q)) ? 1 : 0;
  };
  return Math.max(rank(foldQuery), rank((s) => foldQuery(s.replace(/[-\u2010\u2011]/g, " "))));
}

// The search of the landing page: sections and their entries whose texts
// (in the reader's language via `pick`, and German and English) match –
// at every level (#294): `level` is the result's, for its mark when above
// the person's (personal settings only). The best match first; of equal ones
// a setting before a section that only has the word among its keywords, else
// in the order of the list.
export type SettingsSearchResult<S extends SectionMeta = SectionMeta> = { section: S; entry?: SettingsEntry; anchor?: string; level?: SettingsLevel };
// `desktop`: the page runs in the desktop app with its settings
// (lib/desktop-settings.ts) – only then are its entries found.
export function searchSettings<S extends SectionMeta>(sections: S[], query: string, pick: (text: Text) => string, options: { desktop?: boolean } = {}): SettingsSearchResult<S>[] {
  if (!query.trim()) return [];
  const out: { rank: number; result: SettingsSearchResult<S> }[] = [];
  const all = (text?: Text) => (text ? [pick(text), text.de, text.en] : []);
  for (const s of sections) {
    const levelled = s.area === "settings";
    const keywords = [...all(s.keywords), ...all(s.words)];
    if (matchesQuery([...all(s.title), pick(s.description), ...keywords], query))
      out.push({ rank: matchRank(all(s.title), keywords, query), result: { section: s, level: levelled ? sectionMinLevel(s) : undefined } });
    for (const e of s.entries || []) {
      if ((e.desktop || e.desktopOnly) && !options.desktop) continue;
      const words = [...all(e.keywords), ...all(e.words)];
      if (matchesQuery([...all(e.title), ...words], query))
        out.push({ rank: matchRank(all(e.title), words, query), result: { section: s, entry: e, anchor: e.anchor, level: levelled ? entryLevel(s, e) : undefined } });
    }
  }
  const order = (r: (typeof out)[number]) => r.rank + (r.result.entry && r.rank < 5 ? 0.5 : 0);
  return out.sort((a, b) => order(b) - order(a)).map((r) => r.result);
}
