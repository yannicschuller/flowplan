---
keywords: hosted, app.flowplan.org, docker, compose, install, self-hosting, server, update, helm, kubernetes, node.js, github, run locally, own computer, vps, self-host options
---

# Installation with Docker

Flowplan runs as a single container with SQLite and a data directory. Postgres, Redis or a separate search service are not needed – PostgreSQL and several instances are possible, but optional.

[![How an instance is built: browsers, the desktop apps and the apps for iOS and Android connect through a reverse proxy with HTTPS to the Flowplan container. Inside, the Next.js server writes to SQLite and an uploads volume; Litestream backs up the database continuously to S3, and uploads are mirrored there. Optionally connected are OIDC or LDAP, SMTP, an AI provider and the push relay, which brings end-to-end encrypted notifications to the apps.](/screenshots/architecture-en-light.webp "One instance: one container behind the reverse proxy, everything else optional.")](/screenshots/architecture-en-light.webp)

**More on this topic:** [Deploy in one click](/one-click-deploy)

## Ways to run Flowplan {since=0.11.5}

Flowplan is a server: you install it once, and everyone uses it in the browser or in the apps for desktop, iPhone, iPad and Android.

- **Hosted:** [flowplan.org](https://flowplan.org) – nothing to install; where the data lives, backups, plans and moving to your own server: [Hosted Flowplan](/hosted).
- **Docker Compose** (recommended): on a small server or VPS, see below.
- **Platforms:** Coolify, CasaOS, YunoHost and others – see [Deploy in one click](/one-click-deploy).
- **Kubernetes** with the [Helm chart](#kubernetes-helm), for clusters.
- **[Without Docker](#without-docker)** with Node.js, e.g. on your own computer – then Flowplan is only reachable while that computer runs; for phones and other people a server is the better place.

GitHub hosts Flowplan's source code and releases, not running instances.

## Requirements

- A server with Docker and a persistent volume. Text recognition for scanned PDFs briefly needs noticeable CPU when uploading.
- Already running an instance on another server? Then [move it](/move-instance) after installing instead of starting over.
- A domain with HTTPS through a reverse proxy (Traefik, Caddy, nginx, Coolify, Pangolin …). For just trying it out it works without, see [Without HTTPS](#without-https).
- Optionally an OpenID Connect provider for single sign-on. Without one, people sign in with e-mail and password or a passkey, see [Sign-in](/sign-in).
- Optionally an S3-compatible storage for files and the continuous database backup, see [Storage, S3 and backups](/storage-and-backups).
- Optionally a PostgreSQL database instead of SQLite, see [PostgreSQL](/en/postgresql). How much hardware you need for how many people is under [Sizing](/en/sizing).
- Optionally for [calls](/calls): your own STUN and TURN server for strict firewalls and a media server (LiveKit) with speech recognition (Whisper) for large calls, recordings and webinars – the Compose profile `calls` starts both, see [Media server](/media-server). Without them, calls go from browser to browser. {since=0.14.0}

## With Docker Compose

Flowplan is open source (AGPL-3.0). The ready-made image is in the GitHub Container Registry, for `linux/amd64` and `linux/arm64`:

| Tag | Content |
| --- | --- |
| `ghcr.io/yannicschuller/flowplan:latest` | The latest version (release) |
| `ghcr.io/yannicschuller/flowplan:0.7.0` | A fixed version (currently 0.7.0), also as `:0.7` and `:0` |
| `ghcr.io/yannicschuller/flowplan:beta` | The latest checked development state (rebuilt up to three times a day), or a release if that is newer – for trying out, not for production |

Which tag suits production is explained under [Choosing the image tag](/updates#choosing-the-image-tag).

**Faster with the setup script:** in an empty folder, one command does the three steps below:

```bash
mkdir flowplan && cd flowplan
curl -fsSL https://flowplan.org/install | sh
```

The script downloads `compose.yaml` and `.env` of the newest release, asks for the address (`APP_URL`), generates a `FLOWPLAN_SETUP_TOKEN`, checks Docker and port `3000`, starts with `docker compose up -d` after asking and finally shows the address and the link for the first account. It changes existing files and values only after asking, needs no root, and a second run keeps what is there. You can read it first at [flowplan.org/install](https://flowplan.org/install). `… | FLOWPLAN_VERSION=beta sh` (or a version like `0.15.0`) chooses another version; without a terminal or with `FLOWPLAN_NONINTERACTIVE=1` it asks nothing and takes `FLOWPLAN_APP_URL` and `FLOWPLAN_START=1`. {since=0.16.0}

Or by hand:

::: steps

1. Download the Compose file and the example configuration of the newest release:

   ```bash
   mkdir flowplan && cd flowplan
   curl -fsSLo compose.yaml https://flowplan.org/compose.yaml
   curl -fsSLo .env https://flowplan.org/env.example
   ```

2. In `.env`, set at least the public address:

   ```dotenv
   APP_URL=https://flowplan.example.com
   # Recommended once the address is reachable from the internet: openssl rand -hex 24
   FLOWPLAN_SETUP_TOKEN=
   ```

   With `FLOWPLAN_SETUP_TOKEN` you create the first account via `https://flowplan.example.com/register?setup=<token>`; without the link a new instance offers neither sign-up nor restore. If the token is missing and `APP_URL` is not a local address, Flowplan warns at start in the log and on the setup screen.

   For single sign-on also set `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `OIDC_ADMIN_GROUP` (see [Sign-in](/sign-in)); for e-mails (invitations, forgotten passwords) the `SMTP_*` values from the [configuration](/configuration-integrations#e-mail-smtp).

3. Start it:

   ```bash
   docker compose up -d
   ```

:::

The container listens on port `3000` (bound to `127.0.0.1` only in the Compose file, so that the proxy sits in front of it). The volume `flowplan-data` on `/app/data` holds all content independently of the container. Choose a fixed version with `FLOWPLAN_VERSION=0.7.0` in `.env`.

> [!NOTE]
> An instance opens with the sign-in page. The website [flowplan.org](https://flowplan.org) and this documentation are separate projects; the hosted instance runs at [app.flowplan.org](https://app.flowplan.org).

## Build the image yourself

From the source code ([github.com/yannicschuller/flowplan](https://github.com/yannicschuller/flowplan)):

```bash
git clone https://github.com/yannicschuller/flowplan.git && cd flowplan
cp .env.example .env
docker compose up -d --build
```

Or without Compose:

```bash
docker build -t flowplan:latest .
docker run -d --name flowplan \
  -p 127.0.0.1:3000:3000 \
  -v flowplan-data:/app/data \
  --env-file .env \
  flowplan:latest
```

Build arguments: `PG_CLIENT_MAJOR` (default `18`) chooses the version of `pg_dump`, `pg_restore` and `psql` in the image – at least your PostgreSQL server's major version ([PostgreSQL](/postgresql)). `FLOWPLAN_SKIP_TYPECHECK=1` is meant for development only: it skips the TypeScript check during the build when it already ran, as in our CI. `FLOWPLAN_DEPLOYMENT_ID` sets the deployment id (default `v<version>-<commit>`, `off`: none) that keeps browsers from mixing versions during a rolling update ([High availability](/en/high-availability#updates-without-downtime)). {since=0.10.0} `FLOWPLAN_BUILD_CACHE=off` builds without Next.js's build cache when the machine is short of memory while building. {since=0.16.0}

The image contains Node and Litestream for the S3 backup, on Debian 13. There is no real `curl`; for health checks that call `curl` inside the container (such as Coolify's HTTP check) a small stand-in is there that does exactly that. {since=0.9.7} Flowplan runs in it as UID 1000 (the user `node`), or as the user from `PUID`/`PGID` when started as root {since=0.10.0} – never as root ([Volume permissions](/coolify-and-proxy#volume-permissions)).

## First start

::: steps

1. Open `https://flowplan.example.com/api/health` – the answer is `200` with `"status":"ok"`.
2. Open the address in the browser: a new instance offers **Create account**. This first account administers the instance. If the address is reachable from the internet, set `FLOWPLAN_SETUP_TOKEN` first and create the account via `/register?setup=<token>` – otherwise someone could beat you to it ([Sign-in](/en/sign-in#e-mail-and-password)). (With single sign-on: **Sign in with SSO**; administrators are the members of the group in `OIDC_ADMIN_GROUP`.)
3. Under **Settings → Instance**, set the instance name, upload limit, sign-ups and the [other settings](/administration).

:::

**Moving or reinstalling?** Instead of the first account, the setup screen offers **Restore from a backup**: upload a backup file or fetch the newest backup from S3 or via SFTP, encrypted ones with the old instance's key. Afterwards you sign in with the accounts of the backup ([Restore while setting up](/restore#restore-while-setting-up)). To move from a running instance there is also [Moving an instance](/en/move-instance).

> [!WARNING]
> With SQLite, **exactly one instance** runs. Several replicas would write to the same SQLite file. Do not simply scale horizontally; when updating, stop the old container before the new one. Several instances only work in [cluster mode](/en/cluster) with PostgreSQL, Redis and S3.

## Without HTTPS

For trying it out only: Flowplan also runs at a plain `http://` address, for example `APP_URL=http://192.168.1.20:3000` on your own network. `APP_URL` must then be exactly that address – with `http://` and the port.

The sign-in page and **Settings → Instance → Name & version** then show the note "This instance runs without HTTPS". That is fine for a test, not for real use:

- **Passwords cross the network unencrypted** – anyone on the same network can read them.
- **Passkeys, the offline copy, push, and the camera, microphone and clipboard** are only available in the browser over HTTPS. Flowplan hides them or says why they are missing.
- **The apps for iPhone, iPad and Android** connect without HTTPS only to an instance on your local network (e.g. `http://192.168.1.20:3000`, `http://nas` or `http://nas.local`) and warn first. On iPhone and iPad, `.lan` or `.home.arpa` names don't work – enter the IP address there. See [An instance on your own network without HTTPS](/app-network#an-instance-on-your-own-network-without-https).
- Cookies carry no `Secure` flag, and the browser does not upgrade requests to HTTPS.

At `http://localhost` or `http://127.0.0.1` on your own computer there is no note: browsers treat these addresses like a secure connection.

For real use, put a reverse proxy with a certificate in front (see [Coolify and reverse proxies](/coolify-and-proxy)) and change `APP_URL` to the `https://` address. With Caddy two lines are enough; Caddy gets the certificate itself.

> [!NOTE]
> Up to 0.8.0 Flowplan silently required HTTPS: at an `http://` address styles and scripts were missing and the registration form simply stayed put. This is fixed – and forms with a password never send credentials in the address bar again.

## Update

How to bring Flowplan to a new version – by hand, with the right image tag, with a backup first, or automatically with Watchtower, Diun or Coolify – is on its own page, [Updating Flowplan](/updates). In short, in the folder with the `compose.yaml`:

```bash
docker compose pull
docker compose up -d
```

## Kubernetes (Helm)

The chart lives in the repository at [`deploy/helm/flowplan`](https://github.com/yannicschuller/flowplan/tree/main/deploy/helm/flowplan). By default Flowplan runs as **exactly one pod** (SQLite) with a volume for `/app/data`; updates replace the pod with a short downtime (strategy `Recreate`). The chart installs the Flowplan version of its `appVersion`; choose another with `--set image.tag=…`. Everything about it – several pods, moving from SQLite, updates, backups, troubleshooting – is on the page [Kubernetes](/en/kubernetes). {since=0.10.0}

```bash
kubectl create namespace flowplan
kubectl -n flowplan create secret generic flowplan-env \
  --from-literal=FLOWPLAN_ENCRYPTION_KEY="$(openssl rand -base64 32)"
helm install flowplan deploy/helm/flowplan -n flowplan \
  --set appUrl=https://flowplan.example.org \
  --set existingSecret=flowplan-env \
  --set ingress.enabled=true \
  --set ingress.hosts[0].host=flowplan.example.org
```

- Set OIDC, SMTP and S3 via `oidc.*`, `smtp.*` and `s3.*`; secrets only in `existingSecret` (keys are the names of the [environment variables](/configuration)) – the chart takes none as a value. {since=0.10.0} Further variables via `env`.
- `appUrl` is required (or taken from the first ingress host).
- The chart generates a random `FLOWPLAN_SETUP_TOKEN` in the Secret `flowplan-setup` (kept across upgrades; your own Secret via `setupToken.existingSecret`). {since=0.10.0} Create the first account with the setup link `helm install` prints at the end: `https://flowplan.example.org/register?setup=<token>`; read the token with `kubectl -n flowplan get secret flowplan-setup -o jsonpath='{.data.FLOWPLAN_SETUP_TOKEN}' | base64 -d`.
- Use a block or local volume, not NFS (SQLite).
- Health checks use `/api/health`; the pod runs as user 1000 without extra privileges on a read-only root file system. {since=0.10.0} `helm test flowplan` checks that it answers.
- The volume is kept on uninstall.
- To update: `git pull` in the repository, then `helm upgrade flowplan deploy/helm/flowplan -n flowplan -f my-values.yaml`.

The chart's README explains every value. Several pods with PostgreSQL, Redis and S3 (`cluster.enabled=true`): see [Cluster mode](/en/cluster#kubernetes-helm). The database role in `DATABASE_URL` should own the database but not be a superuser ([Role without superuser rights](/en/postgresql#role-without-superuser-rights)).

## Without Docker

{since=0.12.3} Node.js 24 or newer (the image uses Node 26):

```bash
npm ci
npm run build
FLOWPLAN_DATA_DIR=/var/lib/flowplan npm start
```

For local development, `npm run dev` is enough. Development mode also offers **Open local workspace**, a shared example account; production mode has no such access.

## Next

- [Configuration](/configuration): all environment variables.
- [Coolify and reverse proxies](/coolify-and-proxy): running behind Traefik, Coolify or Pangolin.
- [Moving an instance](/move-instance): to another server, with an example for Hetzner Cloud.
- [PostgreSQL](/en/postgresql) and [cluster mode](/en/cluster): for larger teams.

If you'd like help with setup, SSO or migration, or would rather have us run Flowplan for you: [services for organisations](https://billing.flowplan.org/enterprise).
