---
keywords: network drive, WebDAV, Finder, Windows Explorer, map network drive, drive, davfs2, Nautilus, Dolphin, rclone, app password, mount folders, sync files
---

# Folders as a network drive

Open your [folders](/folders) in Finder, Windows Explorer, on Linux or with programs such as rclone. Files are there as on a drive: open, save, move, copy and delete them.

Your spaces are at the top, their folders and subfolders below. Other pages don't appear.

## Switching it on {since=0.17.0}

The feature is off at first. Administrators switch it on under **Settings → Instance → Extensions & domains → Network drive (WebDAV)** with **Allow folders as a network drive**. From then on everyone has the section **Network drive** in their settings. Switched off, the address no longer answers; the app passwords are kept for later.

If there is a reverse proxy in front of Flowplan, it has to

- let **all WebDAV methods** through: `PROPFIND`, `PROPPATCH`, `MKCOL`, `COPY`, `MOVE`, `LOCK`, `UNLOCK`. Caddy, Traefik and nginx do so by themselves, a web application firewall often doesn't.
- accept **large files in one request**. Network drives don't send in parts, so with Cloudflare the limit is 100 MB. More under [Uploading large files](/coolify-and-proxy#uploading-large-files).
- exclude `/api/webdav/` from a **sign-in of its own** (Cloudflare Access, Pangolin): Finder and Explorer can't fill it in.

## Creating an app password {since=0.17.0}

You never sign in to the network drive with your account's password but with an app password.

1. Open **Settings → Network drive**.
2. Under **App passwords**, enter a name, for example the device's. Choose whether it may only read or also write, how long it is valid and which spaces it opens.
3. Choose **Create app password** and copy it right away. It is shown only this once.

Address and user name are on the same page. The address ends in `/api/webdav/`.

Use one per device. If a device gets lost, you revoke only its password. Each person can have 20. When your account is blocked, all of them end.

## Connecting {since=0.17.0}

### macOS (Finder)

1. In Finder, choose **Go → Connect to Server …** (⌘ K).
2. Paste the address and choose **Connect**.
3. Sign in as a **registered user** with the user name and the app password.

### Windows (Explorer)

Windows connects only over **HTTPS**.

1. In Explorer, right-click **This PC** and choose **Map network drive …**.
2. Paste the address as the folder and tick **Connect using different credentials**.
3. Sign in with the user name and the app password.

If Windows doesn't find the address, start the service **WebClient** (`services.msc`). Windows loads files over 50 MB only after the registry value `FileSizeLimitInBytes` under `HKLM\SYSTEM\CurrentControlSet\Services\WebClient\Parameters` has been raised.

### Linux

In **Files** (GNOME), enter the address under **Other Locations** or **Network**, with `davs://` instead of `https://`. In **Dolphin** (KDE) it starts with `webdavs://`.

With davfs2 in a terminal:

```bash
sudo mount -t davfs https://flowplan.example.com/api/webdav/ /mnt/flowplan
```

### rclone

`rclone config` sets up the access: type `webdav`, the address, vendor `other`, user name and app password. Then for example:

```bash
rclone copy ./photos "flowplan:Projects/Photos"
rclone sync "flowplan:Projects" ./backup
```

rclone knows no modification times for Flowplan, so it compares only the size. If the size stays the same, `sync` misses a change; with `--ignore-times` it transfers everything again.

## What works as in Flowplan {since=0.17.0}

- **Permissions**: you see and change what you may in Flowplan. Whoever may only read can only read here too.
- **Versions**: overwriting a file makes a new [version](/media-library#versions-of-a-file). This also holds for programs that first write a temporary file and then rename it.
- **Deleting**: files and folders go to the [trash](/pages-and-spaces#trash).
- **Limits**: the largest file, the storage and the checks of files are the same as when uploading. Photos lose the place they were taken.
- **Locks**: when a program opens a file for editing, nobody else can change it over the network drive or in the [office editor](/office-editing). The other way round, a file is locked while somebody edits it in the office editor. The web app itself doesn't follow these locks. A forgotten lock ends after an hour at most.

## What doesn't work {since=0.17.0}

- **[Encrypted spaces](/encrypted-spaces)** don't appear, nor do **protected pages** and journals with a PIN.
- **Spaces** can only be created in Flowplan. Files go into a folder, not directly into a space.
- **Moving between workspaces** is refused. Copying works.
- **Folders with other pages in them** are deleted in Flowplan, because the network drive doesn't show those pages.
- **Upper and lower case** don't tell files apart: `Letter.txt` and `letter.txt` are the same one. If two files in a folder have the same name in Flowplan, one of them gets a number here.
- **Names** with `\`, with a space at the start or with more than 200 characters are refused.
- **Modification times and custom properties** of files aren't stored. What counts is when the file arrived.
- **Offline** there is no drive.

### Files of the system

macOS, Windows and Office create helper files, for example `._Letter.docx`, `.DS_Store`, `Thumbs.db`, `desktop.ini` or `~$Letter.docx`. Flowplan accepts them so that copying doesn't stop, but shows them nowhere and deletes them after a day.

## Security {since=0.17.0}

- Flowplan stores only a hash of an app password. It opens only the network drive, not the web app or the API.
- Creating and revoking are among the security events of your account, refused sign-ins in the [security center](/security-monitoring).
- After 30 wrong sign-ins in 15 minutes Flowplan turns an address away for a while.
- Without HTTPS the app password travels through the network unencrypted.

## When it doesn't work {since=0.17.0}

| What you see | What it comes from |
| --- | --- |
| The section **Network drive** is missing | The administrators haven't switched it on. |
| You are asked to sign in again and again | The app password is wrong, expired or revoked, or it is your account's password. |
| Finder or Explorer finds no server | The proxy doesn't let WebDAV methods through or asks for a sign-in of its own. Windows also needs HTTPS and the service **WebClient**. |
| A file can't be saved | Somebody is editing it, the app password may only read, or you may only read the folder. |
| Large files break off | The proxy limits the size or duration of a request. |
