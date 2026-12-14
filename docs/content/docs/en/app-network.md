---
keywords: apps, HTTP, HTTPS, own network, LAN, home network, certificate, self-signed, private CA, fingerprint, Cloudflare Access, Pangolin, service token, custom headers, proxy sign-in
new: behind-cloudflare-access-or-pangolin 2026-12-04
---

# Apps: own network and certificates

The apps for iPhone, iPad, Android and the desktop also connect to an instance on your own network without HTTPS, with a certificate of your own, or behind a proxy with its own sign-in. How the apps work otherwise is under [Mobile apps](/mobile-apps) and [Desktop app](/desktop-app).

## An instance on your own network without HTTPS

On first start (or under **Add profile**) you enter your instance's address. Without `http://` in front, the app always assumes HTTPS. It accepts a plain `http://` address only when the instance runs **on your local network** – public domains and addresses always need HTTPS.

| Works with `http://` | iPhone and iPad | Android |
| --- | --- | --- |
| Private IP addresses: `192.168.x.x`, `10.x.x.x`, `172.16.x.x`–`172.31.x.x` | yes | yes |
| Tailscale and CGNAT addresses `100.64.x.x`–`100.127.x.x`, link-local `169.254.x.x` | yes | yes |
| Local IPv6 (`fd…`, `fe80…`), `localhost` | yes | yes |
| Names without a dot, e.g. `http://nas:3000` | yes | yes |
| `.local` names, e.g. `http://flowplan.local:3000` | yes | yes |
| `.lan`, `.home.arpa`, `.internal`, e.g. `http://flowplan.lan` | **no** | yes |
| Public domains and IPs, also Tailscale names `*.ts.net` | no (HTTPS only) | no (HTTPS only) |

On iPhone and iPad, iOS allows unencrypted connections only to IP addresses, names without a dot and `.local` names. For an instance at `flowplan.lan`, enter its IP address there (`http://192.168.1.20:3000`) – or set up HTTPS. The app tells you so when connecting instead of showing an empty page. On the first connection iOS also asks whether Flowplan may access devices on your local network: tap **Allow**.

As soon as an `http://` address is in the field, the app warns before connecting:

- **Passwords and all content cross the network unencrypted.** That is fine only on a network you trust.
- **Without HTTPS there are no** passkeys, encrypted spaces, voice notes on pages and, on Android, no offline copy (on iPhone and iPad the app keeps the offline copy itself, so it works there).
- **Notifications** from an instance that is only reachable on your local network usually don't arrive: the [push relay](/configuration-ai-push#push-relay-and-end-to-end-encryption) has to reach the instance from the internet.

For real use, set up HTTPS, see [Without HTTPS](/installation#without-https). With a Tailscale name (`*.ts.net`) you get HTTPS even without a public domain.

## Own certificates

If your instance uses a self-signed certificate or a private certificate authority (CA), ideally install the CA certificate on the device:

- **iPhone/iPad:** download it (for example in Safari or via AirDrop), install it in **Settings → General → VPN & Device Management** and turn on full trust in **Settings → General → About → Certificate Trust Settings**. iOS requires the server name in the Subject Alternative Name and at most 825 days of validity.
- **Android:** **Settings → Security → Encryption & credentials → Install a certificate → CA certificate**. The app trusts CAs you installed yourself.

Without an installed certificate, the app shows issuer, validity and SHA-256 fingerprint when connecting. On **Android** you can then choose **Trust this certificate**: the app trusts exactly that certificate, only for that instance. If it changes, the app loads nothing and asks again; you can remove it in the app settings. On Android, the offline copy works only with an installed CA, not with a certificate confirmed this way. On **iPhone and iPad** the app explains how to install the certificate. From app version 1.0.12.

## Behind Cloudflare Access or Pangolin

If a proxy with its own sign-in sits in front of your instance – Cloudflare Access, Pangolin with authentication, a similar reverse proxy – the browser shows the proxy's sign-in first and then Flowplan. The apps handle this in two parts. From app version 1.2.1 (iPhone, iPad, Android) and desktop app 1.4.1.

- **Custom headers per profile** (up to ten) carry a token of the proxy, e.g. a Cloudflare Access service token. They go with every request of the app to exactly that instance (same scheme, host and port) and never to any other address – not to the push relay, not to update checks, not to other profiles. The values stay encrypted on the device (keychain, Android Keystore, the desktop's key store); the app shows only their names.
- **Desktop:** the headers alone are enough – the desktop app adds them to every request of its window too.
- **iPhone, iPad, Android:** the headers serve the app's own requests – the connection check, widgets, notifications, capture and the share sheet. The **window** signs in at the proxy itself, like a browser: its sign-in page opens in the app once, and the proxy's session cookie then carries the page. When that session ends, the window shows the proxy's sign-in again.

::: tabs
== Cloudflare Access

::: steps

1. In the Cloudflare dashboard open **Zero Trust → Access controls → Service credentials → Service Tokens** and create a service token. Copy the **Client ID** and **Client Secret** – the secret is shown only once.
2. Your Access application for Flowplan needs **two policies**: one with the action **Allow** for you (your e-mail address with one-time PIN, or your identity provider) – for the browser and the mobile app's window – and one with the action **Service Auth** that includes the service token – for the apps' own requests.
3. In the app enter the address, open **Advanced** and add two headers: `CF-Access-Client-Id` with the Client ID and `CF-Access-Client-Secret` with the Client Secret.
4. On iPhone, iPad and Android sign in once in the window with Cloudflare Access (e.g. the one-time PIN), then at Flowplan.

:::

== Pangolin

::: steps

1. In Pangolin open **Access Control → Shareable Links** and create a link for the Flowplan resource (without expiry if the app should keep working). Its **Access Token Usage** shows the token ID and the token.
2. Keep Pangolin's normal sign-in on the resource – for the browser and the mobile app's window.
3. In the app enter the address, open **Advanced** and add the headers `P-Access-Token-Id` with the token ID and `P-Access-Token` with the token.
4. On iPhone, iPad and Android sign in once in the window at Pangolin, then at Flowplan.

:::
:::

Where to enter them:

- **iPhone, iPad, Android:** when adding a profile under **Advanced**; for an existing profile in the app settings under **Advanced → Custom HTTP headers for …** (for the active profile).
- **Desktop:** when adding a profile under **Advanced**; for an existing one under **Manage Profiles… → Edit headers**. Leave a saved value's field empty to keep it.

When the connection check still lands on a proxy's sign-in or refusal, the app says: "The instance answers with a proxy's sign-in page – enter the headers your proxy expects under Advanced." `Authorization`, `Cookie`, `Host` and other headers the app, the system or the proxy set themselves cannot be used – the app already sends its own `Authorization` to Flowplan.

> [!NOTE]
> Signing in to Flowplan with a **passkey or SSO** happens in the system's sign-in sheet or the browser, without the headers and without the window's proxy session. That works if the proxy lets a browser in with its own sign-in (you then sign in there once more); otherwise sign in with e-mail and password in the window.
