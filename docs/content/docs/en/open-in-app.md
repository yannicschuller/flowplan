---
keywords: link, links, open in the app, universal links, app links, calendar, browser, redirect, well-known, assetlinks.json, deep link, open app
---

# Opening links in the app

Links to Flowplan pages – from your calendar, an email or a chat – open in the browser. If you use the phone app or the desktop app, Flowplan takes you from there into the app with one tap.

## “Open in the app” in the browser

When you open a page of your workspace in the browser, a slim notice appears at the top {since=0.14.0}: **You use the Flowplan app – open this page there?** (on a computer: **… the desktop app …**) with two buttons:

- **Open in the app** opens exactly this page – record or comment included – in the app, in the profile of this instance.
- **Always open in the app** does the same and remembers it in this browser. Next time **Opening in the app …** shows for two seconds, then the browser switches to the app. **Stay in the browser** stops it; after that, **Stop opening automatically** brings back the notice.

The **×** hides the notice for 30 days.

**When the notice shows.** A web page cannot see whether an app is installed on a device. So Flowplan shows the notice only when

- your account is signed in to the phone app (on phones and tablets) or the desktop app (on computers) – the instance knows these sign-ins anyway, nothing new is stored for it –, or
- you chose **Open in the app** in this browser before.

It never shows inside the app, the desktop app or on Chrome OS. What the browser remembers stays in its local storage, not in a cookie, and never leaves the device. The notice is for pages of the workspace, not for sign-in, forms, shares or [guest links](/scheduled-meetings#guest-links-and-the-waiting-room) of meetings and calls. The instance must be reachable over HTTPS.

**What the app needs.** The iPhone, iPad and Android app 1.3.0 or newer; the desktop app opens the link in every version with links to pages. If the app does not know the instance yet, it asks first: **Add** opens the profiles with the address filled in, then the page; **Open in browser** shows it in the browser instead. See [Profiles in the mobile apps](/mobile-apps#profiles-in-the-mobile-apps) and [Several instances in the desktop app](/desktop-app#several-instances-profiles).

## Straight into the app: app.flowplan.org

For the hosted instance **app.flowplan.org** {since=0.14.0}, links to pages open straight in the app on iPhone, iPad and Android, without the browser (Universal Links and App Links) – such as an event's link from the [calendar subscription](/views#subscribe-to-a-calendar). Without the app, the same link opens in the browser as before. Sign-in, forms, shares, published pages, meeting guest links and the API stay in the browser.

If you tap a link in Safari or Chrome on a page of the same address, it stays in the browser – that is how iOS and Android behave. The notice above helps then. On Android, **Settings → Apps → Flowplan → Open by default** shows whether app.flowplan.org belongs to the app.

## For self-hosters

Your own instances need no setup: the notice in the browser works with every instance over HTTPS. Links that open straight in the app (Universal Links, App Links) only exist for addresses an app claims when it is built – the official app claims app.flowplan.org. If you build the app yourself, name your address at build time (the app's `FLOWPLAN_APP_LINK_HOSTS`) and let the instance confirm the app {since=0.14.0}:

| Variable | Meaning |
| --- | --- |
| `APP_LINKS_IOS_APP_ID` | The app ID for iPhone and iPad, `TEAMID.bundle.id` (several separated by commas). With it the instance serves `/.well-known/apple-app-site-association`. The app ID needs the capability **Associated Domains** in Apple's developer account. |
| `APP_LINKS_ANDROID_SHA256` | The SHA-256 fingerprint of the certificate the APK is signed with, as `AA:BB:…` (several separated by commas). With it the instance serves `/.well-known/assetlinks.json`. Android checks the file when the app is installed or updated – also without the Play Store. |
| `APP_LINKS_ANDROID_PACKAGE` | The package name of the Android app. Default: `app.flowplan.mobile`. |

Without these variables both addresses answer 404. Both are public, without sign-in, and name only the app. `keytool -list -v -keystore <keystore> -alias <alias>` (line `SHA256:`) or `apksigner verify --print-certs <app>.apk` shows the fingerprint.
