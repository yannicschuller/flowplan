---
keywords: office server, Collabora Online, OnlyOffice, Euro-Office, WOPI, set up, Docker, OFFICE_SERVER_URL, OpenDocument
---

# Setting up an office server

You [edit Word, Excel and PowerPoint files in Flowplan](/office-editing) without a server of your own too. With an office server (Collabora Online, OnlyOffice or its fork Euro-Office), that server opens the files, in a new tab. Then OpenDocument and older formats work as well, and you have everything these programs can do.

## What you need {since=0.17.0}

You need

- a server with enough memory. OnlyOffice asks for at least **4 GB of RAM**, two cores and 2 GB of swap. With Collabora Online it depends on the number of open documents.
- an **address of its own with HTTPS**, for example `https://office.example.com`. Otherwise browsers don't show the editor in Flowplan.
- a reverse proxy that passes **WebSockets** on. Caddy and Traefik do so by themselves.
- the way in both directions: Flowplan calls the office server, and the office server calls Flowplan at `APP_URL`.

## Collabora Online {since=0.17.0}

Collabora signs its requests once it has a key pair. The Docker image comes without one, so you create it once:

```bash
ssh-keygen -t rsa -N "" -m PEM -f proof_key
sudo chown 1001 proof_key
```

```yaml
services:
  collabora:
    image: collabora/code
    restart: unless-stopped
    cap_add:
      - MKNOD
    environment:
      # The address of Flowplan: only it may open files.
      aliasgroup1: https://flowplan.example.com:443
      # The reverse proxy takes care of HTTPS.
      extra_params: --o:ssl.enable=false --o:ssl.termination=true --o:welcome.enable=false
    volumes:
      - ./proof_key:/etc/coolwsd/proof_key:ro
    ports:
      - "127.0.0.1:9980:9980"
```

With Caddy in front:

```
office.example.com {
  reverse_proxy 127.0.0.1:9980
}
```

If Collabora can't read the key, the connection test says that the server doesn't sign. Then check that the file belongs to the user the container runs as.

`--o:welcome.enable=false` leaves out the welcome window that Collabora otherwise puts over the file when it is first opened.

## OnlyOffice {since=0.17.0}

```yaml
services:
  onlyoffice:
    image: onlyoffice/documentserver
    restart: unless-stopped
    stop_grace_period: 60s
    environment:
      WOPI_ENABLED: "true"
      # The address of Flowplan: only it may open files.
      IP_FILTER_RULES: allow flowplan.example.com
      # Only if Flowplan has an internal address for OnlyOffice:
      # ALLOW_PRIVATE_IP_ADDRESS: "true"
      JWT_SECRET: ${ONLYOFFICE_JWT_SECRET}
    volumes:
      # The key pair OnlyOffice signs with is in here too.
      - onlyoffice-data:/var/www/onlyoffice/Data
      - onlyoffice-lib:/var/lib/onlyoffice
    ports:
      - "127.0.0.1:8080:80"
volumes:
  onlyoffice-data:
  onlyoffice-lib:
```

You create the value of `ONLYOFFICE_JWT_SECRET` yourself, for instance with `openssl rand -hex 32`, and put it into the `.env` file next to it. Flowplan doesn't need it.

OnlyOffice converts OpenDocument and the old `.xls` for editing. Details of the layout can get lost on the way.

## Euro-Office {since=0.17.0}

