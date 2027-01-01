---
keywords: publish, public, website, web, public link, custom domain, appearance, search engines, veröffentlichen
---

# Publish on the web

Make a page and its sub-pages or a whole space readable for everyone with the link – with a side bar, a look of its own and, if you like, under your own domain. People and links with their own permissions are covered in [Sharing](/sharing).

In the **Web** tab, the **Publish on the web** switch makes the page readable for everyone with the link. Then come the public link (**Copy** or open it) and the options:

- **Also publish the current sub-pages**; **Add new sub-pages to the selection** brings in ones created later.
- **Publish new sub-pages automatically** (only together with the sub-pages): pages that are later created under the published page, moved there, duplicated there or restored there – also by others and at any depth – are public without another step, with this publication's password, expiry, copy setting and look. If such a page is moved out again, it is no longer published. Never published automatically: pages you could not publish yourself (without your edit rights), journals with a PIN, workflow pages and pages of encrypted spaces. If you switch the option off, the sub-pages that joined until then stay published; new ones no longer join.
- **Visitors may copy it into their workspace** – only what the publication shows.
- **What a copy holds:** documents, databases with their public properties, whiteboards as visitors see them (without comments, votes and reactions; cards and links only to pages copied along), and notebooks with their sheets, paper and handwriting. Kinds of pages that can't be copied (dashboards, for example) are left out – the copy names them afterwards, and their sub-pages go below the nearest copied page. {since=0.16.0}
- **Show ↗ arrow after links:** whether links to the web on the published page carry the small arrow. Preset from your setting [Icon on external links](/links-and-mentions#page-links-and-mentions); publications from before this version keep the arrow. {since=0.9.7}
- Databases appear with their views – table, board, gallery, list, feed, calendar, timeline and chart (also with series and more values) –, records and record documents. A view is only published if all properties it needs are public. Person properties, relations, formulas, rollups and internal comments stay private. Database pages use the window's full width, as in the app. {since=0.11.0}
- **Whiteboards** can be published like any other page: visitors see the whole board read-only, with its notes, texts, shapes, frames and the images and GIFs placed on it. To arrange a board together with others, share it by link with edit access instead (see [Sharing](/sharing#editing-whiteboards-and-notebooks-with-guests)).
- The **timeline** looks as in the app, read-only: with the period and zoom you saved in the view, the two-row axis, milestones as diamonds, titles that stay at the left edge and the chosen public properties beside them, weekends, today's line and the view's sorting. Records outside the period stay as empty rows, cut bars are marked. Dependency arrows and the critical path appear as set up – only between published records, and not when a read rule protects the dependency property. Visitors can scroll and zoom; nothing is saved. {since=0.11.0}
- Files linked in published pages are public; other uploads are not.
- Switching it off, deleting or moving a page out of the published tree revokes access immediately, including to files.
- **Switching off and on again:** Flowplan asks before switching it off, since every link you already sent stops working. Switch the publication on again later and the same publication comes back: the same address, the same password and expiry (an expiry that has passed is dropped), the same sub-page options, copy setting, side bar and look. While it is off, nothing shows at the address. If the administration ends a publication (after a report, for example), switching it on again gives it a new address. The same holds for a whole space. {since=0.16.0}
- If a page has headings, visitors show its **outline** with the list icon to the right of the text (on a phone, the round button at the bottom right). It marks where you are reading and jumps to a heading on click. The browser remembers whether it is open – as in the editor.
- **Side bar with all published pages:** tree and search on the left, see [Side bar and search](#side-bar-and-search). {since=0.16.0}

## Side bar and search {since=0.16.0}

When a publication has more than one page, visitors see it like a website: on the left a **side bar** with the publication's title, a search field and the tree of the published pages. The open page is marked and the pages above it are expanded; the arrows expand and collapse branches. The path above the title names every page above, and the list of sub-pages below the page is left out.

- **Search:** from two characters, over the titles and text of the published pages – never over unpublished pages, records, comments or files. A result opens the page at the match where the browser can. With a password, it searches only after unlocking.
- **Width:** on wide windows the side bar is on the left, the text in the middle and the **outline** on the right. When it gets narrower, the outline makes room first (then behind its button); on tablets and phones the menu button at the top left opens the side bar as a drawer, <kbd>Esc</kbd> closes it.
- **Switch it off:** **Side bar with all published pages** in the **Web** tab (only with sub-pages). Without it, the path and the list of sub-pages stay. A single page never shows one.

## Publish a whole space {since=0.16.0}

`⋯` next to a space in the sidebar → **More → Publish on the web …** turns the whole space into one website. The **Publish on the web** switch publishes every page of the space; pages that are later created there, moved in or restored join by themselves – as with **Publish new sub-pages automatically**.

- **Start page:** the page the link opens (preset: the first page at the top of the space). Another start page keeps the link, the look and the custom domain. A page that is already published on its own can't become the start page; the start page's **Web** tab is changed here, not there.
- The same options as for a page: side bar, copying, arrow after links, look, password, expiry and [custom domain](#custom-domain). The domain's sitemap lists every page of the space.
- **Never included:** pages the publishing person may not edit, journals with a PIN, protected pages, workflow pages and sub-pages of private records. Encrypted spaces can't be published at all; sub-spaces are not part of it.
- Everyone who may write in the space can do this, within the same [limits of public sharing](#who-may-share-publicly-on-this-instance). If the start page goes to the trash, the publication ends; if it is moved to another space, the website can't be reached until you choose a new start page.

## Who can publish {since=0.11.6}

Publishing needs edit rights on the page, just like creating links – someone who may only read the page can't make it public. It also works while the page is open in reading mode.

When the **Publish on the web** switch is greyed out, the reason is shown below it:

- **The page is read-only:** switch **Read-only** off in the page menu ([Page actions](/pages-and-spaces#page-actions)). A read-only page is protected against every change, including changes to who can see it.
- **The feature is switched off for the instance** (**Settings → Instance → Name & version → Features → [Features of this instance](/instance-features)** {since=0.14.1}): pages of a switched-off feature open read-only and can't be published.
- **You don't have edit rights** on the page.

Anyone who has the link can pass it on – a published page is public. To control who sees it, use a link with a [password and expiry date](/sharing#password-and-expiry-date) or [invite people](/sharing#share-a-page-with-a-person).

### Who may share publicly on this instance {since=0.13.0}

The administration can limit public sharing against abuse ([Account limits](/account-limits#public-sharing)): new accounts may then publish, create links in the **Links** tab and make forms public only some days after they were created and with a confirmed e-mail address, and there can be a daily limit of new public links and publications. The share dialog then greys out the switch and **+ New link** and says why – with the date it becomes possible. Sharing with people and members-only forms are not affected.

## Links to other sites {since=0.13.0}

On published and shared pages, public forms and shared records and whiteboards, a click on a link to another site first shows where it leads (“Open link: example.com?”) – the full address included. **Open** opens it in a new tab without passing on where the visitor came from, **Cancel** or <kbd>Esc</kbd> stays. Links within the instance, e-mail addresses and phone numbers open as before. This way nobody lands on a lookalike sign-in page unawares.

## Note under public pages {since=0.13.0}

When the instance links a legal notice or privacy policy, the footer of published and shared pages and public forms also says “Content created by users – the operator is not its author.” It does not appear on the sign-in page.

If the instance has an [own address for public pages](/configuration-storage#own-address-for-public-pages), public links point there; old links keep working and redirect.

## Light, dark and back to the view {since=0.11.0}

Shared and published pages – [single shared records](/sharing#share-a-single-record) too – have a small sun or moon button at the top right. It cycles through **automatic** (like the visitor's device), **light** and **dark**. The browser remembers the choice on this device, like [Light and dark](/offline-and-apps#light-and-dark) in the app (local storage, `flowplan-theme`, no cookie). The publisher cannot preset it; without a choice, the device decides.

- **Normal or full width:** the button beside it, in wide windows, except for databases. The page starts in your width; the browser remembers the choice per publication (local storage). {since=0.18.0}
- **Back to the view:** when a visitor opens a record from a database view, **← Back to <view>** appears above the path. It returns to the same view, month (calendar, timeline) and scroll position. The record's address holds the view and its month (`?row=…&view=…&month=…`), this tab the scroll position (session storage). Opened any other way, the record shows just the path.
- **Record beside the view:** in windows from 1000 pixels wide, a record opened from a view shows in the side panel beside it, with title, public properties and text; <kbd>↑</kbd>/<kbd>↓</kbd> step through the view's records, **Open as page** leads to the record's own page. Otherwise, or with ⌘/Ctrl-click, it opens as a page. {since=0.11.0}
- **Many records:** a view first shows 500 records (a board 500 per column); **Show more** adds the next 500, also without JavaScript. {since=0.18.0}
- **Title in the path:** the path ends with the record's title instead of "Record"; long titles are shortened, the tooltip has the full one. If visitors may not read the title property (for example through restricted [visibility](/properties-and-formulas#property-visibility)), it stays "Record".

## Flashcards through a link {since=0.10.0}

A [flashcard deck](/flashcards) shows its **Study** view through a link with its own permissions or as a publication:

- **Browse**: every card as a grid, 100 per page; a click or **Turn over** shows the back. Without JavaScript, **Turn over** folds the back open below the card. {since=0.11.0}
- **Practise**: the focus mode with ratings, without an account. The learning state lives in the visitor's browser only (in local storage under `flowplan-study:` and the link) – no cookie, nothing goes to the server. A note says so once; **Delete progress** on the page removes it after a confirmation. If the browser allows no storage, the practice lasts for that session only.
- A study view is public only when every property of the card mapping is public; private records never become cards. Pictures come through the link, password and end date apply as to everything else.
- Someone signed in to the workspace who may read the deck gets **Study in Flowplan** with their own learning state. A copy of the publication keeps the card mapping.
- **Study in Flowplan** opens the deck in the app on the same study view and starts the focus mode right away – in the phone app too. If the view no longer exists, the deck's first study view opens with a note. On a custom domain there is no such button. {since=0.11.0}

## How the page looks to others {since=0.11.6}

Published and link-shared pages look the way you see them: where the page icon sits (above or next to the title), your font and whether done tasks are struck through come from your settings under **Appearance & language** when you publish or create the link. In the share dialog's **Web** tab you can change them for one publication (**Page icon**, **Font**, **Strike through done tasks**) without changing your own settings. Light or dark mode and language are the visitor's own.

## Previews in messengers and social networks {since=0.11.6}

Share a publication's address in a messenger or social network, and the preview shows the page's title, the start of its text (about 200 characters) and its cover image. A page without text, or with a cover colour instead of an image, shows only the title. Behind a password or expired, the preview shows nothing of the page, only Flowplan's general one. The same goes for named links from the **Links** tab.

Without a cover image Flowplan draws a preview image: the title, the start of the text and below them the space, the instance's name or the address. A new title changes the image too, but messengers often keep old previews. Titles in scripts the image has no letters for (such as Cyrillic or Chinese), or made of emoji only, give an image without the title. With a logo or icon of the workspace, instance or publication, no image with Flowplan's mark is drawn: the preview shows the icon if there is one. {since=0.16.1}

## Report content {since=0.12.4}

Under every published page, the footer holds the link **Report content**. There visitors without an account report content they believe is illegal or breaks the instance's rules – with a reason, a description and (except for abuse material) name and e-mail address; the reported page is fixed. The report goes to the instance's admins. If they then end the publication, you get a statement of reasons by e-mail and in the inbox – with the reason, a note and where to turn to, but without the notifier's name. Admins can switch reports off; then the link is missing. More under [Reports of public content](/content-reports).

## Appearance

In the **Web** tab, **Appearance** folds open below the options. There you set the look of the publication: **logo** and **favicon** (an HTTPS address or an uploaded file the publication shows), **accent colour**, **footer text** and **hide “Published with Flowplan”** – applied with **Save appearance**.

## Custom domain

When it is switched on under **Settings → Instance → Extensions & domains** (**Custom domains for publications**), a publication can also be shown under your domain, such as `docs.example.org`:

::: steps

1. In the **Web** tab, open **Custom domain**, enter the domain and choose **Add domain**.
2. At your DNS provider create the TXT record shown: name `_flowplan-verify.docs.example.org`, value `flowplan-verify-…`. Only this TXT record verifies the domain.
3. Point the domain at the Flowplan instance with a CNAME (or A/AAAA) record.
4. Choose **Check now**. The reverse proxy obtains the HTTPS certificate – see [Custom domains for publications](/coolify-and-proxy#custom-domains-for-publications).

:::

**Set up a custom domain …** does it step by step: the domain, the DNS records with copy buttons (names without the zone, one line per common provider), the check explained, HTTPS, which page it shows, a summary. **Just add it** on the first step adds the domain as before. {since=0.14.1}

A verified domain stays verified until you remove it – including domains verified another way in the past. A domain that is still not verified after 7 days is released again; after that someone else may enter it.

Under the domain there are short addresses (`/` for the start page, `/<page ID>` for sub-pages), a `sitemap.xml` and `robots.txt` of its own, and search engines may index the pages; the `/share/…` link names them as the canonical address. The domain shows only this publication: no sign-in, no app, no API apart from the publication's read access, no cookies, and the pages cannot be embedded in other sites.

Publications with a password cannot be shown under a custom domain. When the publication ends, the domain answers with 404.

> [!WARNING]
> Embedded videos and external images load content from their provider when viewed. This also applies to published pages.
