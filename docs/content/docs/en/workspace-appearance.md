---
keywords: appearance, themes, logo, colours, font, branding, automatic links, print template
new: print-presets 2026-11-12, themes 2026-12-20
---

# Customizing a workspace

A workspace's name, icon, colours and font, automatic links for recurring terms and your own print templates – set by its owners.

## Appearance

Owners give the workspace a look of its own under **Settings → Appearance**, for example in your organisation's colours and typefaces. It applies to all members and guests while this workspace is open – switching to another workspace switches the look too – and also to its [published pages](/publishing) and [forms](/forms). Two preview cards show the changes in light and dark before you save; **Reset to default** brings back Flowplan's own look.

- **Accent colour**: one from the selection or your own. Flowplan derives the colours for links, buttons, selections and highlights from it, separately for light and dark mode. So that text on the colour and the colour as text stay easy to read (at least 4.5 : 1 as WCAG asks), Flowplan darkens a colour that is too light (in dark mode it lightens one that is too dark) and shows you which colour it actually uses. The accent colour also colours the Flowplan logo in the sidebar, the icon in the browser tab, the workspace tile, initials avatars (the initials are white or dark automatically, whichever reads better) and badges such as "E-mail account" in Settings → Account & security. {since=0.9.6} Charts of a single colour – sparklines, single-series charts, usage rings and bars – are drawn in the accent colour too, in its readable version for light and dark. {since=0.12.1} Colours with a meaning – warnings, errors, callouts, tag colours and charts with several series, whose colours are checked for colour blindness – stay as they are; the sign-in page and the icons of installed apps stay Flowplan blue unless the instance has [its own branding](#instance-branding).
- **Logo colour**: the default is **Follows the accent**. If you pick a colour of its own, it colours only the logo at the top of the sidebar and the icon in the browser tab; everything else keeps the accent colour. The glyph in the logo turns white or dark automatically, whichever reads better. {since=0.12.1}
- **Logo and icon**: your own logo (SVG, PNG or WebP up to 1 MB) and a square icon (SVG or PNG/WebP of at least 512 × 512 pixels, up to 2 MB). The logo replaces Flowplan's mark at the top of the sidebar and sits in the header of the workspace's [shared links and publications](/publishing); the icon is the browser tab's icon while the workspace is open and on its shared pages. Link previews name the workspace and show the icon when the page has no cover. A publication's own logo or favicon comes first. The note "Published with Flowplan" stays in the footer. {since=0.15.0}
- **Background**: Standard (warm), Neutral, Cool or Sepia – each with a matching dark counterpart. There are no free background colours, so text stays readable everywhere.
- **Typefaces**: one each for the interface, for large headings and for code. You can choose Flowplan's own typefaces, the system font and about fifteen others, among them Inter, Atkinson Hyperlegible Next, IBM Plex, Source Sans/Serif/Code, Lora, Literata, Merriweather, EB Garamond and Fira Code. All of them are on your Flowplan server: the browser loads only the chosen ones, and no request goes to an outside font service. Pages whose font was changed to serif use the heading typeface.
- **Custom fonts**: a house font can be uploaded as WOFF2, WOFF, TTF or OTF (up to 5 MB, up to 20 per workspace) and then chosen for any of the three. It counts toward the workspace's [storage quota](/workspaces-and-permissions#storage-quota) and is deleted with the workspace. Only upload fonts whose licence allows use on the web.

Light or dark stays each person's own choice. Under **Settings → Appearance & language → Look in workspaces** you choose which look you see: the **Workspace**'s (the default), Flowplan's own (**Flowplan**) or **Your own**. This applies to your account in every workspace and on all devices.

{since=0.17.1} If you don't see the appearance yourself because a theme, Flowplan's look or your own colours apply to you, the top of **Settings → Appearance** says so; **Show it for me** switches back.

**Your own colours:** With **Your own** you pick your accent colour – from the same swatches as above or with **Custom colour** – and your background. They replace every workspace's accent colour, background, typefaces and logo colour, just for you; the logo follows your accent, and Flowplan adjusts the colour for light and dark for readability just like a workspace's. Your **Font** stays. Other members, published pages and forms still see the workspace's look. If you switch back, your colours stay saved for later. {since=0.12.4}

**Your own font:** Under **Settings → Appearance & language → Font** you choose a different typeface for menus, text and pages, just for you – the system font or one of the bundled typefaces, sans serif or serif. Large headings, code and pages set in serif or mono keep theirs. **Default** is the workspace's typeface or Flowplan's own. The choice applies only to you, on all devices and in the apps; others, published pages and forms still see the workspace's typeface. {since=0.11.5}

**Text size:** Under **Settings → Appearance & language → Text size** you choose how large you read the text of pages, records and comments: **Small**, **Normal** (the default), **Large** or **Extra large**. Headings, code and captions grow with it and the line spacing follows. The choice applies only to you, on all devices and in the apps – pages you share or publish look unchanged to others, and printing uses the normal size. {since=0.13.2}

{since=0.17.0} **Large** and **Extra large** also enlarge the sidebar, menus, toolbars, tables and dialogs. On a phone they grow by one step at most; what lies on a whiteboard or in a notebook keeps its size, so it looks the same to everybody.

{since=0.16.1} In the apps for iPhone, iPad and Android the same text also follows the **system's text size**, up to 150 %. Both together never exceed 150 %.

**Corners:** under **Settings → Appearance & language → Corners** you set how round the corners are in all of Flowplan – buttons, fields, cards, menus, dialogs and the settings alike. Three tiles each show one corner: **Sharp** (square like the window frame), **Medium** (the default) and **Round**. The choice applies at once; pills and profile pictures stay round. It belongs to your account and applies on all devices. {since=0.16.0}

Custom CSS is deliberately not possible: CSS could quietly send content elsewhere, and it would break with updates of the app.

The look and the uploaded fonts are part of the workspace's [content archive](/import-export-versions#content-archive). On import, an owner takes it over into a workspace that still has Flowplan's own look; a look that was already chosen stays.

You'll find ready-made appearances, fonts included, in the [Flowplan Marketplace](https://marketplace.flowplan.org).

## Themes {since=0.16.0}

A **theme** sets the look of the whole interface: colours for light and dark, the three typefaces, type sizes, density, corners and spacing – and a few fixed **layout switches**, such as how the sidebar looks. A theme never contains its own CSS or code. You find the themes under **Settings → Appearance & language → Themes**.

Flowplan comes with four themes:

| Theme | Look |
| --- | --- |
| **Flowplan** | Flowplan's own look (the default); here the workspace's appearance above applies |
| **Clear** | a white sheet, one blue, large calm type, a plain sidebar, the system typeface and tools only when you need them |
| **Lagoon** | cool, light surfaces, a fresh cyan, the system typeface, floating formatting |
| **Atelier** | almost black and white with a clear blue, Inter at 15 px and round panels |

Clear, Lagoon and Atelier are inspired by Notion, AppFlowy and AFFiNE; only colours, sizes and ideas were taken.

**Who sees which theme:** owners choose under **The workspace's default** the theme for everyone who hasn't chosen one of their own. Under **Your theme**, or right in the [introduction](/settings#the-introduction) {since=0.17.0}, you choose one for yourself, in every workspace and on every device; **As the workspace** follows the default again. Light or dark, your font, your text size and your corners stay your choice. Admins can install themes for the whole instance.

**Your own themes:** **Duplicate and edit** turns any theme into a copy you adjust. The controls are on the left – colours for light and dark, typefaces, sizes, density, corners, spacing and switches – and on the right a preview shows the sidebar, a document, a table, a card, a calendar, a menu, a dialog, buttons and fields in light and dark. The app changes only with **Save and apply**. If a text is too faint (below 4.5:1) or light and dark are swapped, the editor names the place and doesn't save; Flowplan makes the accent readable by itself. Your own theme belongs to you, to the workspace (owners) or to the instance (admins).

**Keeping the workspace's typeface:** a theme brings its own typefaces. In the editor, choose **Same as the workspace** under **Typefaces** for the interface, headings or code, and your theme uses the typeface from the appearance of the workspace that is open, an uploaded one too. If it has none of its own, Flowplan's applies. An exported file and the marketplace get Flowplan's typeface in that place. {since=0.17.1}

**Switches:** a plain sidebar (one head row with the inbox and a new page, Home and Meetings as tabs), the workspace at the bottom of the sidebar, the active row grey and bold, the formatting toolbar only on demand (your own setting wins), “+ Tag / + Property” only when pointing at the page's head, the tools of database views as icons beside the tabs, a quiet top bar with “Edited … ago” and “Copy link”, and **Get started with** on empty pages. No switch removes a function; what it moves stays reachable.

**Calmer still:** four more switches, all used by **Clear**: **Get started with** stands at the bottom of an empty page, and the writing area reaches down to it. The document list's button is left out while the list is closed (the shortcut and the quick search open it). Pages without an icon of their own show none; **Add icon** appears when you point at the page's head. **Add sub-page** below the page is gone, the **+** in the sidebar stays. {since=0.17.0}

**Quiet page tree:** one switch, also on in **Clear**. Spaces look like **Collections**: text with the arrow after it, and a symbol only if someone chose one. The arrow of a page with sub-pages appears in place of its icon while you point at the row or it has the focus. On touch screens it stays beside the icon. {since=0.17.0}

**Sharing:** **Export as a file** saves a theme as a JSON file, **Import a theme from a file …** opens such a file in the editor. **Publish …** submits it to the [marketplace](/marketplace), with four preview pictures Flowplan draws from the theme – [straight from the dialog](/marketplace#submitting-straight-from-flowplan) if you like. {since=0.16.1}

## Instance branding {since=0.15.0}

Admins give the whole instance a face of its own under **Settings → Instance → Name & version → Branding**. Without your own pictures Flowplan's look stays; permissions and sign-in never change.

- **Logo**: on the sign-in page, in the sidebar and in the header of shared pages of workspaces without a logo of their own. {since=0.18.0} Forms, customer requests, the template gallery and the "not found" page carry it as well, without one the **instance name**.
- **App icon and favicon**: from an SVG or a PNG/WebP of at least 512 × 512 pixels the server draws the browser tab's icon (32 px), the Apple touch icon (180 px), the installed app's icons (192 and 512 px) and a maskable icon.
- **Sign-in page picture**: in the coloured panel of the sign-in on wide screens (PNG, WebP or JPEG up to 5 MB).
- **Installed app name** and **Short name**: in the web app manifest, so when installing as an app; the app name is also the start page's title and ends the tab titles of the pages before signing in.
- **Sign-in accent colour**: for the pages before signing in, derived readable for light and dark like a workspace's.

The **Instance name** stays in the **Instance** tab. The server cleans uploaded SVGs: scripts, `foreignObject`, event handlers and references to the outside are removed. It tells a file's type by its content, not its name. Every change is in the [activity log](/administration#activity-log).

**Domain profiles:** when the instance is reachable under several addresses, each can get its own branding: name, logo, app icon, app name, sign-in picture and accent, and a workspace members land in first on that address. Possible are the app's address (`APP_URL`), the [address for public pages](/configuration-storage#own-address-for-public-pages) and the further addresses in `APP_ALIASES`; any other address shows the instance branding, whatever the browser sends as host. Each address has its own sign-in (cookies are per address); passkeys and SSO work only on the `APP_URL` address. E-mails always carry the instance name.

Shared pages and publications keep the small note "Made with Flowplan" in the footer, along with the legal notice, privacy policy and licence. Own icons for the desktop and phone apps are not available yet.

## Automatic links

Owners set up rules under **Settings → Workspace → Automatic links** that turn text like `ABC-123` into a link while you write – to the ticket in Jira or the issue on GitHub, for example. The rules apply to every member and guest of the workspace. Each rule has an optional name, a **pattern** (a regular expression, at most 200 characters), a **link template** and a switch to turn it off and on; at most 50 rules.

In the template, `{match}` stands for the whole match, `$1` to `$9` (or `{1}` to `{9}`) for the groups in parentheses. The values are inserted URL-encoded, and the template must start with `https://`, `http://` or `mailto:`. Examples:

| Pattern | Link template | Text | becomes |
| --- | --- | --- | --- |
| `\bABC-\d+\b` | `https://jira.example.com/browse/{match}` | ABC-123 | https://jira.example.com/browse/ABC-123 |
| `#(\d+)` | `https://github.com/acme/app/issues/$1` | #42 | https://github.com/acme/app/issues/42 |

**Try it** shows for a sample text which parts become which link. Invalid patterns, patterns that match empty text, nested repeats like `(a+)+` (they can slow the browser down) and templates without a valid address are marked and not saved.

Ready-made link rules for common services are in the [Flowplan Marketplace](https://marketplace.flowplan.org).

## Print presets

Under **Settings → Workspace → Print presets** owners create [print presets](/print-and-pdf#print-presets) for everyone in the workspace – named print options such as “Clean for external” – and pick a default preset with the star. Members and guests pick them in the print window but cannot change them.

## Workspace features {since=0.13.0}

Under **Settings → Workspace → Features** owners switch building blocks off for the whole workspace – with the same cards as in your own [settings](/settings#building-blocks-as-cards). Switched off, nobody in this workspace can create anything of it any more:

- **Hidden for every member:** the ways in are gone from **New page**, the "/" menu, **Add view** and everywhere else. In their own settings the card is greyed and locked with **Switched off in this workspace**.
- **The server refuses it:** new pages, views, properties, comments, public links and the like answer 403 with "… switched off in this workspace" – also through the API and MCP. With **AI**, the AI is off in this workspace.
- **What exists stays readable and editable:** a whiteboard from before opens as always, with the notice **“Whiteboards” is switched off in this workspace.**
- {since=0.17.1} **Links to chat, meetings and calendar:** whoever opens one reads that the block is off; owners get to the switch with **Switch on in the settings**.

A block another one needs takes it along (**More views** takes **Calendar sync**). If the workspace already has something of it, Flowplan asks first, such as "This workspace has 2 whiteboards – switch “Whiteboards” off anyway?". Members see the cards read-only with who changed them last; everyone can also hide more for themselves. What the administration switched off for the whole instance ([Features of this instance](/instance-features)) is greyed here as well. How the three levels – instance, workspace and you – work together is in [Choosing features](/feature-assistant#three-levels).

**Chat**, **Calls**, **Scheduled meetings** and **Guest links** are off in every workspace until the owners switch them on here ([Chat](/chat), [Calls](/calls), [Scheduled meetings](/scheduled-meetings)), and so are [Appointments](/appointments) {since=0.17.0}. The administration can switch chat on for new workspaces from the start ([Features of this instance](/instance-features#chat-in-new-workspaces)). {since=0.14.0}
