---
keywords: Einführung, Onboarding, Erste Schritte, Checkliste, Beispielbereich, Einstellungen, Einstellungsstufe, Einsteiger, Normal, Experte
---

# Einführung und Einstellungen

Die Einführung nach dem ersten Anmelden, die Liste „Erste Schritte“ und wie du in den Einstellungen findest, was du brauchst.

## Die Einführung

Nach dem Anlegen eines Kontos führt Flowplan einmal kurz durch das Wichtigste. Es sind vier kurze Schritte, für Admins einer mehr {since=0.17.0}; jeder lässt sich überspringen, und alles ist später in den Einstellungen änderbar:

::: steps

1. **Willkommen**: Sprache und Erscheinungsbild (automatisch, hell oder dunkel). {since=0.16.0} Darunter wählst du ein [Theme](/workspace-appearance#themes), ein eigenes baust du später. {since=0.17.0} Mit [KI](/ai) auf der Instanz wählst du außerdem **Mit KI-Vorschlägen** oder **Ohne KI**; das schaltet KI nur für dich aus. {since=0.16.0}
2. **Instanz einrichten** (nur in der ersten Einführung eines Admins): **Wer darf ein Konto erstellen?** – nur wer eingeladen ist oder alle, die die Adresse kennen. Darunter steht, was noch rot ist, etwa eine fehlende Sicherung. Alles andere richtest du danach in Ruhe ein ([Instanz einrichten](/administration#instanz-einrichten)). {since=0.17.0}
3. **Woher kommst du?** **Notion**, **AFFiNE**, **Obsidian**, **Evernote**, **Confluence**, **Google Docs / Word**, **BookStack** {since=0.10.0} oder **Neu anfangen**. Wählst du ein Werkzeug, zeigt Flowplan Schritt für Schritt, wo dort der Export steckt und welche Datei du brauchst, und importiert sie mit **Datei auswählen und importieren** gleich in deinen ersten Bereich – mit Fortschritt und Ergebnis ([Umzug zu Flowplan](/migrate)). {since=0.9.7} Bei BookStack trägst du stattdessen Adresse und API-Token ein ([Von BookStack](/migrate-office#von-bookstack)). {since=0.10.0} Darunter klappst du auf, wie die gewohnten Dinge hier heißen ([Begriffe beim Umzug](/migrate-glossary)). {since=0.17.0}
4. **Wofür nutzt du Flowplan vor allem?** **Persönlich**, **Team & Wissen**, **Projekte & Tickets**, **Studium & Schreiben** oder **Etwas anderes**. Die Antwort schaltet zum [ruhigen Start](#funktionen-ein-und-ausblenden) ein, was dazu passt; was, steht bei jeder Antwort. Hast du noch keine eigene [Einstellungsstufe](#einstellungsstufen), stellt sie auch die ein. Unter **Gleich Seiten erstellen (optional)** wählst du Seiten zum Start, etwa Aufgabenliste oder Team-Wiki, oder erstellst einen **Beispielbereich**, den du jederzeit wieder entfernen kannst. {since=0.17.0}
5. **Alles bereit!** Die angelegten und importierten Seiten zum Öffnen und die wichtigsten Tastenkürzel. {since=0.17.0}

:::

**Einführung überspringen** beendet sie; nach dem ersten Schritt fragt es vorher {since=0.16.0}, ebenso ++Esc++ und ✕. {since=0.18.0} Dann bleibt es beim ruhigen Start. {since=0.17.0} Später öffnet **Einstellungen → Darstellung & Sprache → Editor → Einführung ansehen** {since=0.14.1} (oder „Einführung“ in der Suche mit ++⌘/Strg K++) sie wieder. Konten, die es schon vor der Einführung gab, sehen sie nicht automatisch.

> [!TIP]
> Du ziehst von Notion, AFFiNE, Obsidian, Evernote, Confluence oder Google Docs um? Das geht in der Einführung (Schritt **Woher kommst du?**) und jederzeit unter **Einstellungen → Import & Export**. Was mitkommt und wie du am besten vorgehst, steht unter [Umzug zu Flowplan](/migrate).

### Erste Schritte in der Seitenleiste {since=0.9.7}

Nach der Einführung wartet in der Seitenleiste die Liste **Erste Schritte** mit ihrem Fortschritt („2 von 6“): **Eine erste Seite schreiben**, **Eine Aufgabe erstellen**, **Jemanden einladen** (für Eigentümer), **Die App installieren**, **Suche und Befehle ausprobieren** und **Inhalte importieren** – Letzteres nicht, wenn du schon in der Einführung importiert hast. Ein Klick auf einen Punkt führt dorthin, nur das Kästchen hakt ihn ab. {since=0.17.0} Seite, Aufgabe, Einladung und Import hakt die Liste selbst ab, sobald du sie erledigt hast; App und Suche meldet der Browser, und jeden Punkt kannst du auch von Hand abhaken. Nach dem ersten erledigten Punkt klappt die Liste auf eine Zeile zusammen {since=0.17.0}; auf- und zuklappen kannst du sie jederzeit (das merkt sich der Browser) und mit **Liste ausblenden** ganz ausblenden; **Erste Schritte anzeigen** in der Befehlspalette (++⌘/Strg K++) holt sie zurück. Gibt es einen Beispielbereich, entfernst du ihn auch hier. Die Liste bekommt nur, wer die Einführung durchlaufen hat.

## Einstellungen: Übersicht und Suche

**Einstellungen** öffnest du in der Seitenleiste. Deine persönlichen Einstellungen und – wenn du Admin bist – die der Instanz liegen auf einem Bildschirm: links die Seitenleiste mit allen Abschnitten, rechts die Startseite oder der Abschnitt, den du geöffnet hast. {since=0.11.6} Jeder Abschnitt hat einen eigenen Link, z. B. `/#settings/notifications`; die Abschnitte der Instanz beginnen mit `/#settings/instance/` ([Die Instanz verwalten](/administration)).

{{screenshot:settings-home-desktop}}

### Die Seitenleiste {since=0.11.6}

Ganz oben steht **Übersicht**, die Startseite. Darunter folgen die Abschnitte in den Gruppen **Persönlich**, **Verbindungen**, **Arbeitsbereich** und **Hilfe & Info** – jeweils bis zu deiner [Stufe](#einstellungsstufen). Admins sehen danach die Überschrift **Instanz – nur für Admins** mit **Übersicht** ([Instanz auf einen Blick](/administration#instanz-auf-einen-blick), {since=0.13.0}) und den Gruppen **Personen**, **Daten**, **Dienste**, **Sicherheit** und **Betrieb**. Ein Punkt neben einem Abschnitt heißt: Dort wartet eine Warnung. Ein Klick auf die Überschrift einer Gruppe klappt sie zu und wieder auf, **Alle aufklappen** und **Alle zuklappen** alle auf einmal; das merkt sich dein Gerät, die Gruppen der Instanz sind anfangs zugeklappt, und die Gruppe des geöffneten Abschnitts bleibt immer offen. {since=0.12.3} Solange ein Abschnitt offen ist, hat die Seitenleiste ein eigenes Suchfeld.

### Die Startseite {since=0.11.6}

- **Suche** („Einstellung suchen …“): findet einzelne Einstellungen in allen Abschnitten, auch solche über deiner Stufe (siehe unten) und auch mit Alltagswörtern wie „Dunkelmodus“ oder „Passwort vergessen“ {since=0.17.0}; Treffer aus der Instanz sind mit „Instanz“ gekennzeichnet.
- **Für dich**: **Konto & Sicherheit** mit der Adresse, mit der du angemeldet bist, der Kontoart (E-Mail, LDAP oder SSO) und dem Weg zu Anmeldung & Geräten und – ab Stufe Normal – zum **Sicherheitscheck** {since=0.13.0}; **Dein Setup** mit **Design** {since=0.16.0} (samt kleiner Vorschau, die deine Wahl sofort zeigt), **Benachrichtigungen** und **Dieses Gerät** (Offline-Nutzung hier); dein Speicher und dein KI-Kontingent als Ringe ([Speicher & KI](/account-limits#speicher-ki-in-den-einstellungen)).
- **Arbeitsbereich auf einen Blick**: deine Rolle, Mitglieder und Gäste, Bereiche und Seiten, je eine Kachel, die zu **Allgemein**, **Mitglieder**, **Bereiche** und **Import & Export** führt – bis zu deiner Stufe. {since=0.13.0}
- **Instanz** (nur für Admins): eine Karte mit dem Zustand der Instanz – Störungen und Hinweise, Version, Laufzeit – und **Zur Instanz-Übersicht**, die [Instanz auf einen Blick](/administration#instanz-auf-einen-blick) öffnet. {since=0.13.0}
- **Einstellungsstufe**: der Schalter für deine [Stufe](#einstellungsstufen).

**Auf dem Handy** kommen zuerst die Suche und die Liste aller Abschnitte. Die Karten der Startseite öffnest du mit **Übersicht**, dem ersten Eintrag der Liste; die Stufe steht unter der Liste. Oben links führt ein einziger Pfeil zurück und sagt, wohin. {since=0.17.0}


### Vorschauen {since=0.11.6}

Was du einstellst, siehst du gleich: **Darstellung & Sprache** zeigt eine Beispielseite, **Benachrichtigungen** je Kanal eine Beispielnachricht; auch Abschnitte der Instanz zeigen Vorschauen.

### Auf dem Telefon {since=0.11.6}

Auf dem Telefon steht die Startseite untereinander, darunter alle Abschnitte nach Gruppen mit einem Punkt bei Warnungen. Ein Abschnitt öffnet sich bildschirmfüllend; **← Einstellungen** führt zurück.

## Einstellungsstufen {since=0.9.7}

Damit am Anfang nicht alles auf einmal da ist, gehört jede persönliche Einstellung zu einer von drei **Stufen**: **Einsteiger** (das Wichtigste für den Anfang – etwa Sprache, Erscheinungsbild, Name, Passwort, Passkeys, die Grundlagen von Benachrichtigungen und Erfassen), **Normal** (die meisten Einstellungen) und **Experte** (alle, auch für Entwickler und Fortgeschrittene – etwa API-Tokens, Webhooks, Block-Erweiterungen oder das Anpassen der Formatierungsleiste). Du siehst die Einstellungen bis zu deiner Stufe; höhere sind ausgeblendet.

- **Stufe wechseln:** auf der Startseite der Einstellungen unter **Einstellungsstufe**. {since=0.11.6} Die Wahl gilt für dein Konto auf allen Geräten.
- **Markierungen:** Einstellungen mit eigener Stufe tragen ein Zeichen – ein grüner Kreis für Einsteiger, eine gelbe Raute für Normal, ein rotes Dreieck für Experte (der Tooltip sagt „Stufe: …“).
- **Was fehlt:** Unter einem Abschnitt steht, wie viele Einstellungen zu höheren Stufen gehören („3 weitere Einstellungen gehören zu höheren Stufen.“); **Trotzdem zeigen** blendet sie vorübergehend ein. Abschnitte, die ganz über deiner Stufe liegen, fehlen auf der Startseite und in der Seitenleiste.
- **Die Suche findet alles:** Auch Einstellungen über deiner Stufe erscheinen in der Suche, mit ihrem Zeichen und etwa „Stufe Experte“. Öffnest du eine, sagt Flowplan „Diese Einstellung gehört zur Stufe Experte.“ und bietet **Stufe wechseln: Experte** und **Trotzdem zeigen** an.

Neue Konten beginnen mit dem Standard der Instanz – **Normal**, solange Admins nichts anderes einstellen ([Einstellungsstufe für neue Konten](/administration#instanz)); die Antwort in der [Einführung](#die-einfuehrung) kann ihn anpassen. Konten, die es schon vor den Stufen gab, stehen auf **Experte** und sehen damit alles wie bisher. Admins können die Stufe einer Person unter [Benutzer](/user-management#benutzer) setzen. Die Abschnitte der **Instanz** haben keine Stufen: Admins sehen dort immer alles.

## Symbole unten in der Seitenleiste {since=0.12.1}

Welche Symbole unten stehen, wählst du selbst: unter **Einstellungen → Darstellung & Sprache → Seitenleiste & Öffnen → Seitenleiste** {since=0.14.1} mit einem Häkchen je Symbol, oder per Rechtsklick auf ein Symbol – auf Touchscreens langes Drücken – mit **Aus Leiste ausblenden**. **Leiste anpassen …** im selben Menü führt zur Einstellung, **Alle anzeigen** holt alles zurück. Die Wahl gilt für dich auf allen Geräten.

Ausgeblendetes bleibt über die [Schnellsuche](/search-and-notifications) erreichbar. Auf dem Telefon fehlt es auch unter **Mehr**, nur **Einstellungen** bleibt dort immer. Blendest du **Einstellungen** aus, steht der Eintrag im Menü des Arbeitsbereichs oben links. Was der Arbeitsbereich für alle ausblendet (Lernen, Graph), bleibt ausgeblendet.

**App installieren:** Im Browser führt eine kleine Karte unten in der Seitenleiste zu **Einstellungen → Offline & Geräte → Apps**. Das **×** schließt sie bis zum nächsten Besuch; nach dreimal Schließen, oder mit **Hinweis „App installieren“ in der Seitenleiste** aus, bleibt sie weg. Nicht in den Apps. {since=0.16.0}

## Kürzel aus einer Taste {since=0.18.0}

Bei Spracheingabe oder nach einem Vertipper kann ein einzelner Buchstabe etwas auslösen, etwa <kbd>E</kbd> in der [Mail](/mail-client). Schalte dann in der [Übersicht der Tastenkürzel](/keyboard-shortcuts#eigene-tastenkuerzel) unter **Überall** den Schalter **Kürzel aus einer Taste** aus: Buchstaben, Ziffern und Satzzeichen allein lösen außerhalb von Textfeldern nichts mehr aus, auch nicht <kbd>G</kbd>, dann <kbd>T</kbd>. Kombinationen mit <kbd>Strg</kbd>, <kbd>⌘</kbd> oder <kbd>Alt</kbd>, die Leertaste, <kbd>Enter</kbd>, <kbd>Esc</kbd>, die Pfeiltasten und <kbd>Entf</kbd> wirken weiter. Das gilt für dich auf allen Geräten.

## Hilfe und Feedback {since=0.13.0}

Das **?** unten in der Seitenleiste öffnet das Hilfe-Menü mit **Tastenkürzel**, **Dokumentation** und **Feedback**:

- **Fehler melden** öffnet das Fehlerformular auf GitHub in einem neuen Tab, schon ausgefüllt mit Version, Browser, Betriebssystem und der Art der Seite, auf der du gerade bist (etwa „database (board view)“) – nichts Persönliches, kein Titel, keine Adresse deiner Instanz. Für das Issue brauchst du ein GitHub-Konto.
- **Idee vorschlagen** öffnet das Formular für Funktionswünsche mit der Version.
- **Im Discord fragen** führt zum Flowplan-Discord.

Darunter stehen **Impressum** und **Datenschutzerklärung**, falls die Instanz sie hat, und **Über Flowplan**. {since=0.17.0}

Auf dem Telefon stehen die drei unter **Mehr**, in der Schnellsuche (++⌘/Strg K++) als Befehle. Admins können Feedback auf ein [Formular der eigenen Instanz](#feedback-geht-an) umleiten – dann öffnen **Fehler melden** und **Idee vorschlagen** dieses Formular, vorausgefüllt, und der Discord-Eintrag entfällt – oder die Einträge ausschalten. Die Links unter **Über Flowplan** bleiben immer.

Nutzt du flowplan.org und etwas geht gerade nicht? Ob eine Störung oder Wartung läuft, zeigt die [Statusseite](https://status.flowplan.org). {since=0.9.8}

### Feedback geht an

Unter **Einstellungen → Instanz → Wartung & Hinweise** legen Admins fest, wohin **Fehler melden** und **Idee vorschlagen** führen {since=0.13.0}:

- **Flowplan-Projekt (GitHub)** (Standard): die Formulare auf GitHub und der Discord.
- **Formular dieser Instanz:** eine Formularansicht einer Datenbank, die du sehen kannst und deren Formular aktiviert ist ([Formulare](/forms)). Text- oder Auswahl-Eigenschaften namens **Version**, **Browser**, **Betriebssystem**/**OS**, **Bereich**/**Area** und **Art**/**Type** (Option „Fehler“ oder „Idee“) werden vorausgefüllt. Wer das Formular nicht ausfüllen darf – bei „Nur für Mitglieder“ alle außerhalb seines Arbeitsbereichs –, bekommt einen Hinweis statt einer Fehlerseite. Verschwindet das Formular (gelöscht, Ansicht entfernt, deaktiviert), sind die Einträge aus, und dieser Abschnitt sagt, warum.
- **Aus:** keine Feedback-Einträge; die Links unter **Über Flowplan** bleiben.

Die Einstellungsdatei enthält die Wahl, nicht das Formular.

## Funktionen ein- und ausblenden {since=0.11.0}

Brauchst du etwas nicht, blendest du es unter **Einstellungen → Funktionen** aus. Je Funktion gibt es einen Schalter: **Lernkarten**, **Whiteboards**, **Notizbücher**, **Journal**, **Dashboards**, **Workflows**, **draw.io**, **KI**, **Weitere Ansichten** (Board, Kalender, Zeitleiste, Galerie, Diagramm, Feed und Sprints – Tabelle und Liste bleiben immer), **Formulare**, **Besprechungen** und **Kommentare** – Kommentare blendet der Schalter auch aus, wo es sie schon gibt ([Kommentare ausblenden](/collaboration#kommentare-ausblenden)).

Ist **KI** aus – von dir, für den Arbeitsbereich oder für die Instanz –, verschwindet alles, was zur KI gehört: in den Einstellungen der Bereich **KI**, die KI-Teile von **Speicher & KI** (dann **Speicher**) und **API & KI-Assistenten** (dann **API**, ohne KI-Assistenten und KI-Recht der Tokens) und der **Funktionsassistent**; in der App jeder KI-Knopf und jedes KI-Menü, auch KI auf dem Gerät. {since=0.16.0}

{{screenshot:settings-features-desktop}}

### Bausteine als Karten {since=0.13.0}

Die Funktionen stehen als 25 Karten in fünf Gruppen ([Die Bausteine](/feature-assistant#die-bausteine)). Jede Karte zeigt ein Bild, einen Satz dazu und ihren Schalter. **Dokumente**, **Datenbanken** und **Aufgaben & Erinnerungen** sind **immer an** und haben keinen Schalter. Neu schaltbar sind:

- **PDF-Anmerkungen** – **Anmerken** im PDF-Betrachter und in der PDF-Seitenleiste; PDFs, die schon Anmerkungen haben, bearbeitest du weiter.
- **Kalender-Abgleich** – **Abonnieren** und **Kalender-Sync** bei Kalenderansichten. Braucht **Weitere Ansichten**.
- **Zeiterfassung** – der Eigenschaftstyp **Zeit** und **Zeiten auswerten**.
- **Veröffentlichen & öffentliche Links** – **Im Web veröffentlichen** und **Neuer Link** beim Teilen.
- **Marketplace & Erweiterungen** – Vorlagen aus dem Marketplace und **Block-Erweiterungen**.
- **E-Mail** – der Tab **Mail** ([Mail-Client](/mail-client)). {since=0.16.0}
- **Chat** – der Bereich **Chat** in der Seitenleiste mit Kanälen und Direktnachrichten ([Chat](/chat)). {since=0.14.0}
- **Anrufe** – **Anruf starten** auf Seiten, Whiteboards und in Unterhaltungen ([Anrufe](/calls)). {since=0.14.0}
- **Meetings planen** – **Meetings** in der Seitenleiste und **Meeting planen** in Kalenderansichten ([Meetings planen](/scheduled-meetings)). {since=0.14.0}
- **Gastlinks** – Links, über die Menschen ohne Konto an einem Meeting oder laufenden Anruf teilnehmen. Braucht **Meetings planen** und **Anrufe**. {since=0.14.0}
- **Terminbuchung** – deine Buchungsseite unter **Einstellungen → Arbeitsbereich → Terminbuchung** ([Terminbuchung](/appointments)). Braucht **Meetings planen**. {since=0.17.0}

Diese vier sind in jedem Arbeitsbereich aus, bis die Eigentümer sie einschalten ([Funktionen des Arbeitsbereichs](/workspace-appearance#funktionen-des-arbeitsbereichs)). {since=0.14.0}

Ausblenden löscht nichts und fragt deshalb nicht nach, auch wenn du schon etwas davon hast. {since=0.17.0} Braucht ein anderer Baustein den ausgeblendeten, geht er mit – das sagt Flowplan vorher; schaltest du einen Baustein ein, kommt mit, was er braucht.

Öffnest du eine Seite eines ausgeblendeten Bausteins – etwa ein Whiteboard über einen Link –, steht darüber **„Whiteboards“ ist für dich ausgeblendet.** mit **Einschalten**. Hat der Arbeitsbereich einen Baustein ausgeschaltet ([Funktionen des Arbeitsbereichs](/workspace-appearance#funktionen-des-arbeitsbereichs)), ist seine Karte ausgegraut und gesperrt, mit **In diesem Arbeitsbereich ausgeschaltet**.

Fährst du mit der Maus über eine Karte oder steht der Fokus darauf, spielt eine kurze Animation ohne Ton, was die Funktion tut; auf Telefon und Tablet tippst du dafür auf das Bild, ein zweites Tippen hält sie an. Mit reduzierter Bewegung (**Animationen** oder die Einstellung des Systems) und im Datensparmodus bleibt es beim Bild. Die Bilder zeigen die deutsche oder englische Oberfläche – in den anderen Sprachen die englische. {since=0.13.0}

Ausgeblendet heißt: Die Funktion fehlt in **Neue Seite**, im „/“-Menü und in der Formatierungsleiste, in der Schnellsuche, in der Seitenleiste (etwa **Lernen**), bei den Widgets der Startseite und bei **Ansicht hinzufügen**. Bei **KI** verschwinden alle Einstiege in die KI. **Vorhandenes bleibt:** Seiten, Einträge und Ansichten dieser Art – auch die von anderen – siehst und öffnest du weiter über Links, die Seitenleiste und die Suche, und an den Rechten ändert sich nichts. Die Wahl gilt für dein Konto auf allen Geräten.

**Funktionsassistent → Assistent öffnen …** stellt ein paar Fragen und schlägt eine Auswahl vor, jede Funktion mit ihrem Grund; geändert wird erst mit **Übernehmen**. Was „aus“ für dich, einen Arbeitsbereich und die Instanz heißt, steht in [Funktionen auswählen](/feature-assistant). {since=0.13.0}

Neue Konten beginnen mit der Auswahl, die Admins vorgeben ([Funktionen für neue Konten](/administration#instanz)); solange du nichts umschaltest, steht dort **Standard der Instanz**. Hast du selbst gewählt, führt **Standard** zur Vorgabe zurück. Konten, die es schon vorher gab, sehen alles.

{since=0.17.0} **Ruhiger Start:** Ohne eigene Vorgabe der Admins sehen neue Konten zuerst Dokumente, Datenbanken, Aufgaben, Whiteboards, Journal, Ordner, Kommentare, Veröffentlichen und KI. Ausgeblendet sind Notizbücher, PDF-Anmerkungen, draw.io, Lernkarten, Workflows, Dashboards, Formulare, Besprechungen, Zeiterfassung, Marketplace und Kalender-Abgleich. Einschalten kannst du sie hier, über **Weitere Funktionen …** in **Neue Seite** oder in der Schnellsuche: „Lernkarten“ findet dort **„Lernkarten“ einschalten**. Was andere mit dir teilen, öffnest und bearbeitest du auch so. Bestehende Konten behalten nach dem Update, was sie sehen.

Haben Admins eine Funktion für die ganze Instanz ausgeschaltet ([Funktionen dieser Instanz](/instance-features)), ist ihr Schalter aus und gesperrt, mit dem Hinweis **Von der Administration ausgeschaltet** – dann ist sie nicht nur ausgeblendet: Vorhandene Seiten dieser Art öffnen sich nur zum Lesen. Deine eigene Auswahl bleibt erhalten und gilt wieder, sobald die Funktion eingeschaltet ist.
