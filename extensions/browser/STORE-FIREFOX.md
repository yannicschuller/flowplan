# Firefox: addons.mozilla.org (AMO)

The listing texts and the submission steps for Firefox (#937). The extension
is the same source tree as the Chrome Web Store version; only the manifest
differs (see "Firefox package" below). Edge, Brave and Opera need no listing
of their own: they install from the Chrome Web Store.

## Firefox package

```sh
npm run extension:zip:firefox
# → extensions/browser/dist/flowplan-<version>-firefox.zip
```

`scripts/extension-zip.mjs` zips `extensions/browser/` as it is and writes a
Firefox manifest from the shared `manifest.json`:

| | Chrome package (`npm run extension:zip`) | Firefox package |
| --- | --- | --- |
| Background | `background.service_worker: background.js` (loads `api.js` with `importScripts`) | `background.scripts: [api.js, background.js]` – an event page; Firefox has no extension service workers |
| Gecko settings | dropped | `browser_specific_settings.gecko`: id `web-clipper@flowplan.org`, `strict_min_version` 140.0, `data_collection_permissions` |
| `minimum_chrome_version` | 121 | dropped |

Everything else is shared and works in Firefox as it is:

- **Namespace:** `api.js` uses `browser` where it exists and `chrome` otherwise; every call is promise-based, which both support in MV3.
- **Host access:** there are no `host_permissions` at all. Access to exactly the user's instance is an `optional_host_permissions` entry requested with `permissions.request` in the popup's submit handler (a user action) – the way Firefox MV3 treats host access anyway.
- **No Chrome-only APIs:** no side panel, offscreen document, `declarativeNetRequest` or content scripts on every page. `action.openPopup()` (context menu without a target) is in a `try`; where it is not allowed, the message in the page says to open the popup. `scripting.executeScript` with `injectImmediately` falls back to the call without it.
- **Why 140.0:** Firefox 140 (ESR) is the first desktop version that reads `data_collection_permissions` and shows the consent at install; MV3, `optional_host_permissions` and `scripting` came earlier.
- **Firefox for Android** is not supported: it has no context menus or keyboard shortcuts. Leave "Firefox for Android" unticked when uploading.

The folder `extensions/browser/` itself still loads as a temporary add-on
(`about:debugging` → Load Temporary Add-on → `manifest.json`): Firefox uses
`background.scripts` and ignores `service_worker`.

### Linter

```sh
mkdir -p /tmp/web-ext && cd /tmp/web-ext && npm i web-ext
npx web-ext lint --source-dir <unzipped flowplan-<version>-firefox.zip>
```

Result with web-ext 10.10 (addons-linter 10.17): **0 errors, 0 notices, 1 warning**:

- `KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION` – `data_collection_permissions` needs Firefox for Android 142, the minimum is 140. Harmless: the add-on is not offered for Android (see above), and raising the minimum to 142 would only shut out Firefox ESR 140 on the desktop.

## Listing

**Name:** Flowplan Web Clipper (comes from `_locales/*/messages.json`; German: Flowplan Web-Clipper)

**Add-on URL (slug):** `flowplan-web-clipper`

**Summary** (English, 146 characters):

> Save web pages, selections, bookmarks and highlights to your own Flowplan instance – the clean article, with its links and pictures, in one click.

**Summary** (German, 161 characters):

> Speichere Webseiten, Auswahlen, Lesezeichen und Markierungen in deiner eigenen Flowplan-Instanz – den bereinigten Artikel mit Links und Bildern, mit einem Klick.

**Description** (English):

> The Flowplan Web Clipper saves what you find on the web to your Flowplan instance – self-hosted or app.flowplan.org.
>
> • Whole page: the actual article, without navigation, ads, cookie notices, comments and sidebars. Links and pictures keep pointing to the original, the source is linked at the top.
> • Selection: only the part you selected, with formatting and links.
> • Bookmark: title, address, description and favicon go into the space's bookmarks database.
> • Highlights: select text, right-click → "Highlight in Flowplan" (or Alt+Shift+H). Quotes with a link to the source collect on one page.
>
> Choose a space, a page or a database as the target and add tags; the extension remembers both for the context menu and the shortcuts (Alt+Shift+F opens it).
>
> Setup: in Flowplan, create a personal API token with the permission "Browser extension only" (Settings → Web clipper) and enter your instance's address and the token. Firefox then asks once for access to exactly that address.
>
> Privacy: the extension reads a page only when you click it, sends only to your own instance, sends no cookies and contains no tracking or analytics.
>
> Documentation: https://docs.flowplan.org/en/browser-extension

**Description** (German):

> Der Flowplan Web-Clipper speichert, was du im Web findest, in deiner Flowplan-Instanz – selbst gehostet oder app.flowplan.org.
>
> • Ganze Seite: der eigentliche Artikel, ohne Navigation, Werbung, Cookie-Hinweise, Kommentare und Seitenleisten. Links und Bilder zeigen weiter aufs Original, die Quelle steht oben verlinkt.
> • Auswahl: nur der markierte Teil, mit Formatierung und Links.
> • Lesezeichen: Titel, Adresse, Beschreibung und Favicon landen in der Lesezeichen-Datenbank des Bereichs.
> • Markierungen: Text auswählen, Rechtsklick → „In Flowplan markieren“ (oder Alt+Umschalt+H). Zitate mit Link zur Quelle sammeln sich auf einer Seite.
>
> Wähle einen Bereich, eine Seite oder eine Datenbank als Ziel und gib Tags an; die Erweiterung merkt sich beides für das Kontextmenü und die Tastenkürzel (Alt+Umschalt+F öffnet sie).
>
> Einrichtung: Erstelle in Flowplan ein persönliches API-Token mit dem Recht „Nur Browser-Erweiterung“ (Einstellungen → Web-Clipper) und trage die Adresse deiner Instanz und das Token ein. Firefox fragt dann einmal nach dem Zugriff auf genau diese Adresse.
>
> Datenschutz: Die Erweiterung liest eine Seite nur, wenn du sie anklickst, sendet nur an deine eigene Instanz, schickt keine Cookies mit und enthält kein Tracking und keine Statistik.
>
> Dokumentation: https://docs.flowplan.org/de/browser-extension

**Categories** (Firefox, up to two): Bookmarks; Other

**Tags:** web clipper, read later, bookmarks, notes, productivity

**Homepage:** https://flowplan.org

**Support site:** https://docs.flowplan.org/en/browser-extension

**Support e-mail:** leave empty (or the maintainer's support address); questions go to the issues or Discord.

**License:** GNU Affero General Public License v3.0 (`AGPL-3.0-only`, as the repository)

**Screenshots:** the same as in the Chrome Web Store (1280×800): the popup with the target picker, a saved article in Flowplan, a highlight with its message in the page.

**Icon:** `icons/icon-128.png` comes from the package; AMO uses the manifest icons.

## Privacy

**Privacy policy** (paste into "Privacy Policy" – AMO wants the text, not only a link):

> Flowplan Web Clipper – privacy policy
>
> The extension sends data only to the Flowplan instance whose address you enter yourself (your own server or app.flowplan.org). It sends nothing to the extension's developer or to anyone else, and it contains no analytics, tracking or advertising.
>
> What is sent, and when: only when you click the icon, a context-menu entry or press a shortcut, the extension reads the current tab and sends to your instance the page's address, title, description, favicon address and the content you chose (the article, your selection or the highlighted passage), together with the target and the tags you picked. Cookies are not sent; your API token alone signs in.
>
> What is stored in the browser (browser.storage.local, never synchronised): your instance's address, the API token, the target and the tags chosen last, and for highlights a list of up to 200 page addresses and the Flowplan pages they went to. "Sign out" removes the token and the access to the instance.
>
> Permissions: activeTab (the current tab, only after your click), scripting (to read it then and to show the result in the page), contextMenus, storage, and access to exactly your instance's address, asked for when you connect.
>
> Details: https://docs.flowplan.org/en/browser-extension#privacy-and-permissions

**Data collection (manifest `data_collection_permissions`):** `required: ["websiteContent", "browsingActivity"]`. Firefox shows these at install. Reason: when the user clips, the page's content (`websiteContent`) and its address (`browsingActivity`) leave the device – to the user's own instance, never to the developer or third parties, and never in the background. The API token is not declared as `authenticationInfo`: it is a credential the user creates for, and sends only back to, their own instance. If an AMO reviewer reads Mozilla's rules as "data sent only to a server the user chooses is not collection", the declaration can be changed to `["none"]` in `manifest.json`; nothing else depends on it.

## Source code

The package contains no minified, concatenated, transpiled or machine-generated code: every file is the source file from `extensions/browser/`, zipped as it is. Only `manifest.json` is rewritten (keys removed, see above), so AMO needs **no source upload**. Answer "Do you need to submit source code?" with **No**.

If a reviewer asks for it anyway:

- Source: https://github.com/yannicschuller/flowplan/tree/main/extensions/browser (the release tag of the server version the package came with)
- Build: Node.js 24, `npm ci`, then `npm run extension:zip:firefox` → `extensions/browser/dist/flowplan-<version>-firefox.zip` (`scripts/extension-zip.mjs`; the archive is reproducible, fixed timestamps)
- Upload a source ZIP of the repository at that tag (`git archive --format=zip -o flowplan-source.zip <tag>`).

## Submitting (maintainer)

1. `npm run extension:zip:firefox` (on the release tag) and check the version in `extensions/browser/manifest.json` is higher than the last one on AMO.
2. Sign in at https://addons.mozilla.org/developers/ with the Mozilla account → **Submit a New Add-on**.
3. **How to distribute:** "On this site" (listed).
4. **Upload** `flowplan-<version>-firefox.zip`. Platforms: **Firefox** only, not Firefox for Android. The automatic validation should show 0 errors and the one Android warning above.
5. **Source code:** "No" (see "Source code").
6. **Describe the add-on:** name, slug, summary, description, categories, tags, homepage, support site, license and privacy policy from above; add the German texts under "Manage translations" (Deutsch).
7. **Data collection:** AMO shows what the manifest declares (website content, browsing activity, required). Confirm; there is no optional data collection.
8. **Notes to reviewer:** "The extension talks only to a Flowplan server the user enters. To test it: create a free account at https://app.flowplan.org, create an API token with the permission 'Browser extension only' under Settings → Web clipper, enter https://app.flowplan.org and the token in the popup, then save any article." (Optionally a test account of your own.)
9. Submit. Listed add-ons are usually signed within minutes to a few days; after review the listing goes live and Firefox updates installed copies itself.
10. Afterwards: put the listing URL into the docs ("Installing", DE and EN), the READMEs and `modules/capture/ui/clipper-settings.tsx` next to `CHROME_WEB_STORE_URL`.

**Updates:** for every new version, `npm run extension:zip:firefox` → AMO → the add-on → **Upload New Version**; the listing texts stay.
