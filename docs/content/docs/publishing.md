---
keywords: veröffentlichen, öffentlich, Website, Web, öffentlicher Link, eigene Domain, Aussehen, Suchmaschinen, publish
---

# Im Web veröffentlichen

Eine Seite samt Unterseiten oder einen ganzen Bereich für alle mit dem Link lesbar machen – mit Seitenleiste, eigenem Aussehen und auf Wunsch unter deiner Domain. Personen und Links mit eigenen Berechtigungen stehen unter [Teilen](/sharing).

Im Reiter **Web** macht der Schalter **Im Web veröffentlichen** die Seite für alle mit dem Link lesbar. Darauf folgen der öffentliche Link (**Kopieren** oder öffnen) und die Optionen:

- **Aktuell vorhandene Unterseiten mit veröffentlichen**; später angelegte holt **Auswahl um neue Unterseiten ergänzen** dazu.
- **Neue Unterseiten automatisch veröffentlichen** (nur zusammen mit den Unterseiten): Seiten, die später unter der veröffentlichten Seite erstellt, dorthin verschoben, dort dupliziert oder dorthin wiederhergestellt werden – auch von anderen und in jeder Tiefe –, sind ohne weiteren Schritt öffentlich, mit Passwort, Ablauf, Kopier-Einstellung und Aussehen dieser Veröffentlichung. Wird eine solche Seite wieder herausverschoben, ist sie nicht mehr veröffentlicht. Nie automatisch öffentlich werden Seiten, die du selbst nicht veröffentlichen dürftest (ohne deine Schreibrechte), Journale mit PIN, Workflow-Seiten und Seiten verschlüsselter Bereiche. Schaltest du die Option aus, bleiben die bis dahin hinzugekommenen Unterseiten veröffentlicht; neue kommen nicht mehr dazu.
- **Besucher dürfen eine Kopie in ihren Arbeitsbereich übernehmen** – nur das, was die Veröffentlichung zeigt.
- **Was eine Kopie enthält:** Dokumente, Datenbanken mit ihren öffentlichen Eigenschaften, Whiteboards so, wie Besucher sie sehen (ohne Kommentare, Stimmen und Reaktionen; Karten und Links nur zu mitkopierten Seiten), und Notizbücher mit Blättern, Papier und Handschrift. Seitenarten, die sich nicht kopieren lassen (etwa Dashboards), bleiben weg – die Kopie nennt sie danach, ihre Unterseiten kommen unter die nächste kopierte Seite. {since=0.16.0}
- **Pfeil ↗ hinter Links zeigen:** ob Links ins Web auf der veröffentlichten Seite den kleinen Pfeil tragen. Voreingestellt wie deine Einstellung [Symbol bei externen Links](/links-and-mentions#seitenlinks-und-erwaehnungen); Veröffentlichungen von vor dieser Version behalten den Pfeil. {since=0.9.7}
- Datenbanken erscheinen mit ihren Ansichten – Tabelle, Board, Galerie, Liste, Feed, Kalender, Timeline und Diagramm (auch mit Datenreihen und weiteren Werten) –, Einträgen und Eintragsdokumenten. Eine Ansicht wird nur veröffentlicht, wenn alle Eigenschaften, die sie braucht, öffentlich sind. Personen-Eigenschaften, Relationen, Formeln, Rollups und interne Kommentare bleiben privat. Datenbankseiten nutzen die volle Fensterbreite, wie in der App. {since=0.11.0}
- **Whiteboards** lassen sich wie jede andere Seite veröffentlichen: Besucher sehen das ganze Board zum Lesen, mit Notizen, Texten, Formen, Rahmen und den Bildern und GIFs darauf. Willst du ein Board mit anderen zusammen gestalten, teile es stattdessen per Link mit Bearbeitungsrecht (siehe [Teilen](/sharing#whiteboards-und-notizbuecher-mit-gaesten-bearbeiten)).
- Die **Timeline** sieht aus wie in der App, nur zum Lesen: mit Zeitraum und Zoom, wie du sie in der Ansicht gespeichert hast, zweizeiliger Achse, Meilensteinen als Raute, Titeln, die am linken Rand stehen bleiben, und den gewählten öffentlichen Eigenschaften daneben, Wochenenden, der Linie für heute und der Sortierung der Ansicht. Einträge außerhalb des Zeitraums bleiben als leere Zeilen stehen, angeschnittene Balken sind markiert. Abhängigkeitspfeile und der kritische Pfad erscheinen wie eingerichtet – nur zwischen veröffentlichten Einträgen, und nicht, wenn eine Leseregel die Abhängigkeits-Eigenschaft schützt. Besucher können scrollen und zoomen; gespeichert wird nichts. {since=0.11.0}
- Dateien, die in veröffentlichten Seiten verlinkt sind, sind öffentlich; andere Uploads nicht.
- Ausschalten, Löschen oder Verschieben aus dem veröffentlichten Baum entzieht den Zugriff sofort, auch auf Dateien.
- **Ausschalten und wieder einschalten:** Vor dem Ausschalten fragt Flowplan nach, denn jeder bereits verschickte Link funktioniert danach nicht mehr. Schaltest du die Veröffentlichung später wieder ein, kommt dieselbe Veröffentlichung zurück: dieselbe Adresse, dasselbe Passwort und Ablaufdatum (ein schon abgelaufenes fällt weg), dieselben Unterseiten-Optionen, Kopier-Einstellung, Seitenleiste und dasselbe Aussehen. Solange sie aus ist, ist unter der Adresse nichts zu sehen. Beendet die Administration eine Veröffentlichung (etwa nach einer Meldung), gibt es beim nächsten Einschalten eine neue Adresse. Für einen ganzen Bereich gilt dasselbe. {since=0.16.0}
- Hat eine Seite Überschriften, blenden Besucher über das Listen-Symbol rechts neben dem Text die **Gliederung** ein (auf dem Smartphone der runde Knopf unten rechts). Sie zeigt, wo man gerade liest, und springt per Klick zur Überschrift. Ob sie offen ist, merkt sich der Browser – wie im Editor.
- **Seitenleiste mit allen veröffentlichten Seiten:** Baum und Suche links, siehe [Seitenleiste und Suche](#seitenleiste-und-suche). {since=0.16.0}

## Seitenleiste und Suche {since=0.16.0}

Hat eine Veröffentlichung mehr als eine Seite, sehen Besucher sie wie eine Website: links eine **Seitenleiste** mit dem Titel der Veröffentlichung, einem Suchfeld und dem Baum der veröffentlichten Seiten. Die geöffnete Seite ist markiert, die Seiten darüber sind aufgeklappt; die Pfeile klappen Zweige auf und zu. Der Pfad über dem Titel nennt alle Seiten darüber, die Liste der Unterseiten unter der Seite entfällt.

- **Suche:** ab zwei Zeichen, über Titel und Text der veröffentlichten Seiten – nie über unveröffentlichte Seiten, Einträge, Kommentare oder Dateien. Ein Treffer öffnet die Seite an der Fundstelle, soweit der Browser das kann. Bei einer Veröffentlichung mit Passwort sucht sie erst nach dem Entsperren.
- **Breite:** Auf breiten Fenstern steht die Seitenleiste links, der Text in der Mitte und die **Gliederung** rechts. Wird es enger, macht zuerst die Gliederung Platz (dann über ihren Knopf); auf Tablets und Smartphones öffnet die Menütaste oben links die Seitenleiste als Schublade, <kbd>Esc</kbd> schließt sie.
- **Ausschalten:** **Seitenleiste mit allen veröffentlichten Seiten** im Reiter **Web** (nur mit Unterseiten). Ohne Seitenleiste bleibt es bei Pfad und Unterseiten-Liste. Eine einzelne Seite zeigt nie eine.

## Einen ganzen Bereich veröffentlichen {since=0.16.0}

`⋯` neben einem Bereich in der Seitenleiste → **Mehr → Im Web veröffentlichen …** macht den ganzen Bereich zu einer Website. Der Schalter **Im Web veröffentlichen** veröffentlicht alle Seiten des Bereichs; Seiten, die später dort entstehen, hineinverschoben oder wiederhergestellt werden, kommen von selbst dazu – wie bei **Neue Unterseiten automatisch veröffentlichen**.

- **Startseite:** die Seite, die der Link öffnet (voreingestellt die erste Seite oben im Bereich). Eine andere Startseite behält Link, Aussehen und eigene Domain. Eine Seite, die schon einzeln veröffentlicht ist, kann nicht Startseite werden; den Reiter **Web** der Startseite ändert man hier, nicht dort.
- Dieselben Optionen wie bei einer Seite: Seitenleiste, Kopieren, Pfeil hinter Links, Aussehen, Passwort, Ablaufdatum und [eigene Domain](#eigene-domain). Die Sitemap der Domain nennt alle Seiten des Bereichs.
- **Nie dabei:** Seiten, die die veröffentlichende Person nicht bearbeiten darf, Journale mit PIN, geschützte Seiten, Workflow-Seiten und Unterseiten privater Einträge. Verschlüsselte Bereiche lassen sich gar nicht veröffentlichen, Unterbereiche gehören nicht dazu.
- Das dürfen alle, die im Bereich schreiben dürfen, mit denselben [Grenzen für öffentliches Teilen](#wer-auf-dieser-instanz-oeffentlich-teilen-darf). Landet die Startseite im Papierkorb, endet die Veröffentlichung; wird sie in einen anderen Bereich verschoben, ist die Website nicht erreichbar, bis du eine neue Startseite wählst.

## Wer veröffentlichen darf {since=0.11.6}

Veröffentlichen braucht Bearbeitungsrechte auf der Seite, wie das Erstellen von Links – wer die Seite nur lesen darf, kann sie nicht öffentlich machen. Das geht auch, während die Seite im Lesemodus offen ist.

Ist der Schalter **Im Web veröffentlichen** ausgegraut, steht darunter der Grund:

- **Die Seite ist schreibgeschützt:** Schalte **Schreibgeschützt** im Seitenmenü aus ([Seitenaktionen](/pages-and-spaces#seitenaktionen)). Eine schreibgeschützte Seite lässt sich gar nicht ändern – auch nicht, wer sie sehen darf.
- **Die Funktion ist für die Instanz ausgeschaltet** (**Einstellungen → Instanz → Name & Version → Funktionen → [Funktionen dieser Instanz](/instance-features)** {since=0.14.1}): Seiten einer abgeschalteten Funktion öffnen nur zum Lesen und lassen sich nicht veröffentlichen.
- **Dir fehlen Bearbeitungsrechte** auf der Seite.

Wer den Link hat, kann ihn weitergeben – eine veröffentlichte Seite ist öffentlich. Willst du steuern, wer sie sieht, nimm einen Link mit [Passwort und Ablaufdatum](/sharing#passwort-und-ablaufdatum) oder [lade Personen ein](/sharing#eine-seite-mit-einer-person-teilen).

### Wer auf dieser Instanz öffentlich teilen darf {since=0.13.0}

Die Administration kann öffentliches Teilen gegen Missbrauch begrenzen ([Grenzen für Konten](/account-limits#oeffentlich-teilen)): Neue Konten dürfen dann erst einige Tage nach dem Anlegen und mit bestätigter E-Mail-Adresse veröffentlichen, Links im Reiter **Links** anlegen und Formulare öffentlich machen, und es kann eine Tagesgrenze für neue öffentliche Links und Veröffentlichungen geben. Der Teilen-Dialog graut Schalter und **+ Neuer Link** dann aus und sagt, warum – mit dem Datum, ab dem es geht. Teilen mit Personen und Formulare nur für Mitglieder betrifft das nicht.

## Links zu fremden Seiten {since=0.13.0}

Auf veröffentlichten und geteilten Seiten, öffentlichen Formularen sowie geteilten Einträgen und Whiteboards zeigt ein Klick auf einen Link zu einer anderen Website erst, wohin er führt („Link öffnen: example.com?“) – mit der ganzen Adresse. **Öffnen** öffnet ihn in einem neuen Tab, ohne mitzugeben, woher der Besuch kam; **Abbrechen** oder <kbd>Esc</kbd> bleibt. Links innerhalb der Instanz, E-Mail-Adressen und Telefonnummern öffnen wie bisher. So landet niemand unbemerkt auf einer nachgemachten Anmeldeseite.

## Hinweis unter öffentlichen Seiten {since=0.13.0}

Verlinkt die Instanz ein Impressum oder eine Datenschutzerklärung, steht in der Fußzeile veröffentlichter und geteilter Seiten und öffentlicher Formulare außerdem „Inhalt von Nutzer:innen erstellt – der Betreiber ist nicht Verfasser.“ Auf der Anmeldeseite erscheint er nicht.

Hat die Instanz eine [eigene Adresse für öffentliche Seiten](/configuration-storage#eigene-adresse-fuer-oeffentliche-seiten), zeigen öffentliche Links dorthin; alte Links funktionieren weiter und leiten um.

## Hell, dunkel und zurück zur Ansicht {since=0.11.0}

Geteilte und veröffentlichte Seiten – auch [einzeln geteilte Einträge](/sharing#einzelne-eintraege-teilen) – haben oben rechts einen kleinen Knopf mit Sonne oder Mond. Er wechselt der Reihe nach zwischen **automatisch** (wie das Gerät des Besuchers), **hell** und **dunkel**. Die Wahl merkt sich der Browser auf diesem Gerät, wie [Hell und dunkel](/offline-and-apps#hell-und-dunkel) in der App (im lokalen Speicher unter `flowplan-theme`, kein Cookie). Eine Vorgabe der veröffentlichenden Person gibt es nicht: Ohne eigene Wahl folgt die Seite dem Gerät.

- **Normale oder volle Breite:** Der Knopf daneben schaltet Seiten und Einträge in breiten Fenstern um. Die Seite beginnt in der Breite, die du eingestellt hast; die Wahl merkt sich der Browser für diese Veröffentlichung (lokaler Speicher, kein Cookie). Auf dem Handy und bei Datenbanken, die immer breit sind, fehlt der Knopf. {since=0.18.0}
- **Zurück zur Ansicht:** Öffnet ein Besucher einen Eintrag aus einer Ansicht einer Datenbank, steht über dem Pfad **← Zurück zu <Ansicht>**. Der Link führt in dieselbe Ansicht zurück, mit demselben Monat (Kalender, Timeline) und an die Stelle, an die gescrollt war. Die Ansicht und ihr Monat stehen in der Adresse des Eintrags (`?row=…&view=…&month=…`), die Scrollposition nur in diesem Tab (Sitzungsspeicher). Aus einem Dokument, einer Relation oder über eine Adresse ohne Ansicht geöffnet, zeigt der Eintrag nur den Pfad.
- **Eintrag daneben:** In Fenstern ab 1000 Pixel Breite öffnet ein Eintrag aus einer Ansicht im Seitenfenster neben der Ansicht – mit Titel, öffentlichen Eigenschaften und Text; <kbd>↑</kbd>/<kbd>↓</kbd> blättern durch die Einträge der Ansicht, **Als Seite öffnen** führt zur eigenen Seite des Eintrags. Schmalere Fenster und ⌘/Strg-Klick öffnen ihn wie bisher als Seite. {since=0.11.0}
- **Viele Einträge:** Eine Ansicht zeigt zuerst 500 Einträge (ein Board 500 je Spalte); **Weitere anzeigen** holt die nächsten 500 dazu, auch ohne JavaScript. {since=0.18.0}
- **Titel im Pfad:** Der Pfad endet mit dem Titel des Eintrags statt mit „Eintrag“; lange Titel werden mit „…“ gekürzt, der ganze steht im Tooltip. Ist die Titel-Eigenschaft für Besucher nicht lesbar (etwa mit eingeschränkter [Sichtbarkeit](/properties-and-formulas#sichtbarkeit-von-eigenschaften)), bleibt es bei „Eintrag“.

## Lernkarten über einen Link {since=0.10.0}

Ein [Lernkarten-Stapel](/flashcards) zeigt über einen Link mit eigenen Berechtigungen oder als Veröffentlichung seine Ansicht **Lernen**:

- **Durchblättern**: alle Karten als Raster, je 100 auf einer Seite; ein Klick oder **Umdrehen** zeigt die Rückseite. Ohne JavaScript klappt **Umdrehen** die Rückseite unter der Karte auf. {since=0.11.0}
- **Üben**: der Fokusmodus mit Wertungen, ohne Konto. Der Lernstand liegt nur im Browser des Besuchers (im lokalen Speicher unter `flowplan-study:` und dem Link) – kein Cookie, nichts geht an den Server. Ein Hinweis sagt das einmal; **Fortschritt löschen** auf der Seite entfernt ihn nach einer Rückfrage. Erlaubt der Browser keinen Speicher, gilt die Übung nur für diese Sitzung.
- Öffentlich ist eine Lernen-Ansicht nur, wenn alle Eigenschaften der Kartenzuordnung öffentlich sind; private Einträge werden nie zu Karten. Bilder kommen über den Link, Passwort und Ablaufdatum gelten wie für alles andere.
- Wer im Arbeitsbereich angemeldet ist und den Stapel lesen darf, bekommt **In Flowplan lernen** mit dem eigenen Lernstand. Eine Kopie der Veröffentlichung übernimmt die Kartenzuordnung.
- **In Flowplan lernen** öffnet den Stapel in der App auf derselben Lernen-Ansicht und startet gleich den Fokusmodus – auch in der App fürs Smartphone. Gibt es die Ansicht nicht mehr, öffnet sich die erste Lernen-Ansicht des Stapels mit einem Hinweis. Auf einer eigenen Domain gibt es den Knopf nicht. {since=0.11.0}

## Wie die Seite für andere aussieht {since=0.11.6}

Veröffentlichte und per Link geteilte Seiten sehen so aus, wie du sie siehst: Seitensymbol über oder neben dem Titel, deine Schriftart und ob erledigte Aufgaben durchgestrichen sind, kommen beim Veröffentlichen bzw. Erstellen des Links aus deinen Einstellungen unter **Darstellung & Sprache**. Im Reiter **Web** des Teilen-Dialogs änderst du sie für diese Veröffentlichung (**Seitensymbol**, **Schriftart**, **Erledigte Aufgaben durchstreichen**), ohne deine eigenen Einstellungen zu ändern. Hell/Dunkel und Sprache wählen Besucher selbst.

## Vorschau in Messengern und sozialen Netzwerken {since=0.11.6}

Teilst du die Adresse einer Veröffentlichung in einem Messenger oder sozialen Netzwerk, zeigt die Vorschau den Titel der Seite, den Anfang ihres Textes (etwa 200 Zeichen) und ihr Cover-Bild. Eine Seite ohne Text oder mit einer Cover-Farbe statt eines Bildes zeigt nur den Titel. Steht die Veröffentlichung hinter einem Passwort oder ist sie abgelaufen, zeigt die Vorschau nichts von der Seite, nur die allgemeine von Flowplan. Das gilt auch für benannte Links aus dem Reiter **Links**.

Ohne Cover-Bild zeichnet Flowplan ein Vorschaubild: den Titel, den Anfang des Textes und darunter den Bereich, den Namen der Instanz oder die Adresse. Änderst du den Titel, ändert sich auch das Bild; Messenger behalten eine schon gezeigte Vorschau aber oft noch eine Weile. Titel in Schriften, die das Bild nicht kennt (etwa Kyrillisch oder Chinesisch), oder nur aus Emojis ergeben ein Bild ohne Titel. Hat der Arbeitsbereich, die Instanz oder die Veröffentlichung ein eigenes Logo oder Symbol, entsteht kein Bild mit Flowplans Zeichen: Die Vorschau zeigt das Symbol, wenn es eines gibt. {since=0.16.1}

## Inhalt melden {since=0.12.4}

Unter jeder veröffentlichten Seite steht in der Fußzeile der Link **Inhalt melden**. Besucher melden darüber ohne Konto Inhalte, die sie für rechtswidrig halten oder die gegen die Regeln der Instanz verstoßen – mit Grund, Beschreibung und (außer bei Missbrauchsdarstellungen) Name und E-Mail-Adresse; die gemeldete Seite steht fest. Die Meldung geht an die Admins der Instanz. Beenden sie daraufhin die Veröffentlichung, bekommst du eine Begründung per E-Mail und im Posteingang – mit Grund, Anmerkung und wohin du dich wenden kannst, aber ohne den Namen der meldenden Person. Admins können die Meldungen ausschalten; dann fehlt der Link. Mehr unter [Meldungen zu öffentlichen Inhalten](/content-reports).

## Aussehen

Im Reiter **Web** klappt unter den Optionen **Aussehen** auf. Dort legst du das Aussehen der Veröffentlichung fest: **Logo** und **Favicon** (HTTPS-Adresse oder eine hochgeladene Datei, die die Veröffentlichung zeigt), **Akzentfarbe**, **Text in der Fußzeile** und **„Mit Flowplan veröffentlicht“ ausblenden** – übernommen mit **Aussehen speichern**.

## Eigene Domain

Ist es unter **Einstellungen → Instanz → Erweiterungen & Domains** eingeschaltet (**Eigene Domains für Veröffentlichungen**), zeigt eine Veröffentlichung sich auch unter deiner Domain, etwa `docs.example.org`:

::: steps

1. Im Reiter **Web** **Eigene Domain** aufklappen, die Domain eintragen und **Domain hinzufügen**.
2. Beim DNS-Anbieter den angezeigten TXT-Eintrag erstellen: Name `_flowplan-verify.docs.example.org`, Wert `flowplan-verify-…`. Nur dieser TXT-Eintrag bestätigt die Domain.
3. Die Domain per CNAME (oder A/AAAA) auf die Flowplan-Instanz zeigen lassen.
4. **Jetzt prüfen** wählen. Das HTTPS-Zertifikat besorgt der Reverse Proxy – siehe [Eigene Domains für Veröffentlichungen](/coolify-and-proxy#eigene-domains-fuer-veroeffentlichungen).

:::

Schritt für Schritt geht es mit **Eigene Domain einrichten …**: Domain, DNS-Einträge mit Kopierknöpfen (Namen ohne die Zone, eine Zeile je verbreitetem Anbieter), Prüfung mit Erklärung, HTTPS, welche Seite sie zeigt, Zusammenfassung. **Nur eintragen** im ersten Schritt trägt die Domain ein wie bisher. {since=0.14.1}

Eine bestätigte Domain bleibt bestätigt, bis du sie entfernst – auch Domains, die früher auf anderem Weg bestätigt wurden. Eine Domain, die nach 7 Tagen noch nicht bestätigt ist, wird wieder freigegeben; danach kann jemand anderes sie eintragen.

Unter der Domain gibt es kurze Adressen (`/` für die Startseite, `/<Seiten-ID>` für Unterseiten), eine eigene `sitemap.xml` und `robots.txt`, und Suchmaschinen dürfen die Seiten aufnehmen; der `/share/…`-Link nennt sie als kanonische Adresse. Die Domain zeigt nur diese Veröffentlichung: keine Anmeldung, keine App, keine API außer den Lesezugriffen der Veröffentlichung, keine Cookies, und die Seiten lassen sich nicht in fremde Seiten einbetten.

Veröffentlichungen mit Passwort lassen sich nicht unter einer eigenen Domain zeigen. Endet die Veröffentlichung, antwortet die Domain mit 404.

> [!WARNING]
> Eingebettete Videos und externe Bilder laden beim Ansehen Inhalte vom jeweiligen Anbieter. Das gilt auch für veröffentlichte Seiten.