[Euro-Office](https://github.com/Euro-Office/DocumentServer) is a fork of OnlyOffice. Flowplan talks to it as it does to OnlyOffice, which is why the connection test calls it that too. Tried with version 9.3.10: Word, Excel, PowerPoint and OpenDocument files open, and a Word document was edited and saved.

```yaml
services:
  euro-office:
    image: ghcr.io/euro-office/documentserver
    restart: unless-stopped
    stop_grace_period: 60s
    environment:
      WOPI_ENABLED: "true"
      # The address of Flowplan: only it may open files.
      NODE_CONFIG: '{"services":{"CoAuthoring":{"ipfilter":{"rules":[{"address":"flowplan.example.com","allowed":true},{"address":"*","allowed":false}]}}}}'
      # Only if Flowplan has an internal address for Euro-Office:
      # ALLOW_PRIVATE_IP_ADDRESS: "true"
      JWT_SECRET: ${EURO_OFFICE_JWT_SECRET}
    volumes:
      # The key pair Euro-Office signs with is in here too.
      - euro-office-data:/var/www/euro-office/Data
      - euro-office-lib:/var/lib/euro-office
    ports:
      - "127.0.0.1:8080:80"
volumes:
  euro-office-data:
  euro-office-lib:
```

After the first start it takes a minute or two until the server answers.

Two things to know first: the project itself calls its container images builds for testing. And the maker of OnlyOffice and Euro-Office disagree on whether the fork keeps to the licence terms. If in doubt, read the project's licence.

## Entering it in Flowplan {since=0.17.0}

1. Open **Settings → Instance → Extensions & domains → Editing office files**.
2. Enter the address at which browsers reach the office server and choose **Test connection**. Flowplan shows which server answers, which files it can handle and whether it signs its requests.
3. **Save**. **Format of new files** decides whether new files are created as Microsoft Office or as OpenDocument.
4. Open a file with **Edit** to try it. Only then does it show whether the office server reaches Flowplan.

To switch it off, empty the address. Open editors can't save any more then.

## Environment variables {since=0.17.0}

Instead of in the settings, the address can also be set in the environment. It takes precedence and is then only shown in the settings.

| Variable | Default | Meaning |
| --- | --- | --- |
| `OFFICE_SERVER_URL` | *empty* | Address of the office server as the browser reaches it. May be an internal address. `off` switches editing off, even if the settings hold an address. {since=0.17.0} |
| `OFFICE_SERVER_INTERNAL_URL` | *empty* | Address at which **Flowplan** reaches the office server if it is a different one, for example `http://collabora:9980` in the same Docker network. {since=0.17.0} |
| `OFFICE_WOPI_URL` | `APP_URL` | Address at which **the office server** reaches Flowplan if it isn't `APP_URL`. {since=0.17.0} |
| `OFFICE_ALLOW_PRIVATE` | *empty* | `true` allows internal addresses and `http://` for the address in the settings too. {since=0.17.0} |

With an `http://` address, editing only works as long as `APP_URL` starts with `http://` too.

You rarely need `OFFICE_WOPI_URL`. If you set it, allow this address as a WOPI host in the office server. Collabora Online then also lets only addresses it knows embed it; name the one of `APP_URL` to it as well.

## Security {since=0.17.0}

The office server gets the content of every file someone opens, along with its name, the person's name and an identifier of their account. It doesn't get e-mail addresses. So run it yourself, and only for instances you trust.

- **One token for one file and one person**: the office server never gets a sign-in but a random token that lasts ten hours at most and ends with the person's session. Flowplan stores only its hash.
- **Rights with every request**: whoever is removed from the workspace or blocked can't reach the file from that moment on. If the page is locked or archived, it can only be read.
- **Signatures**: if the office server has a key pair, Flowplan accepts only requests it signed itself and that are at most 20 minutes old. Refused requests are listed in the [security center](/security-monitoring). Without a key pair only the token protects the files, so set one up.
- **Limits**: saving follows the upload size and the storage limits, like uploading.
- **Browser**: only the page with the editor may embed the server you entered.

The protocol wants the token in the address of the requests. Flowplan writes it to no log. If your reverse proxy logs full addresses, exclude `/api/wopi/`.

## When it doesn't work {since=0.17.0}

| What you see | What it comes from |
| --- | --- |
| **Edit** is missing | The office server hasn't answered Flowplan yet, it doesn't know the format, or you may not change the file. Reload the page after saving the address. |
| The connection test finds no office server | With OnlyOffice, `WOPI_ENABLED=true` is missing, or the proxy doesn't pass `/hosting/discovery` on. |
| The editor stays empty | The proxy passes no WebSockets on, or the office server has no HTTPS address. |
| The editor says it isn't allowed | Flowplan is missing in `aliasgroup1` or `IP_FILTER_RULES`. |
| The editor can't load the file | The office server doesn't reach `APP_URL`. If there is a sign-in of its own in front of Flowplan (Cloudflare Access, Pangolin or another proxy), exclude `/api/wopi/` from it. |
| The security center says "Office request without a valid signature refused" | The clocks of the two servers differ, or the office server reaches Flowplan at another address than `APP_URL`. Then set `OFFICE_WOPI_URL`. |

## Good to know {since=0.17.0}

The office server decides which files can be edited and which only be viewed, and it always needs a connection. When you sign out of Flowplan, editing ends as well, so close the editor first. After ten hours a session ends by itself; a quarter of an hour before, a note asks you to reload.
