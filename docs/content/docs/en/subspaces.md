---
keywords: sub-space, sub-spaces, subspace, folder, space in a space, wiki, wiki home, overview page, pinned, separate access, permissions, groups, department, handbook, cards, cover, icon, properties on cards
---

# Sub-spaces

Sub-spaces are folders inside a space: with their own pages, their own sub-spaces, an overview page and, if you like, their own access.

**Related:** [Pages and spaces](/pages-and-spaces) · [Workspaces and permissions](/workspaces-and-permissions)

## Create a sub-space {since=0.13.0}

**Add sub-space …** is in the **⋯** menu of every space in the sidebar, in the menu of every sub-space (right click or **⋯**) and on its overview page. Enter a name and choose who has access:

- **Like “Space”** (the default): everyone who sees the parent space, with the same permissions. Changes there apply here too.
- **Separate access**: only you and whoever you add in the sub-space's settings.

Sub-spaces go at most three levels deep: space → sub-space → sub-space → sub-space. Anyone who may edit in the parent space can create one. Encrypted spaces have no sub-spaces.

In the sidebar a sub-space shows as a folder with the number of its pages, its pages and sub-spaces below it. A lock marks separate access. The arrow expands and collapses the folder, a click on the name opens the overview page. When you open a page in a sub-space, its folders expand and the path at the top shows **Space / Sub-space / Page**.

Give a sub-space an icon or a colour under **⋯ → Space settings …** and it shows everywhere instead of the folder: in the sidebar, in the tab, at the top of its overview page and on the cards, in the list and on the wiki home of the space above. {since=0.13.2}

