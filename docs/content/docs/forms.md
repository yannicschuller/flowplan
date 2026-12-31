---
keywords: Formular, Umfrage, Fragebogen, Typeform, Google Forms, öffentlich
---

# Formulare

Eine Formularansicht sammelt Antworten direkt als Einträge in der Datenbank – von Mitgliedern oder, wenn freigegeben, von jeder Person mit dem Link.

## Formular gestalten

{{screenshot:database-form-desktop}}

::: steps

1. In der Datenbank eine Ansicht vom Typ **Formular** anlegen.
2. **Formular gestalten** öffnet den Editor:
   - Titel, Beschreibung und Beschriftung des Absenden-Knopfs,
   - Fragen: Reihenfolge, ausblenden, **Pflichtfeld**, Hilfetext je Frage,
   - Frageart: kurzer oder **langer Text**, **Auswahlknöpfe** statt Liste, **Lineare Skala 1–10** für Zahlen; langer Text mit **Formatierung und Bilder** (siehe [Langer Text mit Formatierung und Bildern](#langer-text-mit-formatierung-und-bildern)),
   - **Feste Vorschläge eingeben** und **Frühere Antworten vorschlagen** bei kurzen Textfragen (siehe [Feste Vorschlagslisten](#feste-vorschlagslisten) und [Frühere Antworten als Vorschläge](#fruehere-antworten-als-vorschlaege)),
   - **Nur zeigen, wenn …** je Frage (siehe [Bedingungen und Seiten](#bedingungen-und-seiten)),
   - **Textblock davor**, **Textblock am Ende** und **Neue Seite ab hier** für Erklärungen und mehrere Seiten,
   - **Titel nach dem Absenden** und **Bestätigungstext**,
   - was **nach dem Absenden** passiert (siehe [Einstellungen](#einstellungen)).
3. **Formular speichern**.

:::

Pflichtfelder und Eingabetypen prüft Flowplan im Browser und auf dem Server. {since=0.16.0} Zahlenfragen nehmen Dezimalkomma und -punkt, unabhängig von der Sprache des Browsers („199,99“ bleibt 199,99, siehe [Zahlen eingeben](/database-properties#eigenschaften)); was keine Zahl ist, wird markiert und nicht abgeschickt. Dateien-Eigenschaften erlauben Uploads im Formular. Eine ganz leere Antwort nimmt Flowplan nicht an, auch wenn keine Frage Pflicht ist; ein Formular, das nur Kontrollkästchen zeigt, geht auch ohne Häkchen {since=0.16.1}.

**Formatierte Beschreibungen** {since=0.9.8}: Die Beschreibung des Formulars und die Hilfetexte der Fragen sind kleine Editoren. Markierter Text bekommt über eine kleine Leiste **fett**, *kursiv*, unterstrichen, durchgestrichen, `Code`, einen Link (http, https oder mailto) oder eine Textfarbe; ++⌘ B++, ++⌘ I++, ++⌘ U++, ++⌘ ⇧ X++, ++⌘ E++ und ++⌘ K++ gehen auch. <kbd>Enter</kbd> beginnt eine neue Zeile. So erscheint es im Formular in Flowplan und im veröffentlichten Formular; bisherige Beschreibungen bleiben, wie sie sind.

### Langer Text mit Formatierung und Bildern {since=0.16.0}

Eine Frage mit langem Text kann formatierten Text und Bilder aufnehmen, wie das Dokument eines Eintrags. Schalte dazu in **Formular gestalten** bei der Frage **Formatierung und Bilder** ein; neue Fragen mit langem Text haben es an, bestehende Formulare behalten ihr einfaches Textfeld, bis du es einschaltest.

- Das Feld bekommt eine kleine Leiste: **fett**, *kursiv*, Aufzählung und nummerierte Liste, ein Link (http, https oder mailto) und `Code`; ++⌘ B++, ++⌘ I++, ++⌘ E++ und ++⌘ K++ gehen auch, und `- ` oder `1. ` am Zeilenanfang beginnt eine Liste. Das geht mit der Tastatur, auf dem Handy, in öffentlichen und anonymen Formularen und im [Kundenportal](#kundenportal).
- **Bilder** (PNG, JPEG, GIF oder WebP) kommen über **Bild einfügen**, aus der Zwischenablage oder per Ziehen dazu: bis zu 10 je Antwort, je höchstens 10 MB. Für sie gelten die Regeln der [Datei-Uploads](#formular-teilen) – die 25 MB je Antwort, die Speichergrenzen und in anonymen Formularen das Tagesbudget und der [Schutz vor Spam](#schutz-vor-spam) – und sie werden Dateien der Datenbank.
- **Antwort speichern in**: **Dokument des Eintrags** zeigt die Antwort mit Listen und Bildern als Blöcke; die Eigenschaft der Frage bleibt dann leer. **Eigenschaft** behält fett, kursiv, Code und Links in der Texteigenschaft; Listenpunkte werden Zeilen, Bilder Links zu ihren Dateien. Der Titel nimmt nur reinen Text auf.
- Flowplan bereinigt jede Antwort auf dem Server: nur diese Formate, nur sichere Links und nur die Bilder, die mit der Antwort hochgeladen wurden. Ein [Entwurf](#spaeter-weitermachen) behält den Text, aber nicht die Bilder; füge sie vor dem Absenden wieder ein.
- Umfragen behalten ihre einfachen Fragen mit langem Text.

### Bedingungen und Seiten

Jede Frage, jeder Textblock und jeder Seitenumbruch kann **Nur zeigen, wenn …** eine frühere Antwort passt – etwa „Art **ist** Fehler“, „Themen **enthält** Abrechnung“, „Betreff **enthält den Text** Rechnung“, „Wichtigkeit **ist größer als** 7“ oder „E-Mail **ist beantwortet**“. Ein ausgeblendeter Seitenumbruch blendet die ganze Seite aus.

- Ausgeblendete Fragen sind nicht Pflicht, und ihre Antworten werden nicht gespeichert – auch nicht, wenn sie trotzdem mitgeschickt werden. Der Server prüft dieselben Regeln wie der Browser.
- Hängt eine Frage an einer ausgeblendeten Frage, bleibt sie ebenfalls ausgeblendet.
- Bei mehreren Seiten zeigt ein **Fortschrittsbalken** den Stand (abschaltbar); **Zurück** und **Weiter** wechseln die Seite, Pflichtfragen werden je Seite geprüft.

### Einstellungen

Unter **Nach dem Absenden**, **Bestätigung per E-Mail** und **Team benachrichtigen** – im Formular-Editor wie in den Einstellungen einer Umfrage:

- **Danach weiterleiten zu**: eine Adresse mit `https://`, zu der die Dankeschön-Seite nach einigen Sekunden (0–60, Standard 3) weiterleitet. **Hier bleiben** hält das an. Mit [Kundenportal](#kundenportal) geht es nicht von selbst weiter: Die Adresse steht dort als Knopf. {since=0.17.2}
- **Platzhalter**: `{Name der Frage}` setzt die Antwort auf diese Frage ein – im Titel und Text nach dem Absenden, in der Weiterleitung (dort nur nach dem Domainnamen, z. B. `https://example.com/danke?name={Name}`) und in der E-Mail. Unbekannte Namen bleiben stehen; Personen, Relationen und Dateien werden nicht eingesetzt.
- **Bestätigung per E-Mail an die Antwortenden**: Betreff und Text sind frei wählbar. Die E-Mail enthält den Text und die beantworteten Fragen als Liste – ohne ausgeblendete und interne Eigenschaften – und, mit [Kundenportal](#kundenportal), den Link zur Anfrage (dann kommt nur diese eine E-Mail). Sie geht an die erste beantwortete E-Mail-Frage; in Formularen, die nicht anonym sind, sonst an die Adresse des angemeldeten Kontos. Anonyme Formulare schreiben nur, wenn die Person ihre Adresse selbst eingibt. Voraussetzung ist eingerichtetes E-Mail ([Konfiguration](/configuration)); je Adresse gehen höchstens 5 E-Mails pro Stunde, je Absender 10 und je Formular 300.
- **Team benachrichtigen**: Die gewählten Mitglieder bekommen bei jeder neuen Antwort eine Benachrichtigung der Art „Gastkommentare und Gasteinträge“ – sofern sie den Eintrag sehen dürfen.

### Feste Vorschlagslisten {since=0.11.0}

Soll eine kurze Textfrage feste Antworten anbieten – Orte, Abteilungen, Artikel –, gib sie unter **Formular gestalten** bei der Frage mit **Feste Vorschläge eingeben** ein, **einer pro Zeile**. Beim Tippen erscheinen ab dem ersten Buchstaben die passenden Einträge unter dem Feld: zuerst die, die mit dem Getippten beginnen, dann die, die es enthalten, jeweils in deiner Reihenfolge. In einem leeren Feld zeigt <kbd>↓</kbd> die Liste von vorn. Die Antwort bleibt frei – wer etwas anderes braucht, tippt es einfach ein.

- Die Liste funktioniert in **jedem** Formular, auch in öffentlichen und anonymen: Sie enthält nur, was du selbst eingegeben hast, keine Antworten anderer.
- Leerzeichen am Anfang und Ende und leere Zeilen fallen weg, doppelte Einträge (auch in anderer Groß- und Kleinschreibung) zählen einmal.
- Höchstens 200 Vorschläge pro Frage, jeder höchstens 200 Zeichen lang. Unter dem Feld steht, wie viele es sind; bei zu vielen oder zu langen lässt sich das Formular nicht speichern.
- Das veröffentlichte Formular bekommt nur die Listen der Fragen, die es stellt – nicht die von ausgeblendeten Fragen.

Sind bei derselben Frage auch [frühere Antworten](#fruehere-antworten-als-vorschlaege) eingeschaltet, kommen die festen Vorschläge zuerst, frühere Antworten danach, ohne doppelte Einträge.

### Frühere Antworten als Vorschläge {since=0.11.0}

Bei Fragen, auf die immer wieder dieselben Antworten kommen – eine Einkaufs- oder Bestellliste, ein Raum, ein Projekt –, schlägt Flowplan beim Tippen frühere Antworten vor. Schalte dafür bei einer kurzen Textfrage unter **Formular gestalten** **Frühere Antworten vorschlagen** ein und wähle, woher sie kommen:

- **Nur eigene Antworten**: nur Werte aus Einträgen, die die antwortende Person selbst angelegt hat.
- **Alle Antworten**: Werte aus allen Einträgen, die die antwortende Person sehen darf.

Ab zwei Buchstaben erscheinen unter dem Feld bis zu acht verschiedene Werte – zuerst die, die mit dem Getippten beginnen, dann die, die es enthalten, häufige und neue zuerst. <kbd>↑</kbd> und <kbd>↓</kbd> wählen, <kbd>Enter</kbd> oder Antippen übernimmt, <kbd>Esc</kbd> schließt die Liste.

Datenschutz geht vor:

- Vorschläge vom Server gibt es nur in Formularen **Nur für Mitglieder** ohne **Anonyme Antworten** – sonst könnte jede Person mit dem Link fremde Antworten lesen. In anderen Formularen lässt sich der Schalter nicht einschalten; der Grund steht gleich daneben, zusammen mit **Auf „Nur für Mitglieder“ umstellen**. Der Knopf macht das Formular zu einem für Mitglieder und schaltet anonyme Antworten aus (wie die beiden Schalter unter **Formular teilen**), danach lässt sich der Schalter einschalten. Soll das Formular öffentlich bleiben, nimm eine [feste Vorschlagsliste](#feste-vorschlagslisten).
- Sie kommen nur aus Einträgen, die die antwortende Person lesen darf, mit allen Berechtigungen: der Freigabe der Datenbank, privaten Einträgen und Eigenschaften mit Leseregel. Wer das Formular senden, die Datenbank aber nicht lesen darf, bekommt keine Vorschläge.
- Übertragen werden nur die Werte der gefragten Frage, nichts sonst aus den Einträgen; sehr lange Werte werden nicht vorgeschlagen.

In anonymen und öffentlichen Formularen kann der Browser trotzdem anbieten, was **auf diesem Gerät** schon eingegeben wurde (sein eigener Formularverlauf, wenn er im Browser eingeschaltet ist). Flowplan speichert dafür nichts.

### Später weitermachen

In Formularen und Umfragen, die nicht anonym sind, speichert **Speichern und später weitermachen** die bisherigen Antworten als Entwurf für dich (ohne Dateien und ohne die Bilder [formatierter Antworten](#langer-text-mit-formatierung-und-bildern)). Öffnest du den Link wieder, geht es auf derselben Seite weiter; nach dem Absenden ist der Entwurf weg. Entwürfe, die ein halbes Jahr nicht geändert wurden, werden gelöscht.

## Formular teilen

Unter **Formular teilen** das Formular einschalten und den Link kopieren.

{{screenshot:form-public-desktop}}

**QR-Code** daneben zeigt den Link als QR-Code – als SVG oder PNG zum Herunterladen oder mit **Drucken** auf einem Blatt mit Titel und Link, etwa zum Aushängen. {since=0.11.1}

- **Nur Mitglieder**: Antworten erfordern eine Anmeldung; die Antwort trägt den Namen der Person. Wer den Link ohne Anmeldung öffnet, bekommt **Anmelden**: Es führt zur Anmeldeseite mit allen Wegen der Instanz – Passwort, Passkey, Verzeichnis (LDAP) oder Single Sign-on – und danach zurück zum Formular. {since=0.11.1}
- **Anonym**: Jede Person mit dem Link kann antworten, ohne Konto und ohne Namen. Dateien aus anonymen Antworten zählen gegen ein Tagesbudget: 200 MB je Formular und `FLOWPLAN_ANONYMOUS_UPLOAD_MB` für die ganze Instanz ([Konfiguration](/configuration)). Wie anonyme Formulare vor Spam geschützt sind, steht unten.

Unter öffentlichen Formularen (nicht **Nur Mitglieder**) steht der Link **Inhalt melden**, etwa für Formulare, die Passwörter abfragen. Schließt die Administration ein Formular nach einer Meldung, wird es ausgeschaltet und du bekommst eine Begründung ([Meldungen zu öffentlichen Inhalten](/content-reports)). {since=0.12.4}

### Schutz vor Spam {since=0.13.0}

Anonyme Formulare kann jede Person mit dem Link ausfüllen – auch Programme, die massenhaft Antworten schicken. Flowplan schützt sie deshalb ohne Captcha, ohne Cookies und ohne Dienste Dritter:

- **Rechenaufgabe**: Beim Öffnen holt die Seite eine kleine Aufgabe vom Server, die der Browser unbemerkt löst, während die Person das Formular ausfüllt (auf einem Handy etwa eine halbe Sekunde). Ohne gelöste Aufgabe nimmt Flowplan keine Antwort an; jede Aufgabe gilt zehn Minuten und nur für eine Antwort. Wer das Formular per Skript oder API beantworten will, muss sie ebenfalls lösen.
- **Verstecktes Feld**: Ein Feld, das Menschen nie sehen. Füllt ein Programm es aus, wird die Antwort verworfen – mit der normalen Dankeseite.
- **Mindestzeit**: Antworten, die weniger als drei Sekunden nach dem Öffnen eintreffen, werden abgewiesen („Bitte warte einen Moment und sende noch einmal“). Das Formular wartet diese Zeit selbst ab; nur Programme bekommen die Meldung.
- **Limits**: Je Formular höchstens **5 Antworten pro Person in 10 Minuten** und **200 Antworten pro Stunde** insgesamt (Formulare mit Anmeldung: 1000). Die Person wird an einem Schlüssel aus ihrer Adresse erkannt; die Adresse selbst speichert Flowplan nicht, den Schlüssel nur zehn Minuten.

Unter **Formular teilen** stellst du bei anonymen Formularen unter **Schutz vor Spam** beide Limits ein (pro Person 1–100, pro Stunde 1–1000) und siehst die **blockierten Antworten** der letzten sieben Tage, aufgeteilt nach Grund: Sicherheitsprüfung nicht bestanden, verstecktes Feld, zu schnell und Limit erreicht. Formulare **Nur für Mitglieder** sind davon nicht betroffen.

Personen- und Relationsfragen gibt es nur in Formularen für Mitglieder, weil sie Mitglieder und Einträge sichtbar machen würden.

> [!NOTE]
> Kopierte oder importierte Formulare starten ausgeschaltet und nur für Mitglieder. In der Demo lassen sich Formulare gestalten, aber nicht öffentlich schalten, und Bestätigungen per E-Mail lassen sich nicht einschalten.

## Antworten

Jede Antwort ist ein normaler Eintrag: Er erscheint in allen Ansichten und lässt sich filtern, zuweisen und kommentieren.

## Umfragen

Ein Formular wird mit **Als Umfrage gestalten** zur Umfrage – oder du legst eine neue Seite aus der Vorlage **Umfrage** an. Der Builder hat fünf Reiter: **Fragen**, **Vorschau**, **Einstellungen**, **Teilen** und **Ergebnisse**.

Links steht der Ablauf mit nummerierten Fragen, Textblöcken und Seitenumbrüchen, rechts bearbeitest du das gewählte Element. **Frage hinzufügen** zeigt die Fragetypen nach Auswahl, Bewertung sowie Text und Angaben geordnet. Alles wird **automatisch gespeichert**, kurz nachdem du aufhörst zu tippen – der Punkt oben rechts zeigt den Stand. {since=0.17.2} Eine neue Frage wird erst gespeichert, wenn sie Text und Antworten hat, der Rest schon vorher; vor dem Schließen fragt Flowplan nach. Fehlt einer gespeicherten Frage etwas oder einer Weiterleitung das `https://`, wartet das Speichern und nennt den Grund.

### Fragetypen

Umfragen kennen {{facts.questionTypes}} Fragetypen:

- **Text**: kurze Antwort, langer Text, E-Mail, Telefon, Website, Zahl, Datum, Uhrzeit
- **Auswahl**: Einfachauswahl, Mehrfachauswahl, Dropdown, Ja / Nein – wahlweise mit „Andere“ samt Textfeld, zufälliger Reihenfolge und Mindest- oder Höchstzahl
- **Bewertung**: Sterne (3 bis 10), Weiterempfehlung (NPS, 0–10), Skala mit Beschriftung an beiden Enden, Schieberegler
- **Matrix (Likert)**: mehrere Aussagen mit denselben Antworten
- **Rangfolge**: Einträge in eine Reihenfolge bringen
- **Datei-Upload**
- Außerdem **Textblöcke** für Erklärungen und **Seitenumbrüche** für mehrere Seiten.

Mehrere Zeilen in ein Antwortfeld einfügen legt mehrere Antworten auf einmal an.

### Bedingungen

Jede Frage, jeder Textblock und jeder Seitenumbruch kann **Nur zeigen, wenn …** eine frühere Antwort passt – mit denselben Vergleichen wie in [Formularen](#bedingungen-und-seiten). Beispiel: „Was sollten wir besser machen?“ erscheint nur bei einer Weiterempfehlung bis 6. Ausgeblendete Fragen sind nicht Pflicht, und ihre Antworten werden nicht gespeichert.

### Umfrage-Einstellungen

- Begrüßungsseite, Fortschrittsbalken bei mehreren Seiten, Dankeschön-Text mit Platzhaltern
- Weiterleitung, Bestätigung per E-Mail und Team-Benachrichtigung wie bei [Formularen](#einstellungen)
- **Schließt am** und **Höchstens so viele Antworten** – danach nimmt die Umfrage nichts mehr an
- **Nur eine Antwort pro Person** – angemeldete Personen über ihr Konto, anonyme über ihre Verbindung
- eine Akzentfarbe
- **Wieder als Formular** {since=0.17.0}: Fragen und Antworten bleiben; Bedingungen, Seiten und Enddatum sind wieder da, wenn du erneut eine Umfrage daraus machst

### Teilen und Auswerten

**Teilen** öffnet die Umfrage. Sie kann öffentlich sein, also für jede Person mit dem Link, und anonym, also ohne Anmeldung und ohne Namen.

Jede Antwort ist ein Eintrag in der Datenbank. Jede Frage ist eine Eigenschaft, eine Matrix eine Eigenschaft je Zeile. So kannst du Antworten filtern, sortieren, als CSV exportieren und mit Automationen weiterverarbeiten.

**Ergebnisse** zeigt:
- die Zahl der Antworten pro Tag,
- je Frage Anzahl und Anteil jeder Antwort,
- Durchschnitt, Minimum und Maximum,
- den NPS-Wert mit Promotoren, Passiven und Kritikern,
- Matrix-Tabellen, durchschnittliche Plätze der Rangfolge (Optionen, die noch niemand eingeordnet hat, stehen mit „–“ am Ende) und die neuesten Textantworten.

> [!NOTE]
> Benennst du eine Frage um, behält sie ihre Antworten. Wechselst du den Typ so, dass sich die gespeicherte Art ändert (z. B. von Text zu Zahl), entsteht eine neue Eigenschaft – die bisherigen Antworten bleiben in der alten.

## Kundenportal

Mit dem Kundenportal wird ein Formular zum Service-Desk: Wer es absendet, kann seine Anfrage danach verfolgen.

::: steps

1. Unter **Formular teilen** das **Kundenportal** einschalten.
2. Auswählen, welche Eigenschaften im Portal sichtbar sind – etwa **Status** oder ein Fälligkeitsdatum. Eine Auswahl-Eigenschaft namens „Status“ ist beim Einschalten schon vorgewählt. Personen, Relationen und Dateien bleiben immer intern.

:::

Nach dem Absenden sieht die Person einen privaten Link zu ihrer Anfrage. Hat sie eine E-Mail-Frage beantwortet und ist E-Mail eingerichtet, kommt der Link auch per E-Mail – in ihrer Sprache; mit eingeschalteter Bestätigung per E-Mail steht er in dieser einen E-Mail. Auf der Seite stehen der Stand, ihre Angaben und eine Unterhaltung mit dem Team.

Das Team antwortet im Eintrag unter **Kundenanfrage**. Antworten gehen per E-Mail an die Person; schreibt sie zurück, bekommen die Personen im Eintrag, alle, die schon geantwortet haben, und wer die Datenbank angelegt hat, eine Benachrichtigung. **Kundenlink kopieren** gibt den Link weiter, wenn keine E-Mail-Adresse vorliegt.

> [!NOTE]
> Der Link ist der Schlüssel: Wer ihn hat, sieht die Anfrage und kann antworten. Schaltest du das Kundenportal oder das Formular aus, funktionieren alle Links nicht mehr; eingeschaltet gehen sie wieder.

## Formularantworten weiterverarbeiten

Der Workflow-Auslöser **Formularantwort** startet einen [Workflow](/workflows) für jede Antwort – etwa mit der Vorlage **Formular → KI-Kategorie → Zuweisung**: die KI ordnet die Antwort einer Kategorie zu, die zuständige Person wird eingetragen und benachrichtigt.
