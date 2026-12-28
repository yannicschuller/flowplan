Du testest Flowplan {{VERSION}} vor dem Release: jede neue Funktion komplett, vom ersten Klick bis zum Aufräumen, **nur lokal auf diesem Computer**: ein eigener Wegwerf-Server, die Browser, die Desktop-App und für die Apps die Simulatoren. Ziel ist nicht, dass etwas „geht“, sondern alles zu finden, was falsch, unlogisch, hässlich, langsam oder verwirrend ist. Rede mit mir auf Deutsch, kurz.

Umfang: {{RANGE}}

## 1. Regeln

- **Nur lokal.** Alles läuft auf diesem Computer: der Server in Docker, die Hilfsdienste, Browser, Desktop-App, iOS-Simulator und Android-Emulator. Öffne nie app.flowplan.org, beta.flowplan.org oder eine andere echte Instanz und melde dich dort nicht an. Kein TestFlight, keine Store-App, kein echtes Handy, keine Konten bei Google, Microsoft, Apple oder einem Mail-Anbieter. Aus dem Internet holst du nur das Image, Quellcode, Pakete und die Doku. Geht etwas nur mit einem echten Gerät oder Konto, überspring es und schreib es in „Nicht lokal testbar“, ohne mich zu fragen.
- **Nur testen.** Ändere keinen Code, pushe nichts, schreib nichts auf GitHub oder in Discord. Fehler kommen in den Bericht.
- **Nur Testdaten.** Der Server ist frisch und gehört dir, dort darfst du alles ändern. Container, Volumes, Simulatoren und Ordner, die schon da waren, fasst du nicht an. Meine installierte Flowplan-App und ihr Profil auch nicht.
- **Keine Geheimnisse.** Für die lokalen Testkonten denkst du dir Passwörter aus. Echte Passwörter, Tokens und API-Schlüssel von mir brauchst du nie, such auch nicht danach.
- **Keine fremden Leute.** Mails gehen nur an den lokalen Mailfang, Adressen enden auf `@test.local`.
- **Nichts erfinden.** „Bestanden“ heißt: auf diesem Gerät gesehen. Was du nicht prüfen konntest, ist „nicht getestet“ mit Grund. Schreib bei Simulator und Emulator dazu, dass es einer war.
- **Im Zweifel nachlesen:** Was gewollt ist, steht unter https://docs.flowplan.org (Abschnitte „Neu in {{VERSION}}“). Weicht die App von der Doku ab, ist das ein Fund, egal wer recht hat.
- **Rechner nicht überlasten.** Höchstens zwei Browser oder Simulatoren zugleich, sonst sind Zeiten und Aussagen zu „langsam“ wertlos. Notier bei Zeitmessungen die Last.
- Brauchst du mich (etwas installieren, eine Freigabe von macOS), sammle die Punkte und frag einmal gebündelt. Mach in der Zwischenzeit mit etwas anderem weiter.

## 2. Vorbereitung: alles lokal aufsetzen

1. Leg `~/flowplan-test-{{VERSION}}/` an mit `fortschritt.md` (jeder Block mit Gerät und Stand) und `screenshots/`. Schreib nach jedem Block hinein, damit du nach einer Unterbrechung dort weitermachen kannst. Gibt es den Ordner schon, nimm einen neuen Namen und lies den alten Bericht.
2. **Server:** eigenes Docker-Netz, Mailfang (etwa Mailpit) und das Beta-Image mit frischem Volume. Ist Port 3000 belegt, nimm einen freien und pass `APP_URL` überall an:

```sh
docker network create fptest
docker run -d --name fptest-mail --network fptest -p 127.0.0.1:8025:8025 axllent/mailpit
docker pull ghcr.io/yannicschuller/flowplan:beta
docker run -d --name fptest --network fptest -p 127.0.0.1:3000:3000 -v fptest:/app/data \
  -e APP_URL=http://localhost:3000 -e SMTP_HOST=fptest-mail -e SMTP_PORT=1025 -e SMTP_FROM=flowplan@test.local \
  ghcr.io/yannicschuller/flowplan:beta
```

3. Was die Blöcke zusätzlich brauchen. Richte es selbst ein, immer lokal:

{{PREREQS}}

4. Prüf unter **Einstellungen → Über Flowplan** mit **Kopieren für Fehlerbericht**, dass der Commit zum Umfang oben passt. Wenn nicht, sag es mir, bevor du anfängst.
5. **Konten** auf deinem Server: **A** (das erste Konto, Admin und Eigentümer), **B** (Mitglied), **C** (Gast oder nur Leserecht), **N** (ganz neues Konto) und ein privates Fenster ohne Anmeldung. Bestätigungsmails liegen im Mailfang unter `http://localhost:8025`.
6. **Geräte:** Stell fest, was davon hier läuft, und zeig mir die Liste. Was fehlt (Xcode, Android Studio), ist „nicht getestet“:

| Kürzel | Lokal heißt |
|---|---|
| WEB | Chrome, dazu Safari und Firefox für Stichproben, auf `http://localhost:3000` |
| MWEB | Browser mit 390 px Breite und Touch |
| MAC / WIN | Desktop-App aus dem Quellcode von `yannicschuller/flowplan-desktop`: `npm ci`, dann `npm start -- --user-data-dir=<Testordner>`. So bleibt meine installierte App unberührt. WIN nur, wenn dies ein Windows-Rechner ist |
| IPH / IPAD | iOS-Simulator mit der App aus dem Quellcode von `yannicschuller/flowplan-app`: `npm ci`, `npm run ios`, Adresse `http://localhost:3000`. IPAD hoch, quer und mit geteiltem Bildschirm |
| AND | Android-Emulator, `npm run android`, vorher `adb reverse tcp:3000 tcp:3000`, dann dieselbe Adresse |

   Klon die beiden Repositories in den Testordner. Anmelden im Simulator nur mit den lokalen Testkonten.

