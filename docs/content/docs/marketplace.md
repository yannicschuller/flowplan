---
keywords: Marketplace, Vorlagen teilen, Community, veröffentlichen
new: import-pruefen 2026-11-12, lernkarten-stapel 2026-11-19
---

# Marketplace

Im **Flowplan Marketplace** (marketplace.flowplan.org) teilen Menschen, was sie in Flowplan gebaut haben: Dokument- und Datenbankvorlagen, Workflows, Whiteboard-Vorlagen, Erscheinungsbilder, Themes und Regeln für automatische Links. Du kannst dort stöbern und Vorlagen mit einem Klick in deine Instanz übernehmen – oder eigene Vorlagen veröffentlichen. Die Vorlagen, die mit Flowplan kommen, stehen dort ebenfalls (gemeinfrei, CC0).

Zum Stöbern und Übernehmen brauchst du kein Konto beim Marketplace. Zum Veröffentlichen meldest du dich dort mit GitHub oder einem E-Mail-Link an. Jede Einreichung wird geprüft, bevor sie öffentlich wird.

## Was sich teilen lässt

| Art | Wo in Flowplan | Wer veröffentlichen darf | Was beim Übernehmen entsteht |
| --- | --- | --- | --- |
| Dokument- und Datenbankvorlagen | Vorlagengalerie → **Deine Vorlagen** | wer die Vorlage angelegt hat, Eigentümer | eine Vorlage in der Galerie (für den Arbeitsbereich, einen Bereich oder nur dich) |
| Workflows | Kopf der Workflow-Seite (Symbol **Marketplace**) | wer den Workflow bearbeiten darf | eine neue Workflow-Seite – **pausiert, als Entwurf** |
| Whiteboard-Vorlagen | Whiteboard → **Vorlagen → Eigene Vorlagen** | wer die Vorlage angelegt hat, Eigentümer | eine eigene Whiteboard-Vorlage des Arbeitsbereichs |
| Erscheinungsbild | Einstellungen → **Erscheinungsbild** | Eigentümer | ersetzt das Erscheinungsbild des Arbeitsbereichs (mit den Schriften) |
| Automatische Links | Einstellungen → **Automatische Links** | Eigentümer | die Regeln kommen zu den vorhandenen dazu |
| Themes {since=0.16.0} | Einstellungen → Darstellung & Sprache → **Themes** | wer das Theme bearbeiten darf (eigene: du, des Arbeitsbereichs: Eigentümer, der Instanz: Admins) | ein Theme für dich (**Nur für mich**) oder den Arbeitsbereich (Eigentümer) – angewendet erst, wenn es jemand wählt |
| Flowlets {since=0.16.0} | Einstellungen → **Block-Erweiterungen** | wer das Flowlet verwaltet | ein [Flowlet](/flowlets) des Arbeitsbereichs – nur mit gültiger Signatur, siehe [Flowlets](#flowlets) |

Gäste veröffentlichen nie etwas.

## Veröffentlichen

::: steps

1. Bei der Vorlage, dem Workflow oder in den Einstellungen **Im Marketplace veröffentlichen …** wählen.
2. Im Dialog den Titel auf Deutsch (optional) und auf Englisch {since=0.9.6}, die Kurzbeschreibung (Deutsch und Englisch), Kategorie, Schlagwörter und Sprache prüfen und bis zu **vier Vorschaubilder** hinzufügen (PNG, JPEG oder WebP, je höchstens 1 MB). Für Dokumente und Datenbanken lohnt sich ein Bildschirmfoto – Flowplan erstellt selbst keins.
3. Direkt einreichen oder **Im Marketplace öffnen**: Flowplan erstellt die Datei, öffnet die Einreichungsseite des Marketplace in einem neuen Fenster und übergibt sie dort. Du meldest dich an, wählst die **Lizenz** (Standard CC BY 4.0, außerdem CC0 und MIT), bestätigst, dass du die Rechte am Inhalt hast, und reichst ein.
4. Alternativ **Als Datei herunterladen**: Die `.flowplan-template`-Datei lädst du dann auf der Einreichungsseite selbst hoch.

:::

Der Marketplace zeigt Besucher:innen den Titel in ihrer Sprache – oben rechts wechselst du zwischen **DE** und **EN**. Deshalb braucht jede Vorlage einen englischen Titel; Flowplan füllt das Feld deiner Oberflächensprache mit dem Seitentitel vor, den anderen ergänzt du. Mit der nächsten Flowplan-Version wird der englische Titel Pflicht; Pakete älterer Versionen ohne ihn nimmt der Marketplace bis dahin noch an und zeigt den deutschen Titel. {since=0.9.6}

### Direkt aus Flowplan einreichen {since=0.16.1}

::: steps

1. Im Dialog **Verbinden …** wählen. Ein kleines Fenster des Marketplace geht auf: Dort meldest du dich an, prüfst die Adresse deines Flowplan und wählst **Erlauben**. Das ist nur einmal nötig.
2. Zurück im Dialog die **Lizenz** wählen und bestätigen, dass du die Rechte am Inhalt hast.
3. **Zur Prüfung einreichen**. Danach führt **Einreichung ansehen** zum Stand der Prüfung.

:::

Die Erlaubnis gilt nur für neue Einreichungen, 90 Tage lang und nur in diesem Browser. **Trennen** im Dialog, das Abmelden von Flowplan oder **Entfernen** im Marketplace unter **Meine Einreichungen → Verbundene Flowplans** beendet sie vorher. Neue Versionen reichst du weiter im Marketplace ein.

Direkt einreichen geht aus einem Flowplan mit https-Adresse (http nur auf dem eigenen Gerät oder im privaten Netz). Nimmt der Marketplace es nicht an, öffnet Flowplan stattdessen die Einreichungsseite; in den Apps speicherst du die Datei.

### Aus einem GitHub-Repository einreichen

Pflegst du Vorlagen auf GitHub, musst du nicht jede Version von Hand hochladen:

::: steps

1. Hänge die `.flowplan-template`-Datei in deinem öffentlichen Repository an ein Release an.
2. Melde dich im Marketplace mit deinem GitHub-Konto an, wähle **Einreichen**, gib das Repository als `name/repository` an und wähle **Paket holen**. Der Marketplace nimmt die Datei aus dem neuesten Release; sind es mehrere, wählst du eine aus.
3. Prüfe die Angaben und reiche ein.

:::

Für eine neue Version erstellst du ein neues Release und wählst unter **Meine Einreichungen** bei der Vorlage **Aus GitHub aktualisieren**. Jede Version wird geprüft, bevor sie erscheint; von selbst reicht der Marketplace nichts ein. Die Seite der Vorlage nennt Repository und Release als **Quelle**.

Das Repository muss deinem eigenen GitHub-Konto gehören, nicht einer Organisation. Vorabversionen (Pre-Releases) zählen nicht.

Was nie mitkommt: Zugangsdaten, Läufe und Webhook-Adressen eines Workflows, die Adresse deiner Instanz, Namen von Personen, hochgeladene Bilder eines Whiteboards (nur Bilder mit https-Adresse) und Datensatzkarten. Verweise eines Workflows auf Seiten und Datenbanken werden beim Übernehmen über den Namen neu zugeordnet oder bleiben leer. Bei Erscheinungsbildern mit eigenen Schriften: Veröffentliche nur Schriften, deren Lizenz das Weitergeben erlaubt.

Bei allen Vorlagen bleibt außerdem hier, was Personen betrifft: Erwähnungen von Personen werden zum einfachen Text „@Person“, Aufgaben in Dokumenten verlieren so ihre Zuweisung (das Fälligkeitsdatum bleibt), Kommentare und ihre Markierungen kommen nicht mit, ebenso wenig IDs und E-Mail-Adressen von Mitgliedern – auch nicht im Text. Bei Datenbankvorlagen zudem: wer einen Eintrag erstellt oder geändert hat, Werte von Personen-Eigenschaften und Seiteneigenschaften vom Typ Person. Personen, die ein Workflow nennt (Empfänger, Freigebende), kommen ohne Namen mit und werden beim Übernehmen neu gewählt oder bleiben leer. Links auf Seiten bleiben erhalten. Der Dialog nennt, wie viele Angaben das sind. {since=0.11.0}

## Lernkarten-Stapel {since=0.11.0}

Ein [Lernkarten-Stapel](/flashcards) ist im Marketplace eine Datenbankvorlage – gespeichert über **Als Vorlage speichern** und dann veröffentlicht wie jede andere. Er nimmt mit: Eigenschaften, Ansichten (auch die Lernen-Ansichten), die Kartenzuordnung mit den Kartentypen und die Einträge samt Bildern, Lücken und [Masken der Bildverdeckung](/flashcards-occlusion). **Lernstände nie:** Wiederholungen und FSRS-Werte gehören den Personen, die gelernt haben. Der Dialog sagt das unter **Lernstände und Wiederholungen kommen nie mit**.

Für die Seite der Vorlage legt Flowplan ein paar **Beispielkarten** dazu – je Kartentyp eine, höchstens fünf, als reinen Text, bei Bildverdeckung mit dem Bild und seinen Masken. Der Marketplace zeigt sie unter **Beispielkarten** mit Vorder- und Rückseite nebeneinander, dazu die Zahl der Karten und Einträge und die Kartentypen. Ein Bild erscheint dort nur, wenn es in der Vorlage als PNG, JPEG oder WebP hochgeladen ist; die eingebauten Stapel zeigen ihre Masken ohne Bild.

Beim Übernehmen nennt die Vorschau den Stapel mit seinen Karten. Es entsteht eine Vorlage; ein Stapel daraus beginnt mit **neuen Karten** – für dich und alle anderen im Arbeitsbereich.

Ältere Flowplan-Versionen ab 0.10.0 übernehmen solche Stapel ebenso, nur ohne Kartenvorschau; noch ältere lehnen die Vorlage mit „Vorlageninhalt ist ungültig.“ ab, weil sie keine Lernen-Ansicht kennen.

## Übernehmen

::: steps

1. Auf der Seite einer Vorlage im Marketplace **In Flowplan öffnen** wählen. Ohne gespeicherte Instanz steht dort **In app.flowplan.org öffnen** – für das gehostete Flowplan reicht ein Klick. Für deine eigene Instanz wählst du **Eigene Instanz verwenden …** und gibst einmal ihre Adresse an (zum Beispiel `https://flowplan.example.org`); danach heißt die Schaltfläche **In flowplan.example.org öffnen**, **Instanz ändern** bringt das Feld zurück. Die Adresse bleibt nur in deinem Browser.
2. Flowplan öffnet sich in einem neuen Fenster und bekommt die Vorlage. Bist du nicht angemeldet, meldest du dich zuerst an – die Vorlage wartet so lange in deinem Browser (bis zu 24 Stunden).
3. Eine Vorschau zeigt Titel, Art, Autorin oder Autor, Lizenz und **was entsteht**. Bei Workflows siehst du alle Knoten, die externen Dienste, die er anspricht, ob er KI-Schritte nutzt oder E-Mails verschickt – und was du nach dem Import im Editor festlegen musst.
4. Arbeitsbereich und Bereich (bei Workflows auch die übergeordnete Seite) wählen und **Übernehmen**.

:::

Kommst du aus Flowplan in den Marketplace – über **Mehr Vorlagen im Marketplace** in der Vorlagen-Galerie, **Marketplace öffnen** unter **Einstellungen → Import & Export** oder beim Veröffentlichen –, merkt sich der Marketplace deine Instanz von selbst und zeigt einmal kurz **Instanz übernommen: <Adresse> · ändern**. Du musst die Adresse dann gar nicht eintippen.

Workflows kommen immer **pausiert, als Entwurf** an. Prüfe sie, ergänze fehlende Angaben und aktiviere sie selbst.

Eine heruntergeladene `.flowplan-template`-Datei übernimmst du unter **Einstellungen → Import & Export → Vorlage aus dem Marketplace** oder in der Vorlagengalerie über **Vorlage importieren**. Oder zieh sie einfach irgendwo in Flowplan hinein: Die Vorschau öffnet sich, auch für Flowlets. Nur in Chat, Mail und Kommentaren bleibt sie ein Anhang. {since=0.18.0}

Flowplan prüft jede Datei selbst noch einmal: Größe (höchstens 25 MB), Aufbau der Datei, Pfade, Kompression und den Inhalt jeder Art – genau wie beim Import aus einer anderen Instanz.

## Import prüfen

Bevor eine Einreichung öffentlich wird, prüft das Team des Marketplace sie in flowplan-admin auf zwei Arten: Eine **Sicherheitsprüfung** sucht im Paket nach riskanten Inhalten – etwa ausführbaren Dateien, Skripten in Dokumenten oder Anhängen, Zugangsdaten, persönlichen Daten oder Workflow-Schritten, die interne Adressen ansprechen –, und ein **Import-Test** spielt den Import in einem eigenen Test-Arbeitsbereich einer Flowplan-Instanz durch. Ein Paket mit einem blockierenden Fund wird nur veröffentlicht, wenn das Team das ausdrücklich begründet.

Den Import-Test kannst du auch selbst machen: Ob sich ein Paket in deiner Instanz importieren ließe, beantwortet `POST /api/marketplace/check`.

1. Flowplan liest das Paket genau wie beim Import: Größe (höchstens 25 MB), ZIP-Sicherheit, `template.json`, das Format der Art.
2. Dann folgt ein **Probelauf** im Arbeitsbereich: Der Import der Art läuft in einer Datenbank-Transaktion, die immer zurückgenommen wird – die Vorlage und eine Seite daraus mit Eigenschaften, Ansichten, Einträgen und Anhängen, die Whiteboard-Vorlage, das Erscheinungsbild mit seinen Schriften, die Linkregeln. So fallen auch Fehler auf, die erst beim Anlegen entstehen (doppelte Kennungen in einer Datenbank, Speicherplatz). Workflows werden gelesen, mit dem Arbeitsbereich abgeglichen und geprüft, aber nicht angelegt.

Es bleibt nichts zurück: keine Seite, keine Datei, kein Protokolleintrag, keine Webhooks oder Benachrichtigungen.

```bash
curl -X POST https://flowplan.example.com/api/marketplace/check \
  -H "Authorization: Bearer fp_…" \
  -F file=@vorlage.flowplan-template -F workspaceId=<Arbeitsbereichs-ID>
```

- `workspaceId` (optional): der Arbeitsbereich des Probelaufs – du musst Mitglied sein (nicht Gast); Vorlagen brauchen Bearbeitungsrechte, Erscheinungsbild und Linkregeln Besitzerrechte. Ohne die Angabe nimmt Flowplan einen Arbeitsbereich, der dir gehört, sonst einen, in dem du bearbeiten darfst.
- `dryRun=0`: nur lesen, kein Probelauf.
- Die Antwort ist 200, auch wenn sich das Paket nicht importieren ließe, mit `ok: true|false`, `kind`, `creates` (was angelegt würde: `templates`, `pages`, `fields`, `views`, `records`, `files`, `nodes`, `items`, `fonts`, `rules`, `theme`), `errors` und `warnings` (jeweils `code`, `de`, `en`, ggf. `at`) und `dryRun` (`ran`, `rolledBack`, `ms`).
- Grenzen: 25 MB pro Paket, 30 Prüfungen in 10 Minuten pro Person. Ist der Marketplace ausgeschaltet, antwortet der Endpunkt mit 404.
- API-Tokens brauchen die Berechtigung **Marketplace-Prüfung** (siehe [API und Webhooks](/api-and-webhooks#api-tokens)).

**Für flowplan-admin:** Lege in einem eigenen Konto einen Test-Arbeitsbereich an, darin ein Token **Nur lesen** mit **Marketplace-Prüfung**, und trage Adresse, Token und Arbeitsbereichs-ID in flowplan-admin als `MARKETPLACE_IMPORT_CHECK_URL`, `MARKETPLACE_IMPORT_CHECK_TOKEN` und `MARKETPLACE_IMPORT_CHECK_WORKSPACE` ein.

## Flowlets {since=0.16.0}

Ein [Flowlet](/flowlets) ist Code, der in euren Seiten läuft. Deshalb gelten strengere Regeln als für Vorlagen.

**Veröffentlichen:** Unter **Einstellungen → Block-Erweiterungen** auf der Karte des Flowlets **Im Marketplace veröffentlichen …** wählen. Mit geht die aktive Version mit allen Dateien; sie werden samt Quelltext öffentlich. Das Marketplace-Team sieht Dateien, Berechtigungen und Netzwerkziele, bevor es freigibt. Erst dann signiert der Marketplace die Version.

**Installieren:** Auf der Seite des Flowlets **In Flowplan öffnen** wählen. Flowplan prüft die Datei selbst und zeigt, wer sie veröffentlicht hat, wonach das Flowlet fragt und was im gewählten Arbeitsbereich passiert. **Installieren** dürfen Eigentümer und Gruppen mit dem Recht **Flowlets erstellen**. Das Flowlet lädt erst, wenn jemand seine Berechtigungen [beim Einfügen freigibt](/flowlets#einfuegen-freigeben-und-verknuepfen); Netzwerkziele muss zusätzlich die Administration erlauben.

**Aktualisieren:** Neue Versionen kommen nie von selbst. **Nach Updates suchen** {since=0.18.0} über der Liste fragt den Marketplace nach allen Flowlets auf einmal; gibt es etwas, zeigt die Karte **Neue Version verfügbar**, und **Neue Version holen** öffnet die Vorschau. Auch **In Flowplan öffnen** auf der Seite im Marketplace holt sie. Sie steht dann mit **Update** in der Liste und lädt, sobald du sie aktivierst. Fragt sie nach mehr als bisher, braucht sie eine neue Freigabe.

**Täglich nachsehen** {since=0.18.0} ist aus, bis jemand mit der Rolle Eigentümer es einschaltet. Dann fragt der Server einmal am Tag nach und meldet den Eigentümern des Arbeitsbereichs jede neue Version einmal im Posteingang. Er ruft dafür nur die öffentliche Liste aller Flowlets ab: Welche ihr nutzt, erfährt der Marketplace nicht. Beim Holen lädt dein Browser die Datei.

Flowplan lehnt ab:

- Flowlets ohne Signatur des Marketplace – auch die eigene Datei aus **Als Datei herunterladen**. Eigene Flowlets lädst du als ZIP hoch.
- Dateien, die nach dem Signieren geändert wurden, und Signaturen für ein anderes Flowlet, eine andere Version oder jemand anderen.
- Versionen, die älter sind als die neueste, die im Arbeitsbereich je installiert war.
- Updates von jemand anderem als bisher.

> [!ADMIN]
> `FLOWPLAN_MARKETPLACE_KEYS` legt fest, welchen Schlüsseln die Instanz vertraut (siehe [Konfiguration](/configuration)). Wechselt der Marketplace seinen Schlüssel, trag für den Übergang beide ein. Ein eigener Marketplace braucht seinen eigenen Schlüssel.
>
> Nimmt der Marketplace ein Flowlet zurück, gibt er es nicht mehr heraus; installierte Kopien bleiben, denn Flowplan sucht dort nur nach neueren Versionen. **Sperren** unter **Einstellungen → Instanz → Erweiterungen & Domains → Flowlets** schaltet es in allen Arbeitsbereichen ab und verhindert, dass es neu installiert wird.

### Offizielle Flowlets

Sieben Flowlets gibt es von Flowplan selbst. Du findest sie im Marketplace mit dem Filter **Nur offizielle**; keines greift aufs Netzwerk zu.

| Flowlet | Wofür | Woher die Daten kommen |
|---|---|---|
| Entscheidungsmatrix | Optionen nach gewichteten Kriterien bewerten, mit Rangliste | steht im Block |
| Retro-Board | Karten in Spalten sammeln und darüber abstimmen | steht im Block |
| Gewohnheiten | Tag für Tag abhaken, mit Wochenziel und Serie | steht im Block |
| Eisenhower-Matrix | offene Aufgaben nach wichtig und dringend; Verschieben ändert Priorität und Fälligkeit | Datenbank, passend zur Vorlage **Aufgabenliste** |
| Budgetübersicht | Plan und Ist je Kategorie | Datenbank, passend zur Vorlage **Budgetplanung** |
| Abwesenheitsplaner | wer in welchem Monat weg ist | Datenbank mit **Person**, **Von**, **Bis** und **Art** |
| Eigener Kalender | Wochen, Monate und Jahre einer erfundenen Welt, mit Ereignissen darauf | der Kalender steht im Block; Ereignisse freiwillig aus einer Datenbank mit **Ereignis** und **Tag** (Zahl) |

Heißen die Eigenschaften deiner Datenbank wie in der Vorlage, ordnet Flowplan sie beim Verknüpfen selbst zu. Sonst wählst du sie unter **Datenquellen**.

## Datenschutz

- **Deine Instanz verbindet sich nie mit dem Marketplace.** Die Übergabe läuft in deinem Browser zwischen den beiden Fenstern; Flowplan schickt nur an die eingestellte Marketplace-Adresse und nimmt nur von dort etwas an.
- Der Marketplace-Server erfährt die Adresse deiner Instanz nicht – außer du [reichst direkt ein](#direkt-aus-flowplan-einreichen): Mit **Verbinden …** speichert er sie zu deinem Marketplace-Konto, bis die Verbindung endet. {since=0.16.1} Flowplan hängt sie an seine Marketplace-Links nur als Teil hinter dem `#` an, den Browser nie an einen Server schicken; der Marketplace speichert sie in deinem Browser und entfernt sie sofort aus der Adresszeile. Er zählt nur anonym, wie oft eine Vorlage heruntergeladen oder in Flowplan geöffnet wurde – ohne IP-Adressen und ohne Cookies für Besucher.
- Beim Veröffentlichen geht nur die Datei an den Marketplace, die du im Dialog gesehen hast.

## Ausschalten

> [!ADMIN]
> Administratoren schalten den Marketplace unter **Einstellungen → Instanz → Erweiterungen & Domains → Marketplace** für die ganze Instanz aus. Dann zeigt Flowplan keine Marketplace-Schaltflächen und nimmt keine Vorlagen mehr an.

Über die Umgebung geht es auch: `FLOWPLAN_MARKETPLACE_URL=off` schaltet den Marketplace ab, eine andere Adresse (etwa ein eigener Marketplace) ersetzt `https://marketplace.flowplan.org`.
