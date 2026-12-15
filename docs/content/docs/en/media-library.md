---
keywords: media library, media, reuse, existing image, existing file, duplicate, duplicates, merge, identical, cover, mention
---

# Media library

**Media** in the sidebar shows the files of all pages you can read. Besides finding files and [deleting them](/media-and-files#deleting-media), you can use a file in other places without copying it and tidy up files that are there twice.

## Reuse files {since=0.13.4}

- **In a document**: type `/media` (or `/mediathek`) and choose **From the media library**. Search by name, filter **Images** or **Documents** and click a file: it appears as the same block as an upload – a picture, a PDF card, a file card. **Upload from device…** in the same dialog leads to the usual upload.
- **As a cover**: in **Change cover**, the **Media library** tab lists the images of the workspace.
- **With @**: the [mention dialog](/links-and-mentions) also finds files by name and inserts a link to the file.
- **From Media**: every file's menu (right-click, long-press on touch screens) has **As a record in a database…** – a new record named after the file, with the file in a Files property, as when you [drop files onto a database](/databases#drop-files-onto-a-database) – and **Insert into page…**, which adds the file's block at the end of a page.

The file is not copied: it stays a file of its page, takes up storage once and keeps its address. Whoever can read the page you inserted it into sees it there – as long as that page shows it, also through a share link or a publication of that page. Nobody else gets access this way: a file of a private page stays hidden from people who can read neither that page nor one that shows it. In [encrypted spaces](/encrypted-spaces) files can't be reused. A file moved to the trash is missing everywhere it is shown.

## Duplicates {since=0.13.4}

When files are there more than once, Media shows a hint such as **3 duplicates**, and the **Duplicates** filter lists them in two groups:

- **Identical files** have the same content, byte for byte – whatever their names.
- **Maybe the same** have the same name and size, but different or not yet checked content. Have a look before you delete one.

**Merge** keeps one file of an identical group – the oldest, or the one you pick with **Keep** – and changes every place that shows one of the others to show it instead: documents, records and their Files properties, covers, whiteboards, comments, notebooks and dashboards. The others go to the [trash](/pages-and-spaces#trash), from where you can restore them. You can merge if you may edit every page involved; otherwise the group names the pages that block it – pages you can't read are only counted.

Annotations on a PDF belong to its file: if one file of a group has annotations, merging always keeps that one; if several have annotations, the group shows **Different annotations, can't be merged** with the pages that show them – you can still delete one of them by hand.

If you upload a file that already exists in the workspace with the same name and content and that you can read, it isn't stored a second time: the existing file is used. Attachments of comments and PDFs (because of their annotations) are always stored on their own.
