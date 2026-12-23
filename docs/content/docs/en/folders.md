---
keywords: folder, subfolder, files, file storage, file manager, upload, move, copy, tiles, list, share files
---

# Folders

A folder is a page for files. It sits in the page tree next to your documents and databases – with the same permissions, sharing, favourites and trash.

## Create a folder {since=0.17.0}

Choose **New page → Folder** and add files with **Upload**, or drag them from your computer into the folder or straight onto its name in the sidebar. The same upload size and storage apply as for other files.

**New subfolder** creates a folder below it. Other pages below a folder show in it too, such as a document with notes.

## Find and view files {since=0.17.0}

- **List or tiles**: the switch at the top right changes the layout. Your device remembers it, as well as the order by name, date, size, kind or person.
- **Filter**: by part of the name, by kind and – if several people uploaded files – by person.
- **Open**: a click shows images, PDFs, spreadsheets, Office files and 3D models in the usual [preview](/file-previews).

[Search](/search-and-notifications) finds the files by name, and [Media](/media-library) names the folder of each file.

## Work with files {since=0.17.0}

A file's menu (**⋯**, right-click or long press) has **Download**, **Copy link**, **Insert into page …**, **Rename**, **Upload new version …**, **Versions …**, **Move …**, **Copy to folder …** and **Move to trash**. Tick several files to move, copy, download or delete them together; <kbd>Shift</kbd> selects everything in between.

| Key | Effect |
| --- | --- |
| Arrow keys | To the next or previous file |
| <kbd>Space</kbd> | Select, with <kbd>Shift</kbd> up to here |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>A</kbd> | Select all loaded files |
| <kbd>F2</kbd> | Rename |
| <kbd>Delete</kbd> | Move to trash |

A name exists only once in a folder: when you upload a second `Invoice.pdf`, Flowplan asks. As a **new version** it replaces the one there, and you find the old one under [Versions](/media-library#versions-of-a-file). With **Keep both** it becomes `Invoice (2).pdf`. For several files you answer for each one or for all.

## Move files {since=0.17.0}

Drag files onto another folder, in the view or in the sidebar, or use **Move …** in the menu. This works across the whole workspace, also between spaces, and you need edit rights in both folders. **Undo** brings the files back.

**A file's address stays the same.** Links and documents that show it keep working. But from then on the target folder decides who may open the file. If that changes something, Flowplan tells you first:

- how many people gain or lose access,
- whether the target folder is shared publicly,
- which pages go on showing the file: once it is inserted into a document, everyone who may read the document sees it there,
- on which pages it will be missing for people without access to the target folder.

Only files from folders can be moved. Copy a file from a document into a folder instead; the copy is a file of its own with its own address and takes up its own storage.

## Permissions and sharing {since=0.17.0}

Whoever may read the folder sees and downloads its files. Whoever may edit it uploads, renames, moves and deletes, invited guests included. A locked folder is read-only. More under [Sharing](/sharing).

Through a share link or [published](/publishing), a folder shows its files read-only, even with a link that allows editing. It doesn't say who uploaded a file. Subfolders are included if you share sub-pages too.

## Deleting and export {since=0.17.0}

Deleted files are in the [trash](/pages-and-spaces#trash) and go back to their folder when restored. Files in folders always count as used: **Delete all unused** in Media leaves them alone. If you delete a folder for good, a file that is still in a document stays there.

The [Markdown export](/export) as a ZIP includes the files until it is about 60 MB large; the others are links in it. PDF, Word and e-book contain a list with links.

## API and AI assistants {since=0.17.0}

`GET /api/pages/{pageId}/folder?sort=name&offset=0&limit=100` lists the files of a folder and the pages below it. Upload with `POST /api/upload` and `pageId`. The commands `file.move` and `file.copy` bring files into a folder, `file.moveCheck` names the consequences first. More under [API](/api-and-webhooks); AI assistants have [MCP tools](/mcp-tools#upload-files).

## Limits {since=0.17.0}

- There are no folders in [encrypted spaces](/encrypted-spaces) yet.
- Uploading whole folders from your computer and downloading several files as a ZIP don't work yet: several selected files are downloaded one by one.
- A folder can't be saved as a template. **Duplicate** takes its content along.
- Offline, a folder doesn't show its files.

Like other features, folders can be [switched off](/instance-features). Existing ones stay readable.