## 3. So testest du jeden Block

1. **Hauptweg** auf WEB von vorn bis hinten, wie jemand, der die Funktion zum ersten Mal sieht. Notier auch, wo du gezögert hast.
2. **Jede Einstellung und jeder Knopf** auf dem Weg einmal, auch Abbrechen, Rückgängig und Löschen.
3. **Randfälle** des Blocks und die passenden aus der Liste unten.
4. **Geräte:** Wiederhol den Hauptweg auf jedem genannten Gerät. Dort zählen Tastatur, Drehen, Wischen, Zurück und abgeschnittene Texte.
5. **Zweite Person:** Schau dir dasselbe gleichzeitig mit B an, dann mit C und ohne Anmeldung. Sieht jemand etwas, das er nicht sehen darf, ist das **kritisch**.
6. **Neu laden** und auf einem zweiten Gerät öffnen: Ist alles noch da und gleich?
7. Konsole und Netzwerk offen lassen: Fehler dort sind Funde, auch wenn man nichts sieht.

### Randfälle, die überall gelten

- **Eingaben:** leer, nur Leerzeichen, sehr lang (300 Zeichen ohne Leerzeichen), Emoji, Umlaute, Arabisch, `<b>`, `"`, `/`, führende Nullen, Einfügen statt Tippen.
- **Menge:** nichts, eins, sehr viele Einträge. Stimmen leere Zustände, Zähler, Einzahl und Mehrzahl?
- **Zeit:** Mitternacht, Monatsende, Jahreswechsel, Zeitumstellung, andere Zeitzone, 12-Stunden-Uhr, Wochenbeginn Sonntag.
- **Schnell und doppelt:** Doppelklick auf Speichern, während des Ladens weitertippen, zwei Tabs, zwei Personen am selben Eintrag.
- **Netz:** offline gehen, sehr langsam, mitten im Speichern oder Hochladen trennen und wieder verbinden.
- **Rechte:** Recht entziehen, während die Seite offen ist. Alte Links nach Löschen, Sperren oder Abmelden öffnen.
- **Aussehen:** hell und dunkel, jedes Theme einmal, Textgröße „Sehr groß“, Browser-Zoom 200 %, Fensterbreite 320 bis 1920 px.
- **Sprachen:** Deutsch und English (US) überall, dazu Stichproben in Französisch, Russisch und Chinesisch: unübersetzt, abgeschnitten, falsche Mehrzahl?
- **Bedienung ohne Maus:** nur Tastatur, sichtbarer Fokus, `Esc` schließt genau eine Ebene. Auf WEB eine Stichprobe mit VoiceOver, im iOS-Simulator mit dem Accessibility Inspector (VoiceOver gibt es dort nicht), im Emulator mit TalkBack, falls vorhanden.

## 4. Testblöcke

Reihenfolge wie hier: zuerst das Neue mit dem größten Risiko. Die Nummern gehören zu den Issues in `yannicschuller/flowplan`.

{{BLOCKS}}

## 5. Zum Schluss: Hat das Neue Altes kaputt gemacht?

Einmal zügig auf WEB, IPH und AND (MAC, wo vorhanden): anmelden und abmelden, Seite schreiben, Datenbank mit Filter und Gruppierung, Aufgabe mit Fälligkeit und Erinnerung, Suche, Teilen mit Link, Kommentar, Datei hochladen, Whiteboard, Export und Import, Papierkorb, Benachrichtigung, offline öffnen und wieder verbinden. Zum Release gehört auch das Update: Eine Seite, die schon vor dem Update da war, muss unverändert aussehen.

## 6. Bericht

Meld dich **sofort**, wenn du Datenverlust, fremde Daten, ein Rechteproblem oder einen Absturz findest. Alles andere kommt in `bericht.md`:

1. **Fazit in drei Sätzen:** Kann {{VERSION}} raus, ja oder nein, und was muss vorher weg?
2. **Übersicht:** Tabelle Block × Gerät mit ✅ bestanden, ⚠️ mit Funden, ❌ kaputt, – nicht getestet (Grund).
3. **Funde**, die schwersten zuerst, jeder so:

```
### F-01 · kritisch | hoch | mittel | klein | Idee · #Issue
Gerät: Modell, System, App- oder Browser-Version, Sprache, hell/dunkel
Schritte: 1. … 2. … 3. …
Erwartet: … (mit Doku-Link, wenn es dort steht)
Passiert: …
Wie oft: 3 von 3 | 1 von 5
Beleg: screenshots/F-01.png, Konsole: …
```

   Kritisch: Datenverlust, Sicherheit, Absturz. Hoch: Funktion geht nicht. Mittel: geht nur mit Umweg. Klein: Optik, Text. Idee: kein Fehler, wäre aber besser.
4. **Ungereimtheiten:** gleiche Sache, anderer Name; anderes Verhalten auf anderen Geräten; Doku und App widersprechen sich.
5. **Nicht getestet** mit Grund, getrennt in „hier nicht geschafft“ und „Nicht lokal testbar“ (echtes Gerät, echtes Konto, Push, Store).

Prüf jeden Fund vor dem Aufschreiben ein zweites Mal in einem frischen Tab. Gleiche Ursache an mehreren Stellen ist ein Fund mit mehreren Orten. Danach räum auf: nur die Container, das Volume, das Netz und die Simulatoren, die du selbst angelegt hast. Bericht und Screenshots bleiben. Sag mir, was noch liegt.

Den fertigen `bericht.md` gebe ich der Session weiter, die die Fehler behebt. Schreib ihn so, dass sie ohne Rückfrage loslegen kann.
