---
keywords: browser, extension, chrome, firefox, web clipper, bookmarks
---

# Browser extension

With the browser extension you save web pages to Flowplan in one click: the whole article, just the selection, a bookmark or single highlights. It runs in Chrome, Edge, Brave, Opera and Firefox.

## Setting up

::: steps

1. In Flowplan, create a [personal API token](/api-and-webhooks) under **Settings → API & AI assistants** (or **Settings → Web clipper → Create token**) and choose the permission **Browser extension only**. Such a token can do nothing else: it opens neither the API nor MCP and cannot read anything but the list of your targets.
2. Install the extension from the [Chrome Web Store](https://chromewebstore.google.com/detail/flowplan-web-clipper/nfbdggkpnbofffgknafclhiiopjdgkfc) (Chrome, Edge, Brave, Opera; Firefox see [below](#installing)) and click its icon.
3. Enter the address of your instance, for example `https://flowplan.example.com`, and the token. The browser now asks once for access to exactly this address – the extension never accesses other sites.

:::

**Pin the icon** to the toolbar so the extension's window and its check mark are always one click away: in Chrome, Edge and Brave through the puzzle-piece button next to the address bar; Vivaldi, Opera and other browsers have a similar extensions button or menu where you can keep the icon visible. The context menu and the shortcuts work without the icon too. {since=0.13.2}

**Sign out** in the extension's window removes the token from the browser and gives up the access to the instance. You can revoke the token in the settings at any time.

## Saving

Click the extension's icon or press **Alt+Shift+F**. Choose the target – the extension remembers it – and optionally tags:

- **Whole page:** the extension finds the actual article and leaves out navigation, ads, cookie notices, comments and sidebars. Links and images keep pointing to the original page. The link to the source sits at the top of the new page. On Wikipedia and on pages whose text is not in paragraphs, too, the article wins: references, navigation boxes, edit links and tiles of icons with short texts next to the article are no longer taken for it. Pictures a page loads only when you scroll come along with their real address. {since=0.14.0}
- **Selection:** only the selected part of the page, with formatting and links.
- **Bookmark only:** title, address, description and favicon go into the space's **Lesezeichen** (bookmarks) database (see [Web clipper](/import-export-versions)). Duplicate links are refused. If the bookmarks database is locked or lies below a journal whose PIN you haven't entered, the extension refuses bookmarks into that space. {since=0.11.5} [Sharing as a bookmark and the bookmarks import](/offline-and-apps#bookmarks) don't save into a locked bookmarks database either. {since=0.11.5}

**From the context menu:** right-click an empty spot of a web page and choose **Save page to Flowplan** to save the whole page into the target chosen last, with the tags entered last – without opening the extension's window. If you haven't chosen a target yet, the extension's window opens where the browser allows it, and the page tells you to choose one. {since=0.13.2}

Depending on the target you get:

| Target | Whole page / selection | Bookmark |
| --- | --- | --- |
| A space | a new page in the space | a record in its bookmarks database |
| A page | a new sub-page | a record in the bookmarks database of its space |
| A database | a new record with the text as its document; the link goes into the first URL property | as for a page |

**Tags** go into a property named *Tags* (or *Schlagwörter*, *Labels*) when the database has one; new tags are added as options. In the bookmarks database the extension creates the *Tags* property the first time. Tags and favicons only go into properties you may change. {since=0.11.5}

On **pages** the tags become the page's tags, just as if you had tagged it in Flowplan. A tag that doesn't exist yet is created in the space if you may create tags there; otherwise it appears as `#tag` below the source link as before. {since=0.14.0}

The extension remembers the tags along with the target; the context menu and highlights use them too. {since=0.13.2}

The server cleans the content once more: scripts, forms, embedded foreign pages and event attributes are dropped, just like when pasting into the editor.

Flowplan saves the source's address without tracking parameters such as `utm_source` or `fbclid` and without an anchor (`#…`). {since=0.14.0}

**Long pages:** Flowplan keeps up to 500,000 characters of a page's cleaned content – about a long Wikipedia article with its references. A longer page is cut after the last complete paragraph, and a note at its end says so; the link to the original is at the top. If a clip is refused, the extension names the reason, for example an address that is not a web page, instead of only "Invalid input". {since=0.13.2}

## Highlights

Select text on a web page and choose **Highlight in Flowplan** in the context menu (or press **Alt+Shift+H**). The passage is appended as a quote with a link to the source:

- If the target is a **page**, all highlights end up one below the other on that page.
- If the target is a **space**, the highlights of a web page go onto the page already saved for it in that space – the whole page, the selection or the page of earlier highlights, even if you saved it in another browser. The address counts without tracking parameters, anchor, `www.` and a trailing slash. Only if there is none does the first highlight create a new page. {since=0.14.0}
- If the target is a **database**, every highlight becomes a record.

Highlights get the tags from the extension's window as well: in a database in the *Tags* property, on a page as the page's tags – the ones it has stay, missing ones are added. {since=0.14.0} Tags you may not create are added below the quote if they aren't there yet. {since=0.13.2}

The same passage of the same web page is added only once: highlighting it again into the same page or database adds nothing, and the extension says **Already highlighted**. {since=0.13.2}

A green check mark on the icon confirms the save, a red exclamation mark reports an error (such as an expired token).

After every save and highlight, a short message also appears at the top right of the web page itself – with a link to the result in Flowplan, or with the error and what to do. It hides itself after a few seconds and shows even when the extension's icon is not pinned to the toolbar. The web page cannot read the message or its link. {since=0.13.2} Right after your click the message shows **Saving …**, and the result as soon as Flowplan has saved – on pages that are still loading, too. {since=0.14.0}

Change the shortcuts in Chrome at `chrome://extensions/shortcuts`, in Firefox under **Add-ons → gear → Manage Extension Shortcuts**.

## Finding broken links {since=0.15.0}

In the **…** menu of a bookmarks database, **Check links** checks the links of the records the view shows (filtered and searched). Flowplan opens every address from the server, follows redirects and writes the result into the record: **Linkstatus** (OK, Weiterleitung, Nicht gefunden, Nicht erreichbar or Fehler – redirect, not found, unreachable, error), **Geprüft** (the day of the check) and, after a redirect, the **Ziel-Link** (target link). If these properties are missing, the first check adds them. New bookmarks databases have them from the start, with the view **Defekte Links** (broken links: not found or error).

During the check the database shows "37 / 500 checked"; **Cancel** stops after the current step, and what is checked stays saved. Only records you may edit are checked, and only public http or https addresses; internal addresses count as an error. After many checks in a short time Flowplan pauses – continue later. A record changed during the check gets no result.

## Installing

- **Chrome, Edge, Brave, Opera:** install it from the **[Chrome Web Store](https://chromewebstore.google.com/detail/flowplan-web-clipper/nfbdggkpnbofffgknafclhiiopjdgkfc)**. It then updates itself. In Edge, allow **extensions from other stores** once.
- **Loading it yourself** (development, your own changes): the extension lives in the source code under `extensions/browser/` and needs no build step. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the folder `extensions/browser`. An extension loaded this way does not update itself: for a new version, replace the files in the folder and click **Reload** on the extension.
- **Firefox:** soon on addons.mozilla.org, where it then updates itself. Until then, open `about:debugging#/runtime/this-firefox` and **Load Temporary Add-on** → the Firefox ZIP (`flowplan-<version>-firefox.zip`) or `extensions/browser/manifest.json`; a temporary add-on is gone after a restart of Firefox. {since=0.14.3}
- **Building the package:** `npm run extension:zip` writes `extensions/browser/dist/flowplan-<version>.zip` for the Chrome Web Store, `npm run extension:zip:firefox` writes `flowplan-<version>-firefox.zip` for addons.mozilla.org. {since=0.14.3}

## Privacy and permissions

- The extension reads a page only when you call it (icon, context menu or shortcut) – it does not run in the background on every page.
- Permissions: `activeTab` (the current page, only after your click), `scripting` (to read it then and to show the message in it), `contextMenus`, `storage` (address, token, the target and tags chosen last) {since=0.13.2} and access to exactly your Flowplan address, asked for only when connecting.
- It only sends to your instance. Cookies are not sent along; the token alone signs in.
- End-to-end encrypted spaces are not offered as targets: the server never writes plaintext into them.
- The server allows requests from browser extensions (CORS) only for the two clipper addresses `/api/clipper/targets` and `/api/clipper/save`, and only with a token – see [API and webhooks](/api-and-webhooks).
