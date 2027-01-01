---
keywords: media library, media, reuse, existing image, existing file, duplicate, duplicates, merge, identical, cover, mention, rename, file name
---

# Media library

**Media** in the sidebar shows the files of all pages you can read. Besides finding files and [deleting them](/media-and-files#deleting-media), you can use a file in other places without copying it and tidy up files that are there twice.

## Reuse files {since=0.13.4}

- **In a document**: type `/media` (or `/mediathek`) and choose **From the media library**. Search by name, filter **Images** or **Documents** and click a file: it appears as the same block as an upload – a picture, a PDF card, a file card. **Upload from device …** in the same dialog leads to the usual upload.
- **As a cover**: in **Change cover**, the **Media library** tab lists the images of the workspace.
- **With @**: the [mention dialog](/links-and-mentions) also finds files by name and inserts a link to the file.
- **From Media or a folder**: a file's menu (right-click, long-press on touch screens) has, under **More**, **As a record in a database …** – a new record named after the file, with the file in a Files property, as when you [drop files onto a database](/databases#drop-files-onto-a-database) – and **Insert into page …**, which adds the file's block at the end of a page. {since=0.18.0}

For files from a [folder](/folders), Media names the folder and opens it with a click. Their menu has **Move …**, and every file's menu has **Copy to folder …** under **More**. {since=0.17.0}

Reusing doesn't copy the file: it stays a file of its page, takes up storage once and keeps its address. Whoever can read the page you inserted it into sees it there – as long as that page shows it, also through a share link or a publication of that page. Nobody else gets access this way: a file of a private page stays hidden from people who can read neither that page nor one that shows it. In [encrypted spaces](/encrypted-spaces) files can't be reused. A file moved to the trash is missing everywhere it is shown.

## Duplicates {since=0.13.4}

When files are there more than once, Media shows a hint such as **3 duplicates**, and the **Duplicates** filter lists them in two groups:

- **Identical files** have the same content, byte for byte – whatever their names.
- **Maybe the same** have the same name and size, but different or not yet checked content. Have a look before you delete one.

**Merge** keeps one file of an identical group – the oldest, or the one you pick with **Keep** – and changes every place that shows one of the others to show it instead: documents, records and their Files properties, covers, whiteboards, comments, notebooks and dashboards. The others go to the [trash](/pages-and-spaces#trash), from where you can restore them. You can merge if you may edit every page involved; otherwise the group names the pages that block it – pages you can't read are only counted.

Files in [folders](/folders) always stay in place: if a document's file is identical to one in a folder, the one in the folder stays; two files from folders are not merged. {since=0.17.0}

Annotations on a PDF belong to its file: if one file of a group has annotations, merging always keeps that one; if several have annotations, the group shows **Different annotations, can't be merged** with the pages that show them – you can still delete one of them by hand.

If you upload a file that already exists in the workspace with the same name and content and that you can read, it isn't stored a second time: the existing file is used. Attachments of comments and PDFs (because of their annotations) are always stored on their own.

## Renaming files {since=0.15.0}

Give an uploaded file a better name – a PDF called `scan-0042.pdf`, say, becomes **Booking confirmation.pdf** – without downloading and uploading it again. **Rename** is in these places:

- the menu of a file, PDF, video, audio or image block (its handle),
- a **Files** property of a record, next to the file (pencil icon),
- the PDF viewer, the [PDF side panel](/media-and-files#pdf-in-the-side-panel) and the image viewer,
- **Media**: the pencil icon on the file or its menu.

You edit the name; the extension stays and is shown beside the field. **Enter** renames, **Escape** cancels. The name can't be empty, can't contain `/`, `\` or control characters, can't start with a dot and is at most 200 characters long with the extension. Names don't have to be unique – only in a [folder](/folders) each name exists once {since=0.17.0}.

The file keeps its content, address, permissions and every link to it. Downloads, search, Media, exports and file cards show the new name. Blocks that show the file under its name – a file card, an image's alternative text, a link whose text is the name – always show its current name, on shared and published pages too; the pages themselves don't change. A label of your own stays. People who have the page open see it right away. Anyone who may edit the file's page may rename it – as for [deleting](/media-and-files#deleting-media). Files in [encrypted spaces](/encrypted-spaces) can't be renamed, because their name is encrypted with the content. Through the [API](/api-and-webhooks) it's the command `file.rename`, for AI assistants the [MCP tool](/mcp-tools) `rename_file`.

## Versions of a file {since=0.17.0}

When a file has changed, upload it as a new version instead of a second file. **Its address stays**, and every page that shows it shows the new content. **Upload new version …** and **Versions …** are in the file's menu: in [folders](/folders) and in **Media** under **More**, on file and image blocks, in a **Files** property and in the PDF viewer.

**Versions …** shows who uploaded which version when, and how large it is. You can view, download and **restore** each one. Restoring makes a new version; the one so far is kept too.

- **The same kind**: a PDF replaces a PDF, a picture a picture. The name stays, the extension follows the new content.
- **Annotations on PDFs** stay with the version they were made on. The new one starts without them; Flowplan tells you before the upload. When you restore the old version, they are back. If a new version arrives while you are still writing, your strokes can no longer be saved: Flowplan tells you, and **Download with annotations** gives you the PDF you wrote on together with them.
- **Who may do it?** Everyone who may edit the file's page. People who can only read always see the current version, and so does everyone with a share link.
- **How long?** Normally the last 20 earlier versions are kept, each for 90 days. They count towards the [storage](/account-limits). Administrators [change both](/administration#limits-retention) – with 0 versions, a new version replaces the content for good – and see under **Storage & backup** how much space they take.

Copies start without earlier versions, and exports contain only the current one. There are no versions for files in [encrypted spaces](/encrypted-spaces), in the chat and in comments, for recordings and clips, and for the files of notebooks.
