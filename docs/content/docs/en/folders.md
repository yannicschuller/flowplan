---
keywords: folder, subfolder, upload whole folders, zip, download as zip, files, file storage, file manager, upload, move, copy, tiles, list, share files, collect files, file request, upload link, upload without account
---

# Folders

A folder is a page for files. It sits in the page tree next to your documents and databases – with the same permissions, sharing, favourites and trash.

## Create a folder {since=0.17.0}

Choose **New page → Folder** and add files with **Upload**, or drag them from your computer into the folder or straight onto its name in the sidebar. The same upload size and storage apply as for other files.

**New subfolder** creates a folder below it. Other pages below a folder show in it too, such as a document with notes.

## Upload whole folders {since=0.17.0}

Drag a folder from your computer into a folder, onto a page in the page tree or onto a space, or choose **Upload folder …**. Flowplan creates the subfolders the same way. If a subfolder is already there, the files go into it.

Before the start you see how many files and folders there are, how large everything is and what is left out: files that are too large, system files such as `.DS_Store` and `Thumbs.db`, or folders you can't change. A file that is already there with the same content isn't uploaded again.

The progress is at the bottom edge, and you can go on working. **Cancel** stops at once; what has arrived stays. Without a connection the upload waits and then goes on by itself. If you reloaded the page, drag the same folder in again: only the rest is missing then.

20,000 files and 2,000 folders are possible at a time, at most 20 inside each other. Browsers on phones can't choose folders, so the entry isn't there. Empty folders only come along when you drag.

## Download as ZIP {since=0.17.0}

**Download folder as ZIP** packs a folder with its subfolders, **Download as ZIP** the files you ticked. In the folder the entry is under **⋯** next to **New subfolder** {since=0.18.0}, the same one is in the page's **⋯** menu.

