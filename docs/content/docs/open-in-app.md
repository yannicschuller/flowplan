---
keywords: Link, Links, in der App öffnen, Universal Links, App Links, Kalender, Browser, Weiterleitung, well-known, assetlinks.json, Deep Link, App öffnen
---

# Links in der App öffnen

Links auf Flowplan-Seiten – aus dem Kalender, einer Mail oder einem Chat – öffnen im Browser. Nutzt du die App fürs Handy oder die Desktop-App, bringt dich Flowplan von dort mit einem Tipp in die App.

## „In der App öffnen“ im Browser

Öffnest du eine Seite deines Arbeitsbereichs im Browser, erscheint oben {since=0.14.0} ein schmaler Hinweis **Du nutzt die Flowplan-App – diese Seite dort öffnen?** (am Computer: **… die Desktop-App …**) mit zwei Knöpfen:

- **In der App öffnen** öffnet genau diese Seite – samt Eintrag oder Kommentar – in der App, im Profil dieser Instanz.
- **Immer in der App öffnen** tut dasselbe und merkt es sich in diesem Browser. Beim nächsten Mal steht dort zwei Sekunden **Wird in der App geöffnet …**, dann wechselt der Browser in die App. **Im Browser bleiben** hält das an; danach kannst du mit **Nicht mehr automatisch öffnen** zurück zum Hinweis.

Das **×** blendet den Hinweis für 30 Tage aus.

**Wann der Hinweis kommt.** Ob die App auf einem Gerät installiert ist, kann eine Webseite nicht sehen. Flowplan zeigt den Hinweis deshalb nur, wenn

- dein Konto in der App fürs Handy (auf Telefon und Tablet) bzw. in der Desktop-App (am Computer) angemeldet ist – die Instanz kennt diese Anmeldungen ohnehin, gespeichert wird dafür nichts Neues –, oder
- du in diesem Browser schon einmal **In der App öffnen** gewählt hast.

In der App selbst, in der Desktop-App und in Chrome OS erscheint er nie. Was der Browser sich merkt, liegt in seinem lokalen Speicher, nicht in einem Cookie, und verlässt das Gerät nicht. Der Hinweis gilt für Seiten des Arbeitsbereichs, nicht für Anmeldung, Formulare, Freigaben oder [Gastlinks](/scheduled-meetings#gastlinks-und-warteraum) von Meetings und Anrufen. Die Instanz muss über HTTPS erreichbar sein.

**Was die App braucht.** Die App fürs iPhone, iPad und Android ab Version 1.3.0; die Desktop-App öffnet den Link in jeder Version mit Links auf Seiten. Kennt die App die Instanz noch nicht, fragt sie zuerst: **Hinzufügen** öffnet die Profile mit der Adresse schon ausgefüllt, danach die Seite; **Im Browser öffnen** zeigt sie stattdessen im Browser. Siehe [Profile in den Apps](/mobile-apps#profile-in-den-mobilen-apps) und [Mehrere Instanzen in der Desktop-App](/desktop-app#mehrere-instanzen-profile).

## Direkt in der App: app.flowplan.org

Für die gehostete Instanz **app.flowplan.org** {since=0.14.0} öffnen Links auf Seiten auf iPhone, iPad und Android ohne Umweg über den Browser direkt in der App (Universal Links und App Links) – etwa der Link eines Termins aus dem [Kalender-Abo](/views#kalender-abonnieren). Ohne App öffnet derselbe Link wie bisher im Browser. Anmeldung, Formulare, Freigaben, veröffentlichte Seiten, Gastlinks von Besprechungen und die API bleiben im Browser.

Tippst du einen Link in Safari oder Chrome auf einer Seite derselben Adresse an, bleibt er im Browser – so verhalten sich iOS und Android. Dann hilft der Hinweis oben. Auf Android kannst du unter **Einstellungen → Apps → Flowplan → Standardmäßig öffnen** prüfen, ob app.flowplan.org der App zugeordnet ist.

## Für Selbsthoster

Eigene Instanzen brauchen nichts einzustellen: Der Hinweis im Browser funktioniert mit jeder Instanz über HTTPS. Direkt öffnende Links (Universal Links, App Links) gibt es nur für Adressen, die eine App beim Bauen beansprucht – die offizielle App beansprucht app.flowplan.org. Wer die App selbst baut, nennt seine Adresse beim Bauen (`FLOWPLAN_APP_LINK_HOSTS` der App) und lässt die Instanz die App bestätigen {since=0.14.0}:

| Variable | Bedeutung |
| --- | --- |
| `APP_LINKS_IOS_APP_ID` | Die App-ID für iPhone und iPad, `TEAMID.bundle.id` (mehrere durch Kommas getrennt). Damit liefert die Instanz `/.well-known/apple-app-site-association` aus. Die App-ID braucht in Apples Entwicklerkonto die Fähigkeit **Associated Domains**. |
| `APP_LINKS_ANDROID_SHA256` | Der SHA-256-Fingerabdruck des Zertifikats, mit dem die APK signiert ist, als `AA:BB:…` (mehrere durch Kommas getrennt). Damit liefert die Instanz `/.well-known/assetlinks.json` aus. Android prüft die Datei beim Installieren und Aktualisieren – auch ohne Play Store. |
| `APP_LINKS_ANDROID_PACKAGE` | Der Paketname der Android-App. Standard: `app.flowplan.mobile`. |

Ohne diese Variablen antworten beide Adressen mit 404. Beide sind öffentlich, ohne Anmeldung, und nennen nur die App. Den Fingerabdruck zeigt `keytool -list -v -keystore <Keystore> -alias <Alias>` (Zeile `SHA256:`) oder `apksigner verify --print-certs <App>.apk`.