Show a sub-space as a [library](/library#gather-shelves-in-one-space) in its settings under **Reading and library**, and a click on its name opens its shelf instead of the overview page. That way you gather many shelves in one space. {since=0.18.0}

> [!TIP]
> A sub-space inside a sub-space opens as an overview page of its own when you click its name. To expand and collapse it like a folder, use the arrow in front of it in the sidebar – its pages and sub-spaces then show right below.

## Order and menu {since=0.13.2}

The sub-spaces of a space stand in the sidebar in an order everyone sees – on the overview page above as well. Drag a sub-space with the mouse above or below another in the same space; a line shows where it lands. Or use **Move up** or **Move down** in the sub-space's menu. Anyone who may edit in the parent space can reorder – as with pages. Dragging never moves it into another space; you do that [in its settings](#move-into-another-space).

Open the menu by right-clicking the sub-space, with **⋯** on its row, with the context menu key or, on a phone, with a long press. It shows only what you may do:

- **Open** and **Settings…** (like the gear on the overview page)
- **New page** and **Add sub-space …** in this sub-space
- **Move up** / **Move down**
- **Expand all** / **Collapse all**: its pages and the sub-spaces below
- **Copy link**, [Keep offline](/what-works-offline#keep-offline), **Export as Markdown …** and **Publish on the web …** ([publish a whole space](/publishing#publish-a-whole-space)) {since=0.16.0}
- **Move to trash …** (for whoever manages it), with the same question as below

## Move into another space {since=0.18.0}

Under **⋯ → Space settings … → General → Parent space** you put a space into another one, a sub-space into another parent, or with **No parent space** at the top level. Its pages and sub-spaces move along. Only spaces you may edit in and that it fits into are offered: at most three levels deep, not encrypted, not itself and nothing below it. Whoever manages the space and sees it can move it; out of a private space only someone who manages that one too.

After **Save**, Flowplan asks first and names who gets or loses access:

- **Without access of its own**, the space follows its new place: everyone who sees the parent space sees it, at the top level the whole team. Permissions a top-level space gave to single people, groups or guests rest while it lies in another one.
- **With access of its own**, still only the people listed see it.
- Whoever manages the parent space also manages the space in it.
- When a space is [closed to AI](/ai#close-pages-and-spaces-to-ai), so are the spaces in it. The question says so if AI can read the space after the move, or no longer can.
- It also names a [Git export](/markdown-git-export#git-export-of-a-space) at the new place that takes the space along and, for your own private space, the emergency access of your trusted contacts, which covers only private top-level spaces.
- Inside a private space it also says: if the account that space belongs to is deleted, all spaces in it go too.

The question shows names only if you may see the access lists of both spaces. **Undo** in the message afterwards puts the space back. The message offers it only if you may move the space back.

## Who sees what {since=0.13.0}

Under **⋯ → Space settings …** on the sub-space (or the gear on its overview page) you find **Who has access?**:

- **Like “Space”**: the sub-space follows the parent space. If that is private, so is the sub-space.
- **Separate access**: only the sub-space's owner and the people and [groups](/workspaces-and-permissions#groups) in the list – each with **View** (read and comment) or **Edit**. This may be narrower than the space: someone who sees “Company” does not see “HR” because of that.

Sub-spaces inside inherit this again, or have their own. The permissions apply wherever pages appear: the sidebar, search, links and “Linked from”, mentions, embedded pages, exports and restore archives, the API and the MCP server, the trash. Someone who may not see a sub-space does not even learn its name – unless a single page in it was shared with them under **Share**.

The access is changed by whoever manages the sub-space: workspace owners and the owner of the sub-space or of a space above it. Switching back to “Like Space” or giving rights only works for someone who sees the sub-space themselves.

> [!NOTE]
> Moving a page into a sub-space with separate access leaves it visible only to those with access; moving it out makes it visible to everyone who sees the destination. Moving needs edit rights in both – as between spaces. Out of a private space or a sub-space with separate access, only whoever manages it moves pages. {since=0.17.1}

## Export sub-spaces {since=0.17.0}

When you export a [whole space](/export#export-a-whole-space) as a Markdown ZIP, PDF or e-book, all sub-spaces you may read come along – as nested folders in the ZIP, otherwise as parts of their own. For the [Git export](/markdown-git-export#git-export-of-a-space) the switch **Include sub-spaces** decides. To export just one sub-space, use **⋯ → More → Export as Markdown …** on it.

## The overview page {since=0.13.0}

A click on a sub-space opens its overview. Choose how it looks in the settings under **Overview page**:

- **Wiki home** (the default): name and description at the top, then the **pinned** pages, under **Pages** every other page of the sub-space (with pinned pages the section is called **More pages**) {since=0.13.2}, under **Sub-spaces** the sub-spaces as cards with their first pages and “N pages →”, and on the right **Recently changed** (sub-spaces included). A recently changed page shows in both lists. {since=0.13.2}
- **Cards**: all pages and sub-spaces as cards, filtered by documents, folders or databases. A page with a cover shows it at the top of its card as a thumbnail. {since=0.13.2}
- **List**: a table with title, type, changed, created and sub-pages; click a column to sort.
- **Custom page**: a page of the sub-space is the overview and opens directly.

**Wiki home**, **Cards** and **List** at the top of the overview switch the view; whoever may edit in the sub-space changes the overview for everyone this way. Pin pages with the pin in the list or under **Pages**.

## What the cards show {since=0.13.2}

In the **Cards** view, choose under **On the cards** what each card shows at a glance:

- **Tags**: the page’s [tags](/page-tags) as coloured chips (on by default).
- **Date**: **Recently changed** (the default), **Created** or **No date**.
- **Properties**: up to two of the pages’ [properties](/page-tags). A text property shows as a short description below the title (two lines at most), others – such as a date or a select – as a line with their name.

The choice applies to the sub-space and everyone who sees it; whoever may edit in the sub-space can change it. The cards only show values of pages you may read.

## Delete, restore, duplicate {since=0.13.0}

- **⋯ → Move to trash …** {since=0.18.0} asks where the pages go: **Move to “Space”** (pages and sub-spaces stay and get its access; only for someone who sees the sub-space and may edit in the space) or **Into the trash too**.
- A space in the trash takes its sub-spaces along; **Restore** brings back everything that went with it. A sub-space whose space is in the trash only comes back with it.
- **Duplicate space** copies the sub-spaces you may see. Separate access is not copied: the copy of a sub-space with separate access is visible only to you at first.

> [!NOTE]
> In the API a sub-space is a space with `parent_id`: `space.create` with `parentId`, `space.move` moves it, `space.reorderChildren` with `parentId` and `order` changes the order of a space's sub-spaces {since=0.13.2}, `space.overview` changes the description, overview, pinned pages and, with `cards` {since=0.13.2}, what the cards show; `GET /api/space-cards` returns the values of the chosen properties. Tags and properties of a space do not apply in its sub-spaces – create them for the whole workspace when they are needed everywhere.
