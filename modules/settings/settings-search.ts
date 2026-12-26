// The search of the settings and the administration. A file of its own, away
// from the sections (modules/settings-kit/settings-sections.ts): every page loads those for
// its links, only the settings need this.
import { entryLevel, sectionMinLevel, type SettingsLevel } from "@/modules/settings-kit/settings-level";
import type { SectionMeta, SettingsEntry, Text } from "@/modules/settings-kit/settings-sections";

// The everyday words people type for a setting ("dark mode", "hotkeys", "API
// key") where its title and keywords do not have them, by "area/section" or
// "area/section/English title". A new setting gets them when its title is not
// what one would look for (tests/settings-search.test.ts).
const searchWords = {
  "settings/account/Display name": { de: "profilbild avatar foto benutzername namen ändern", en: "profile picture avatar photo username change name" },
  "settings/account/Change e-mail address": { de: "mailadresse e-mail wechseln", en: "new email switch email" },
  "settings/account/Change password": { de: "kennwort neues passwort passwort vergessen zurücksetzen login", en: "new password reset password forgot password login" },
  "settings/account/Passkeys": { de: "fingerabdruck face id touch id ohne passwort anmelden sicherheitsschlüssel", en: "fingerprint face id touch id sign in without a password security key" },
  "settings/account/Two-factor sign-in": { de: "zwei faktor authentifizierung 2 faktor mfa zweiter faktor einmalcode google authenticator", en: "two-factor authentication 2 factor mfa two-step verification second factor one-time code google authenticator" },
  "settings/account/Signed-in devices": { de: "überall abmelden andere geräte logins", en: "log out everywhere other devices logins" },
  "settings/account/Delete account": { de: "account löschen konto schließen kündigen profil löschen", en: "close account remove account cancel delete profile" },
  "settings/sharing/Share links": { de: "link teilen link zurückziehen", en: "share a link stop sharing" },
  "settings/appearance/Language": { de: "sprache ändern umstellen übersetzung deutsch englisch", en: "change language translation english german" },
  "settings/appearance/Time format": { de: "24h 12h zeitanzeige", en: "24h 12h clock format" },
  "settings/appearance/Theme": { de: "dunkelmodus dark mode darkmode nachtmodus dunkles design hellmodus light mode helles design schwarz weiß", en: "dark mode night mode dark theme light mode light theme black white" },
  "settings/appearance/Themes": { de: "farbe farbschema hintergrundfarbe", en: "colour scheme color scheme background colour" },
  "settings/appearance/When opening on a phone": { de: "startseite ändern homepage hauptseite", en: "start page home page main page" },
  "settings/appearance/Text size": { de: "schrift größer schrift vergrößern text größer kleine schrift", en: "bigger text larger text bigger font small text" },
  "settings/appearance/Symbols at the bottom of the sidebar": { de: "seitenleiste anpassen navigation menü", en: "customise sidebar customize sidebar navigation menu" },
  "settings/appearance/Keyboard shortcuts": { de: "shortcuts hotkeys tastenkombination tastaturkürzel tasten belegen", en: "shortcuts hotkeys key combination key bindings keys" },
  "settings/appearance/Show introduction": { de: "anleitung hilfe tutorial erste schritte tour", en: "guide help tutorial getting started tour" },
  "settings/notifications": { de: "mitteilungen meldungen erinnerungen", en: "alerts messages reminders" },
  "settings/notifications/Notification kinds": { de: "mitteilungen ausschalten stummschalten e-mails abbestellen", en: "turn off notifications mute unsubscribe from e-mails" },
  "settings/notifications/Weekly digest": { de: "wochenbericht newsletter überblick", en: "weekly summary newsletter overview" },
  "settings/notifications/Push notifications": { de: "handy mitteilungen auf dem handy", en: "phone alerts mobile notifications" },
  "settings/ai": { de: "chatbot assistent chatgpt claude gemini", en: "chatbot assistant chatgpt claude gemini" },
  "settings/devices/Offline use": { de: "ohne internet flugmodus unterwegs synchronisieren", en: "without internet aeroplane mode airplane mode on the go sync" },
  "settings/devices/Apps for computers, Android, iPhone and iPad": { de: "app installieren app laden handy-app play store", en: "install the app get the app mobile app play store" },
  "settings/api/Personal API tokens": { de: "api key api-schlüssel apikey zugriffsschlüssel entwickler", en: "api key apikey access key developer" },
  "settings/api/AI assistants (MCP)": { de: "chatgpt verbinden claude verbinden assistent", en: "connect chatgpt connect claude assistant" },
  "settings/webhooks/Create webhook": { de: "automatisieren integration", en: "automate integration" },
  "settings/connections/Connect calendar": { de: "google kalender apple kalender outlook ical termine abgleichen abonnieren", en: "google calendar apple calendar outlook ical sync events subscribe" },
  "settings/features/Features": { de: "funktionen einschalten ausschalten mehr funktionen aktivieren deaktivieren", en: "turn features on turn features off more features enable disable" },
  "settings/workspace/Workspace name & icon": { de: "arbeitsbereich umbenennen bild ändern", en: "rename workspace change picture" },
  "settings/look/Accent colour": { de: "farben ändern markenfarbe", en: "change colours colors brand colour" },
  "settings/members": { de: "team personen nutzer", en: "team people users" },
  "settings/members/Invite member": { de: "einladen personen hinzufügen freunde familie kollegen team", en: "invite people add people friends family colleagues team" },
  "settings/groups/Access to spaces": { de: "zugriffsrechte wer darf was sehen", en: "access rights who can see what" },
  "settings/data/Import from Notion, AppFlowy, Confluence, Evernote or Obsidian": { de: "umziehen daten übernehmen wechseln", en: "migrate move my data switch" },
  "settings/data/Export workspace": { de: "daten herunterladen alles sichern backup sicherung", en: "download my data back up everything backup" },
  "settings/data/Restore a Flowplan archive": { de: "backup einspielen sicherungskopie", en: "restore a backup backup copy" },
  "settings/data/Trash & retention": { de: "gelöschte seiten wiederherstellen papierkorb leeren", en: "deleted pages recover undelete recycle bin empty trash" },
  "settings/time": { de: "arbeitszeit stundenzettel stoppuhr", en: "working hours timesheet stopwatch" },
  "settings/about/Version": { de: "welche version aktualisieren neueste version", en: "which version upgrade latest version" },
  "settings/about/Report a bug": { de: "support kontakt problem funktioniert nicht feedback", en: "support contact problem not working feedback" },
  "admin/users": { de: "nutzer mitarbeiter accounts verwalten", en: "staff manage accounts" },
  "admin/signin/Sign-up with e-mail and password": { de: "registrieren neue nutzer konto erstellen", en: "register signup new users create an account" },
  "admin/mail": { de: "mailserver absender postausgang", en: "mail server sender outgoing mail" },
} satisfies Record<string, Text>;
export const SEARCH_WORDS = new Map<string, Text>(Object.entries(searchWords));

