---
keywords: Kommentare, gemeinsam, Live, Echtzeit, Erwähnung, Vorschläge, Kommentare ausblenden, Kommentare ausschalten, Kommentare deaktivieren, Kommentarleiste entfernen
---

# Zusammenarbeit und Kommentare

Mehrere Personen schreiben gleichzeitig in derselben Seite, ohne sich zu überschreiben. Kommentare, Erwähnungen und der Posteingang halten Gespräche beim Inhalt.

**Mehr zum Thema:** [Chat](/chat) · [Anrufe](/calls) · [Im Anruf: Effekte und Datenschutz](/call-effects-and-privacy) · [Meetings planen](/scheduled-meetings) {since=0.14.0}

## Gleichzeitig bearbeiten

- Dokumente und Eintragsinhalte werden über Yjs (CRDT) zusammengeführt: Jede Änderung bleibt erhalten, auch wenn zwei Personen im selben Absatz tippen.
- Änderungen erscheinen bei den anderen nach Sekundenbruchteilen: Der Server schiebt jede gespeicherte Änderung sofort an alle, die dasselbe Dokument offen haben (Server-Sent Events). Übertragen wird nur das Geänderte, nicht das ganze Dokument.
- **Farbige Cursor und Auswahlen** mit Namen zeigen, wo andere gerade schreiben; Bewegungen kommen ebenfalls sofort an.
- Auch **Seitenleiste, offene Datenbanken und Posteingang** bleiben aktuell, ohne neu zu laden: Legt jemand eine Seite an, benennt sie um, ändert einen Eintrag in der Datenbank, die du offen hast, oder erwähnt dich, siehst du das nach wenigen Sekunden. Der Server meldet nur, *dass* sich etwas geändert hat – nie Titel oder Seiten, die du nicht sehen darfst; dein Browser holt dann das Geänderte mit deinen Rechten. Mehrere Tabs teilen sich dafür eine Verbindung. Ohne diese Verbindung (etwa hinter einem Proxy, der Server-Sent Events puffert) gleicht Flowplan wie bisher alle 10 Sekunden ab. {since=0.11.0}
- Ohne Verbindung arbeitest du weiter; die Änderungen werden abgeglichen, sobald das Netz zurück ist.
- Datenbank-Änderungen werden auf Versionskonflikte geprüft: Hat jemand denselben Eintrag inzwischen geändert, wird deine Änderung nicht stillschweigend darübergeschrieben, sondern abgelehnt, und du siehst den neuen Stand.
- Gäste mit Bearbeitungslink arbeiten ebenfalls live mit und sehen die Cursor der Mitglieder; Mitglieder sehen die Gäste als „Gast · <Linkname>“. Kommentare von Gästen sind nur über [Freigabelinks](/sharing#links-mit-eigenen-berechtigungen) zu sehen, nicht auf einer im Web veröffentlichten Seite. {since=0.11.5}
- Auf Whiteboards gibt es zusätzlich [Live-Cursor](/whiteboard-collaboration#gemeinsam-arbeiten) wie in Miro.

## Änderungen vorschlagen

Der Stift-Knopf **Vorschlagen** in der Werkzeugleiste schaltet den Vorschlagsmodus ein. Dann ändert Tippen den Text nicht direkt:

- **Eingefügter Text** erscheint grün unterstrichen, **gelöschter Text** bleibt rot durchgestrichen stehen. Überschreiben einer Markierung erzeugt beides.
- Wer den eigenen Vorschlag wieder löscht, entfernt ihn ganz.
- Über dem Text zeigt eine Leiste die Zahl der offenen Vorschläge. Aufgeklappt listet sie jeden mit Person und Text; ein Klick springt zur Stelle. **✓** nimmt einen Vorschlag an (Einfügung bleibt, Gelöschtes verschwindet), **✗** lehnt ihn ab. **Alle annehmen** und **Alle ablehnen** erledigen alles auf einmal.
- Vorschläge sind Teil des Dokuments: Sie erscheinen bei allen sofort und bleiben gespeichert, bis jemand sie annimmt oder ablehnt. Annehmen und ablehnen kann jeder, der die Seite bearbeiten darf.
- Formatierungen, Absatzwechsel und verschobene Blöcke werden auch im Vorschlagsmodus direkt übernommen; Änderungen anderer Personen werden nie zu deinen Vorschlägen.
- Auch in **Codeblöcken** werden Änderungen als Vorschläge markiert. Wird ein Absatz oder Listenpunkt durch Annehmen oder Ablehnen ganz leer (ein vorgeschlagener neuer Absatz abgelehnt, ein ganz gelöschter angenommen), verschwindet er mit.
- **Vorschläge der KI:** In [KI fragen](/ask-ai) setzt **Als Änderungsvorschlag einfügen** die Antwort genauso als Vorschläge in die Seite – mit deinem Namen und „(KI)“.

## Reaktionen

- **Kommentare**: Unter jedem Seiten- und Eintragskommentar fügt das Smiley eine Reaktion hinzu (👍 ❤️ 🎉 😄 👀 ✅ 🙏 🔥). Ein Klick auf eine vorhandene Reaktion schließt sich an oder nimmt die eigene zurück; der Tooltip zeigt, wer reagiert hat. Reagieren kann jeder, der die Seite sehen darf.
- **Absätze und Überschriften**: Text markieren oder mit der rechten Maustaste in den Text klicken öffnet das Textmenü. Oben stehen die Reaktionen für den Absatz, darunter Formatierung (fett, kursiv, unterstrichen, durchgestrichen, markieren, Code, Link), **Kommentieren** und **Kopieren**, in Aufgaben auch **Fälligkeit**. Beim Rechtsklick stehen **Ausschneiden**, **Kopieren** und **Einfügen** als kleine Symbole darin. {since=0.15.0} Die Reaktionen stehen als kleine Pillen am Block, werden im Dokument gespeichert und erscheinen bei allen sofort; ein Klick auf die eigene nimmt sie zurück. Das geht für alle, die die Seite bearbeiten dürfen. Mit <kbd>Umschalt</kbd> + Rechtsklick kommt das Menü des Browsers. Ein zweiter Rechtsklick auf dieselbe Stelle öffnet es ebenfalls, mit den Rechtschreibvorschlägen des Browsers für ein falsch geschriebenes Wort. {since=0.17.0}
- Textkommentare haben ihre eigenen Reaktionen im Thread.

## Seiten folgen

**Benachrichtigen → Bei Änderungen** oder **Aus** im Menü `⋯` einer Seite (auf dem Telefon **Folgen** oben im Menü) schaltet **Folgen** ein oder aus. {since=0.15.1} Wer einer Seite folgt, bekommt eine Benachrichtigung, sobald jemand anderes sie ändert – eine pro Seite, bis du sie wieder angesehen hast – und bei jedem neuen Kommentar darauf (bei einer Datenbank: auch zu ihren Einträgen). Mit E-Mail-Versand landet sie in der E-Mail-Zusammenfassung. Wer eine Seite anlegt, folgt ihr automatisch. Unter **Einstellungen → Benachrichtigungen** lässt sich die Art „Änderungen an Seiten, denen du folgst“ für Posteingang, Push und E-Mail einzeln abschalten.

## Wer hat die Seite gesehen?

Die Gesichter neben **Teilen** zeigen, wer die Seite geöffnet hat und wann. Ein Haken bedeutet, dass die Person den neuesten Stand gesehen hat; „älter“, dass sich die Seite seitdem geändert hat. Angezeigt werden nur Personen, die die Seite noch sehen dürfen.

## Änderungen seit deinem letzten Besuch

Hat jemand anderes eine Seite geändert, seit du sie zuletzt geöffnet hast, erscheint oben ein Hinweis mit den Namen. Bei Dokumenten zeigt **Änderungen zeigen** die Textänderungen seit deinem letzten Besuch (eingefügt und gelöscht, wie im Versionsverlauf). Bei Datenbanken nennt der Hinweis die Zahl der bearbeiteten Einträge.

Die Startseite listet unter **Zuletzt angesehen** die Seiten, die du zuletzt geöffnet hast; die [Schnellsuche](/search-and-notifications#reihenfolge-pfad-und-zuletzt-angesehen) zeigt ohne Suchtext auch Einträge, nach Tagen gruppiert.

## Seitenkommentare

**Kommentare** im Menü `⋯` der Seite öffnet die Kommentare der Seite. Das Sprechblasen-Symbol in der Kopfzeile steht, solange es offene Kommentare gibt oder die Leiste offen ist. In breiten Fenstern mit der Leiste rechts öffnet es zuerst **Diskussionen**: die letzten offenen Kommentare und **Alle anzeigen**, das die Leiste **Kommentare** öffnet; auf dem Telefon und mit Kommentaren über dem Text öffnet es die Kommentare direkt. {since=0.15.1} Der Trichter in der Leiste filtert nach **Art** (Seite, Textstellen), **Status** und **Person**; Kommentare an Datenbankeinträgen stehen unter dem Eintrag. Mit **Einstellungen → Darstellung & Sprache → Editor → Seitenkommentare → Über dem Text** {since=0.16.0} stehen die Seitenkommentare unter den Eigenschaften, auch bei als Seite geöffneten Einträgen. Mehr als drei offene Kommentare erscheinen als eine Zeile zum Aufklappen. Textkommentare bleiben am Rand. **Alle Kommentare und Filter** zeigt alle Diskussionen, auch erledigte. Im Feld über dem Text sendet ++Enter++, ++⇧ Enter++ beginnt eine neue Zeile und **Aa** blendet die Formatierung ein. Eine Seite ohne Kommentare bietet **Kommentar hinzufügen** neben **Cover hinzufügen**. Im Kommentarfeld rechts sendet ++⌘ Enter++. Seiten- und Eintragskommentare schreibst du wie Textkommentare: formatiert (Listen, Links, Zitate, Code), mit `@` für Personen und Seiten, mit [Anhängen und Linkvorschauen](#anhaenge-seiten-und-links-in-kommentaren). Ein Klick ins Feld öffnet die Werkzeugleiste. Über die API geht weiterhin reiner Text; dort erwähnt `@` mit dem vollen Namen oder der E-Mail-Adresse eines Mitglieds – etwa `@Anna Berg` – die Person. Eine erwähnte Person bekommt eine Benachrichtigung, sofern sie die Seite und den Eintrag sehen darf.

Deine eigenen Seiten- und Eintragskommentare kannst du nachträglich ändern oder löschen {since=0.11.4}: **Kommentar bearbeiten** im Menü `⋯` des Kommentars öffnet ihn im Editor, wo du Text, Erwähnungen und Anhänge änderst; **Änderung speichern** übernimmt sie, und der Kommentar zeigt danach „bearbeitet“. Hat jemand den Kommentar inzwischen geändert (etwa du selbst in einem anderen Tab), bleibt dein Entwurf erhalten. Wen du beim Bearbeiten neu erwähnst, bekommt eine Benachrichtigung, sonst niemand. **Kommentar löschen** entfernt den Kommentar nach einer Rückfrage samt Reaktionen. Entfernte Anhänge und die eines gelöschten Kommentars kommen in den Papierkorb der Dateien, sofern sie nirgends sonst verwendet werden. Kommentare anderer Personen und von Gästen kann niemand ändern oder löschen, auch Bearbeiter und Admins nicht – mit einer Ausnahme in Datenbanken mit festen Kommentaren (siehe unten).

### Kommentare nach dem Absenden nicht mehr änderbar {since=0.14.3}

Für Tickets, Freigaben oder Protokolle lässt sich eine Datenbank so einstellen, dass Kommentare zu ihren Einträgen bleiben, wie sie gesendet wurden: Im Menü `⋯` der Datenbank schaltet **Kommentare nach dem Absenden nicht mehr änderbar** das ein oder aus. Das dürfen alle, die die Einstellungen der Datenbank ändern dürfen; standardmäßig ist es aus.

- Niemand bearbeitet oder löscht diese Kommentare, auch ihre Verfasser nicht. Statt Stift und Papierkorb steht ein Schloss; sein Hinweis erklärt, dass eine Korrektur ein neuer Kommentar ist. Neue Kommentare, Reaktionen und **Als erledigt markieren** gehen weiter.
- API, App und eine offline begonnene Änderung, die erst nach dem Einschalten ankommt, werden mit derselben Meldung abgelehnt.
- Eigentümer des Arbeitsbereichs können einen solchen Kommentar trotzdem entfernen, etwa aus rechtlichen Gründen: **Kommentar entfernen** im Menü `⋯` fragt nach, dann verschwinden Text, Anhänge und Reaktionen. An seiner Stelle steht „Kommentar entfernt von <Name>“, und das Protokoll der Instanz vermerkt, wer welchen Kommentar von wem entfernt hat – ohne seinen Text.
- Einschalten legt auch die vorhandenen Kommentare der Einträge fest; frühere Änderungen bleiben, wie sie sind – was schon „bearbeitet“ war, bleibt es.
- Fest bleibt fest: Ausschalten gibt diese Kommentare nicht wieder frei, und sie bleiben es auch, wenn der Eintrag in eine andere Datenbank wandert, zur Seite wird oder aus dem Papierkorb zurückkommt. Nur danach geschriebene Kommentare lassen sich wieder ändern.
- Kommentare zur Datenbank selbst und [Textkommentare](#textkommentare) im Inhalt eines Eintrags sind nicht betroffen – sie hängen an Text, der sich weiter ändern lässt.

### Intern oder Antwort an Anfragende {since=0.14.3}

Kam ein Eintrag per [E-Mail-Eingang mit Antworten an Anfragende](/inbound-email#antworten-an-anfragende), wählst du über dem Kommentarfeld **Intern** (Standard, bleibt im Team) oder **Antwort an Anfragende**: Dann geht nur dieser Kommentar per E-Mail an die anfragende Person. Ihre Antwort erscheint als Kommentar „Extern · per E-Mail“. Beide lassen sich nicht mehr ändern.

## Textkommentare

Unter einem Dokument und im Inhalt eines Datenbankeintrags öffnet **Textkommentare (n)** das Kommentarfeld mit allen Threads und dem Filter **Anzeigen** – solange es offene Textkommentare gibt; erledigte stehen in den Seitenkommentaren unter **Erledigt**. {since=0.16.0} Zum Kommentieren markierst du Text oder einen Block und nimmst die Sprechblase in der Werkzeugleiste oder im Textmenü, ++⌘/Strg ⌥/Alt M++ oder **Neu** im Feld; ohne Markierung erinnert dich Flowplan daran. Das X oder **Textkommentare** schließt das Feld. {since=0.9.8}

- Der kommentierte Text wird markiert; Klick darauf öffnet den Thread.
- Antworten, Emoji-Reaktionen, **Erledigen** und **Wieder öffnen**.
- Beiträge können formatiert sein (Listen, Links, Zitate, Code); `@` sucht Personen und Seiten.
- Eigene Beiträge lassen sich bearbeiten und löschen. Wer beim Bearbeiten neu erwähnt wird, bekommt eine Benachrichtigung; bereits Erwähnte nicht noch einmal.
- Wird der Text später gelöscht, bleibt das Zitat im Thread erhalten.
- Zeilenumbrüche der Textstelle bleiben im Zitat erhalten, eingebettete Medien erscheinen als „Medienblock“. Verschiebst du einen Block nach oben oder unten (oder ziehst ihn), wandern seine Kommentare mit. {since=0.9.8}
- Entwürfe bleiben gespeichert, bis du sie sendest oder verwirfst.

### Am Rand neben dem Text {since=0.11.0}

Ist neben dem Text genug Platz – mit offener Seitenleiste etwa ab 1180 Pixel Fensterbreite –, stehen offene Textkommentare als Karten am rechten Rand, jeweils auf der Höhe ihrer Textstelle, auf Seiten wie auf [als Seite geöffneten Einträgen](/databases#eintraege). Eine Karte zeigt den Anfang des ersten Beitrags, wer ihn geschrieben hat, und wie viele Antworten es gibt. Karten dicht beieinander liegender Textstellen rücken untereinander. Kommentare zu Bildern und anderen Blöcken stehen neben ihrem Block.

- Ein Klick auf die Markierung oder die Karte öffnet den Thread direkt in der Karte, mit Antworten, Reaktionen, Erwähnungen und **Thread erledigen**; die Textstelle wird kräftiger markiert, die Seite springt nicht weg. ++Esc++ oder ein Klick in den Text klappt die Karte wieder zu.
- Ein neuer Kommentar (++⌘/Strg ⌥/Alt M++ oder **Kommentieren** im Textmenü) öffnet sein Eingabefeld gleich am Rand neben der Textstelle.
- **Antworten** öffnet eine Zeile, hier wie neben der Textstelle: ++Enter++ sendet, ++⇧ Enter++ beginnt eine neue Zeile, ++Esc++ schließt sie. {since=0.16.0}
- Erledigte Threads verlassen den Rand; die [Seitenkommentare](#seitenkommentare) listen sie unter **Erledigt**.
- Seiten zeigen dann kein **Textkommentare (n)**; die Sprechblase listet alle Threads. {since=0.16.0}
- Solange Karten am Rand stehen, klappt das [Inhaltsverzeichnis](/reading-and-presenting#inhaltsverzeichnis) zu seiner kleinen Schaltfläche am Textrand zusammen; ein Klick darauf öffnet es als Liste.

Unter **Einstellungen → Darstellung & Sprache → Editor** stellst du **Textkommentare** auf **Am Rand** (Standard) oder **Unter dem Dokument**. Mit **Unter dem Dokument** öffnet ein Klick auf eine Markierung den Thread im Kommentarfeld unter dem Dokument. Sie gilt auf all deinen Geräten.

### Neben der Textstelle, wenn der Rand fehlt {since=0.11.4}

Ist neben dem Text zu wenig Platz – ein schmales Fenster, ein Eintrag im Dialog, die Seitenkommentare sind offen –, öffnen ein Klick auf die Markierung und ein neuer Kommentar den Thread als Fenster direkt neben oder unter der Textstelle, mit Antworten, Reaktionen und **Thread erledigen**. Auf dem Telefon kommt der Thread als Blatt von unten: Die Textstelle bleibt darüber sichtbar, das Blatt sitzt beim Schreiben auf der Tastatur, und Wischen nach unten schließt es.

### Farbe, Anzahl und Vorschau {since=0.11.4}

- **Farbe:** Wer einen Textkommentar beginnt, wählt mit dem Farbpunkt neben **Abbrechen** die Farbe der Markierung – Gelb (Standard) oder eine der anderen Hintergrundfarben des Textmenüs. Ändern können sie später die Verfasserin oder der Verfasser und alle, die die Seite bearbeiten dürfen (Farbpunkt im Thread); alle sehen dieselbe Farbe.
- **Anzahl:** Eine kleine hochgestellte Zahl hinter der markierten Textstelle zeigt, wie viele Beiträge der Thread hat (bei Bildern und Blöcken an deren Ecke). Sie gehört nicht zum Text – beim Kopieren und in Exporten fehlt sie.
- **Vorschau:** Bleibt der Mauszeiger kurz auf einer Markierung, zeigt eine kleine Karte, wer kommentiert hat, den Anfang des Kommentars, die Zahl der Antworten und ob der Thread erledigt ist. Ein Klick darauf öffnet den Thread; ++Esc++ schließt die Vorschau.
- **Antworten in den Seitenkommentaren:** **Antworten** unter einem offenen Textkommentar öffnet sein Antwortfeld {since=0.16.0}; **n Antworten zeigen** blendet die bisherigen Antworten ein.

Textkommentare gibt es in Dokumenten und in den Inhalten von Datenbankeinträgen, auch in Exporten und Inhaltsarchiven.

## Anhänge, Seiten und Links in Kommentaren {since=0.11.4}

In Seiten-, Eintrags- und Textkommentaren, in Antworten und in Kommentaren auf Whiteboards:

- **Anhänge:** Die Büroklammer, Ziehen oder Einfügen hängt Dateien und Bilder an, bis zu 10 pro Kommentar. Bilder erscheinen als Vorschau und öffnen sich groß, PDFs im PDF-Viewer, Videos spielen direkt; andere Dateien stehen mit Name und Größe da. Ein Kommentar darf auch nur aus Anhängen bestehen. Es gelten die üblichen Grenzen für Dateien, und die Anhänge zählen zu deinem Speicher. Sehen kann sie nur, wer die Seite – beim Eintrag auch den Eintrag – lesen darf. Entfernst du einen Anhang beim Bearbeiten oder löschst du den Kommentar, wandert die Datei in den Papierkorb, sofern sie sonst nirgends verwendet wird. In verschlüsselten Bereichen gibt es keine Kommentare und damit keine Anhänge.
- **Seiten erwähnen:** `@` schlägt neben Personen auch Seiten und Einträge vor, die du lesen darfst. Die Erwähnung zeigt Symbol und aktuellen Titel; ein Klick öffnet die Seite, ++⌘/Strg++-Klick einen neuen Tab. Wer die Seite nicht lesen darf, sieht nur „Kein Zugriff“. Eine erwähnte Seite benachrichtigt niemanden.
- **Links:** Adressen werden zu Links. Die ersten beiden bekommen eine kleine Vorschau mit Titel, Website und Bild; im Entwurf entfernst du sie mit ×.
- Benachrichtigungen nennen nur die Zahl der Anhänge („📎 2 Anhänge“), nie ihren Inhalt.

## Erwähnungen

- `@Name` in Text oder Kommentar benachrichtigt die Person. Die Personensuche zeigt nur Mitglieder, die die Seite lesen dürfen.
- Benachrichtigt wird nur, wer die Seite und – bei einem Eintrag – den Eintrag sehen darf; die verfassende Person selbst nie. Wer ohnehin vom Kommentar erfährt, bekommt nur eine Benachrichtigung, die Erwähnung. Liegt die Seite in einem [Journal mit PIN](/journal), zeigt die Benachrichtigung nur „Dieses Journal ist gesperrt.“, bis die PIN eingegeben ist.
- Gäste sehen keine anderen Mitglieder; ihre Erwähnungen benachrichtigen niemanden.

## Posteingang

Der **Posteingang** (Glocke in der Seitenleiste) sammelt Erwähnungen, Kommentare und Antworten, die dich betreffen ([wer von Kommentaren erfährt](/notifications#wer-von-kommentaren-erfaehrt)), Datums-Erinnerungen sowie Kommentare und Einträge von Gästen. Ungelesenes ist markiert; ein Klick springt zur Stelle – bei Textkommentaren direkt in den Thread. Welche Ereignisse als Push-Nachricht kommen, stellst du unter **Einstellungen → Benachrichtigungen** ein (siehe [Suche, Posteingang und Push](/search-and-notifications)).

## Kommentare ausblenden {since=0.12.4}

Brauchst du keine Kommentare, blendest du sie unter **Einstellungen → Funktionen** mit dem Schalter **Kommentare** für dich aus ([Funktionen ein- und ausblenden](/settings#funktionen-ein-und-ausblenden)). Anders als bei den übrigen Funktionen verschwindet dann auch Vorhandenes: keine Leiste **Textkommentare (n)**, kein Sprechblasen-Symbol, keine markierten Textstellen, kein Abschnitt **Kommentare** in Einträgen, keine Kommentare auf Whiteboards und kein **Kommentieren** in den Menüs. Benachrichtigungen über Kommentare – auch Erwähnungen in Kommentaren – bekommst du keine mehr. Für alle anderen ändert sich nichts: Sie kommentieren weiter, und ihre Kommentare siehst du, sobald du den Schalter wieder einschaltest.

Haben Admins Kommentare für die ganze Instanz ausgeschaltet ([Kommentare ausschalten](/instance-features#kommentare-ausschalten)), ist der Schalter aus und gesperrt: Dann kommentiert niemand, und Links **Lesen und kommentieren** erlauben nur noch das Lesen. Gespeichert bleibt alles.
