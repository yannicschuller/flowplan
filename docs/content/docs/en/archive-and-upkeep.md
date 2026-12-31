---
keywords: archive, archiving, content upkeep, content manager, stale pages, no owner, overdue reviews, verified, verified until, knowledge base, wiki clean-up, broken links, dead links, check links, bookmarks
---

# Archive and content upkeep

Pages nobody needs any more go to the archive instead of the trash; content upkeep finds stale pages, pages without an owner and overdue reviews, and verified pages show “Verified until …”.

## Archiving pages {since=0.13.0}

A page that is no longer current but should stay on record – a finished project, an old policy – is archived with **… → Archive** (in the page menu at the top or by right-clicking it in the sidebar). Its sub-pages go along; **Undo** in the notice afterwards brings everything back {since=0.17.2}. For a [read-only](/workspaces-and-permissions#locking-and-protecting-pages) page, switch that off first. Several pages at once: select them in the sidebar and choose **Archive** under **⋯** in the selection bar.

Archived pages

- are left out of the sidebar, the search and the quick search, **My tasks**, the graph and **Related pages**,
- do not go into the AI's answers (neither through words nor through meaning search),
- get no more review reminders,
- but stay readable: links and mentions still lead to them, shares and publications stay. At the top of the page it says “Archived on …” with **Restore**.

Unlike the [trash](/pages-and-spaces#trash), the archive deletes nothing after a while. Whoever may move or delete the page may archive and restore it (edit rights on the page and its sub-pages); every action is in the activity log.

## A space's archive

Every space has an archive: **⋯** next to the space name → **More → Archive**. It lists each archived page once – with the day, who archived it and how many sub-pages went with it. **Restore** brings the page back with those sub-pages to where it was; if its parent page is in the trash or archived itself meanwhile, it lands at the top of the space. Sub-pages archived on their own before stay in the archive.

> [!NOTE]
> The search finds archived pages only when asked: through the API with `archived=1` on `GET /api/search`. The commands `page.archive` and `page.unarchive` archive a page and bring it back. A space's Markdown export includes archived pages and marks them in the frontmatter (`flowplan: archived:` with the day); a restore archive keeps them in the archive.

## Content upkeep {since=0.13.0}

Content upkeep shows the pages someone should look after – one filter at a time:

| Filter | Pages |
| --- | --- |
| Not edited | not changed for 3, 6, 12 or 24 months (journal days left out) |
| No owner | without an owner, or the owner is no longer in the workspace |
| Review overdue | the [review date](/page-tags#owner-and-review-date) has come |
| Archived | the archive |

Selected pages can be **archived** together (in the archive: **restored**), or given an owner with **Set owner** or a review date with **Set review date**. Pages you may not edit are skipped and counted. The list shows 50 pages, **Load more** the next ones.

- **For a space**: **⋯** next to the space name → **More → Content upkeep …**, or **Space settings … → Content upkeep …** – for owners of the workspace and the space's owner.
- **For the whole workspace**: **Settings → General → Content upkeep** – for owners of the workspace, with **Overdue reviews** as a shortcut to the list of every review that is due.

Only pages you may read appear.

## Verified pages {since=0.13.0}

When the [owner](/page-tags#owner-and-review-date) of a page with a review date is happy with it, they choose **Mark as verified** – in the hint of the due page or at any time under **… → Owner and review …**. The review date moves on by the rhythm as with **Reviewed**, and everyone reading the page sees “Verified until …” with the next review date at the top. Once that date has come it turns into “Review due”, and the owner is reminded as before. Without a further review date it says “Verified on …”.

If someone else marks the review, someone changes the date by hand or the page gets another owner, the badge goes until the owner confirms again.

## Check links {since=0.16.0}

Collections of links go stale, for example imported [bookmarks](/offline-and-apps#bookmarks). In every database with a URL property, **⋯ → Check links …** finds out which addresses still work. It checks the current view with its filters and search, up to 2,000 links at once. You need edit rights; **Stop** ends the check and keeps what is there already.

| Result | Meaning |
| --- | --- |
| Reachable | The page answers. Temporary redirects count as reachable. |
| Redirected | The address moved for good; the new one is shown next to it. |
| Broken | The page is gone (404 or 410), or the website no longer exists. |
| Unclear | Everything else: a sign-in is needed, no answer in time, the site turns checks away, an error. Open the link yourself. |

A click on a result above the list shows only those records. For redirected links, **Take over** puts in the new address, **Take over all** does so for all of them at once. Links that only lead to a start page now are left out of that: their content is usually gone.

Under **Write the result into properties**, Flowplan puts the result into a select property and the date into a date property, existing ones or new ones. Then you can filter by it or edit the broken links together. Before larger changes a version of the database is kept.

> [!NOTE]
> The server asks for the addresses, not your browser. It signs in nowhere, sends neither cookies nor the name or address of the instance, and does not download the pages. Addresses in private networks (the router, a NAS) are never asked for and are listed as “Unclear”. Each person has at most 150 requests with 20 links each per hour. Nothing is checked automatically in the background.