// Lower case, without accents and hyphens: "email" finds "E-Mail", "two
// factor" finds "two-factor".
const foldQuery = (s: string) =>
  s
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[-\u2010\u2011]/g, "")
    .replace(/ß/g, "ss")
    // French texts have the typographic apostrophe, keyboards the straight one.
    .replace(/’/g, "'");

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
// (modules/ui/desktop-settings.ts) – only then are its entries found; `mobile`:
// the same for the iPhone and Android app (modules/ui/native-app.ts).
export function searchSettings<S extends SectionMeta>(sections: S[], query: string, pick: (text: Text) => string, options: { desktop?: boolean; mobile?: boolean } = {}): SettingsSearchResult<S>[] {
  if (!query.trim()) return [];
  const out: { rank: number; result: SettingsSearchResult<S> }[] = [];
  const all = (text?: Text) => (text ? [pick(text), text.de, text.en] : []);
  for (const s of sections) {
    const levelled = s.area === "settings";
    const keywords = [...all(s.keywords), ...all(SEARCH_WORDS.get(`${s.area}/${s.id}`))];
    if (matchesQuery([...all(s.title), pick(s.description), ...keywords], query))
      out.push({ rank: matchRank(all(s.title), keywords, query), result: { section: s, level: levelled ? sectionMinLevel(s) : undefined } });
    for (const e of s.entries || []) {
      if ((e.desktop || e.desktopOnly) && !options.desktop) continue;
      if ((e.mobile || e.mobileOnly) && !options.mobile) continue;
      const words = [...all(e.keywords), ...all(SEARCH_WORDS.get(`${s.area}/${s.id}/${e.title.en}`))];
      if (matchesQuery([...all(e.title), ...words], query))
        out.push({ rank: matchRank(all(e.title), words, query), result: { section: s, entry: e, anchor: e.anchor, level: levelled ? entryLevel(s, e) : undefined } });
    }
  }
  const order = (r: (typeof out)[number]) => r.rank + (r.result.entry && r.rank < 5 ? 0.5 : 0);
  return out.sort((a, b) => order(b) - order(a)).map((r) => r.result);
}
