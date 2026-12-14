---
keywords: archive, archiving, content upkeep, content manager, stale pages, no owner, overdue reviews, verified, verified until, knowledge base, wiki clean-up
---

# Archive and content upkeep

Pages nobody needs any more go to the archive instead of the trash; content upkeep finds stale pages, pages without an owner and overdue reviews, and verified pages show “Verified until …”.

## Archiving pages {since=0.13.0}

A page that is no longer current but should stay on record – a finished project, an old policy – is archived with **… → Archive** (in the page menu at the top or by right-clicking it in the sidebar). Its sub-pages go along. Several pages at once: select them in the sidebar and choose **Archive** under **⋯** in the selection bar.

Archived pages

- are left out of the sidebar, the search and the quick search, **My tasks**, the graph and **Related pages**,
- do not go into the AI's answers (neither through words nor through meaning search),
- get no more review reminders,
- but stay readable: links and mentions still lead to them, shares and publications stay. At the top of the page it says “Archived on …” with **Restore**.

Unlike the [trash](/pages-and-spaces#trash), the archive deletes nothing after a while. Whoever may move or delete the page may archive and restore it (edit rights on the page and its sub-pages); every action is in the activity log.

## A space's archive

Every space has an archive: **⋯** next to the space name → **Archive**. It lists each archived page once – with the day, who archived it and how many sub-pages went with it. **Restore** brings the page back with those sub-pages to where it was; if its parent page is in the trash or archived itself meanwhile, it lands at the top of the space. Sub-pages archived on their own before stay in the archive.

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

- **For a space**: **⋯** next to the space name → **Content upkeep …**, or **Edit space … → Content upkeep …** – for owners of the workspace and the space's owner.
- **For the whole workspace**: **Settings → General → Content upkeep** – for owners of the workspace, with **Overdue reviews** as a shortcut to the list of every review that is due.

Only pages you may read appear.

## Verified pages {since=0.13.0}

When the [owner](/page-tags#owner-and-review-date) of a page with a review date is happy with it, they choose **Mark as verified** – in the hint of the due page or at any time under **… → Owner and review …**. The review date moves on by the rhythm as with **Reviewed**, and everyone reading the page sees “Verified until …” with the next review date at the top. Once that date has come it turns into “Review due”, and the owner is reminded as before. Without a further review date it says “Verified on …”.

If someone else marks the review, someone changes the date by hand or the page gets another owner, the badge goes until the owner confirms again.