- The ZIP holds only what you may read, in the current version. Subfolders that are [protected](/encrypted-spaces#protected-pages) or below a journal with a PIN are missing as long as you have not opened them. Read-only ones are included.
- Other pages below the folder, such as documents, aren't in it. The [export](/export) is there for them.
- At most 20,000 files and 50 GB fit into one ZIP, and two can run at a time per person.
- If a file is deleted during the download, `Missing files.txt` in the ZIP names it.

## Full width with subfolders {since=0.17.1}

In the folder's **⋯** menu or in the page tree, **Appearance** has the switch **Subfolders as well** next to **Full width**. It shows the folder and all its subfolders at full width, at every level and also the ones added later. Documents and databases in the folder keep their own width.

The subfolders then say "From the folder above". When you switch it off at the top, every subfolder is back to its own setting.

## Find and view files {since=0.17.0}

- **List or tiles**: the switch at the top right changes the layout. Your device remembers it, as well as the order by name, date, size, kind or person.
- **Filter**: by part of the name, by kind and – if several people uploaded files – by person.
- **Open**: a click shows images, PDFs, spreadsheets, Office files and 3D models in the usual [preview](/file-previews).
- **Edit**: you edit [office files](/office-editing) right here and create new ones.

[Search](/search-and-notifications) finds the files by name, and [Media](/media-library) names the folder of each file.

## Work with files {since=0.17.0}

A file's menu (**⋯**, right-click or long press) has **Download**, **Copy link**, **Rename**, **Move …** and **Move to trash**, and under **More** also **Upload new version …**, **Versions …**, **Copy to folder …**, **As a record in a database …** and **Insert into page …**. {since=0.18.0} The last two [reuse the file](/media-library#reuse-files): it stays in the folder and isn't copied. Tick several files to move, copy, download or delete them together; <kbd>Shift</kbd> selects everything in between.

| Key | Effect |
| --- | --- |
| Arrow keys | To the next or previous file |
| <kbd>Space</kbd> | Select, with <kbd>Shift</kbd> up to here |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>A</kbd> | Select all loaded files |
| <kbd>F2</kbd> | Rename |
| <kbd>Delete</kbd> | Move to trash |

A name exists only once in a folder: when you upload a second `Invoice.pdf`, Flowplan asks. As a **new version** it replaces the one there, and you find the old one under [Versions](/media-library#versions-of-a-file). With **Keep both** it becomes `Invoice (2).pdf`, with **Skip** everything stays as it is. For several files you answer for each one or for all.

## Move files {since=0.17.0}

Drag files onto another folder, in the view or in the sidebar, or use **Move …** in the menu. This works across the whole workspace, also between spaces, and you need edit rights in both folders. **Undo** brings the files back.

**A file's address stays the same.** Links and documents that show it keep working. But from then on the target folder decides who may open the file. If that changes something, Flowplan tells you first:

- how many people gain or lose access,
- whether the target folder is shared publicly,
- which pages go on showing the file: once it is inserted into a document, everyone who may read the document sees it there,
- on which pages it will be missing for people without access to the target folder.

Only files from folders can be moved. Copy a file from a document into a folder instead; the copy is a file of its own with its own address and takes up its own storage.

## Open in Finder or Explorer {since=0.17.0}

If it is switched on for your instance, you can also open your folders as a [network drive](/network-drive) on your computer, with an app password from the settings.

## Permissions and sharing {since=0.17.0}

Whoever may read the folder sees and downloads its files. Whoever may edit it uploads, renames, moves and deletes, invited guests included. A locked folder is read-only. More under [Sharing](/sharing).

Through a share link or [published](/publishing), a folder shows its files read-only, even with a link that allows editing. It doesn't say who uploaded a file. Subfolders are included if you share sub-pages too. Visitors can also download the files shown as a ZIP.

## Collect files {since=0.17.0}

With a link to collect files, people without an account send files into a folder. Open **⋯ → Collect files …** {since=0.18.0} in the folder, or take the same entry under **Share → Links**, enter a title and send the link.

Visitors only see your title, your text and what they are sending themselves. The folder's name, its content and what others have sent appear nowhere, and no file can be opened again there.

| Setting | Unless you change it |
| --- | --- |
| **Name**, **E-mail address** | The name is required, the address isn't asked for. |
| **Ends on** | In 30 days |
| **Password** | None |
| **Kinds of files** | All. Otherwise the server checks by the content whether it really is a picture or a PDF. |
| **Limits** | 50 files and 1 GB per visit, 500 files and 5 GB altogether, files as large as for you |
| **A subfolder per person** | Off. Otherwise it is named after the name given, with a number when a name repeats. |

- **You hear of it** with one message per visit, when somebody chooses **Done** or nothing more has come for ten minutes. If you like, everyone who follows the folder gets it too.
- **Who sent a file** is in the column of people, the address in the file's menu. Only people who may edit the folder see either.
- **Same names** replace nothing: the second `Invoice.pdf` becomes `Invoice (2).pdf` in the folder. Photos lose the place they were taken.
- **Pause**, **New address …** and **Delete …** are in the link's menu. What has arrived stays.

Whoever may edit the folder and share it publicly can make a link. It works with your rights, and the files count towards your storage and the workspace's. It closes by itself when you may no longer share the folder, when the folder is locked or archived, or when public links are switched off. When the folder goes to the trash, its links are gone. Visitors read the same sentence in every case.

### Privacy when collecting

- Name and e-mail address are kept with the files, and in the [content archive](/export) of people who may edit the folder. The address is deleted 90 days after the visit's last file, the name with the files.
- The page sets no cookies; only after a password it remembers that it is unlocked. The key of the visit stays in the browser's tab. It loads nothing from other servers and doesn't appear in search engines.
- Requests are limited per IP address. They are counted with a checksum in memory; the address isn't stored.
- For the whole instance the daily limit `FLOWPLAN_ANONYMOUS_UPLOAD_MB` applies ([Configuration](/configuration)).

## Deleting and export {since=0.17.0}

Deleted files are in the [trash](/pages-and-spaces#trash) and go back to their folder when restored. Files in folders always count as used: **Move all unused to the trash** in Media leaves them alone. If you delete a folder for good, a file that is still in a document stays there.

The [Markdown export](/export) as a ZIP includes the files until it is about 60 MB large; the others are links in it. PDF, Word and e-book contain a list with links.

## API and AI assistants {since=0.17.0}

`GET /api/pages/{pageId}/folder?sort=name&offset=0&limit=100` lists the files of a folder and the pages below it. Upload with `POST /api/upload` and `pageId`. The commands `file.move` and `file.copy` bring files into a folder, `file.moveCheck` names the consequences first. `folder.createTree` creates many subfolders at once, `folder.checkTree` compares first. `GET /api/pages/{pageId}/zip` returns the folder as a ZIP, with `?ids=` only a selection and with `?info=1` only number and size. `GET /api/pages/{pageId}/collect-links` lists the links to collect files; `collect.create`, `collect.update`, `collect.renew` and `collect.delete` change them. More under [API](/api-and-webhooks); AI assistants have [MCP tools](/mcp-tools#upload-files).

## Limits {since=0.17.0}

- In [encrypted spaces](/encrypted-spaces#folders) there is no collecting, no network drive and no office editing, and a file may have at most 50 MB.
- A folder can't be saved as a template. **Duplicate** takes its content along.
- Offline, a folder doesn't show its files.

Like other features, folders can be [switched off](/instance-features). Existing ones stay readable.
