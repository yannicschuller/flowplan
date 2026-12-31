---
keywords: Archiv, archivieren, Inhaltspflege, Content-Manager, veraltete Seiten, ohne Besitzer, überfällige Prüfungen, geprüft, verifiziert, Geprüft bis, Wissensbasis, Wiki aufräumen, tote Links, defekte Links, Links prüfen, Lesezeichen
---

# Archiv und Inhaltspflege

Seiten, die niemand mehr braucht, wandern ins Archiv statt in den Papierkorb; die Inhaltspflege findet veraltete Seiten, Seiten ohne Besitzer und überfällige Prüfungen, und geprüfte Seiten zeigen „Geprüft bis …“.

## Seiten archivieren {since=0.13.0}

Eine Seite, die nicht mehr aktuell ist, aber nachlesbar bleiben soll – ein abgeschlossenes Projekt, eine alte Richtlinie –, archivierst du über **… → Archivieren** (im Seitenmenü oben oder per Rechtsklick in der Seitenleiste). Ihre Unterseiten gehen mit; **Rückgängig** im Hinweis danach holt alles zurück {since=0.17.2}. Bei einer [schreibgeschützten](/workspaces-and-permissions#seiten-sperren-und-schuetzen) Seite hebst du zuerst den Schreibschutz auf. Mehrere Seiten auf einmal: in der Seitenleiste auswählen und unter **⋯** in der Auswahlleiste **Archivieren** wählen.

Archivierte Seiten

- fehlen in der Seitenleiste, in der Suche und der Schnellsuche, in **Meine Aufgaben**, im Graph und unter **Verwandte Seiten**,
- fließen nicht in die Antworten der KI ein (weder über Wörter noch über die Bedeutungssuche),
- bekommen keine Prüf-Erinnerungen mehr,
- bleiben aber lesbar: Links und Erwähnungen führen weiter zu ihnen, Freigaben und Veröffentlichungen bleiben bestehen. Oben auf der Seite steht „Archiviert am …“ mit **Wiederherstellen**.

Anders als im [Papierkorb](/pages-and-spaces#papierkorb) wird im Archiv nichts nach einer Frist gelöscht. Archivieren und wiederherstellen darf, wer die Seite verschieben oder löschen darf (Bearbeitungsrecht für die Seite und ihre Unterseiten); jede Aktion steht im Aktivitätsprotokoll.

## Das Archiv eines Bereichs

Jeder Bereich hat ein Archiv: **⋯** neben dem Bereichsnamen → **Mehr → Archiv**. Es listet jede archivierte Seite einmal – mit dem Tag, wer sie archiviert hat und wie viele Unterseiten mit ihr gingen. **Wiederherstellen** holt die Seite samt diesen Unterseiten an ihren alten Platz zurück; ist die übergeordnete Seite inzwischen im Papierkorb oder selbst archiviert, landet sie oben im Bereich. Unterseiten, die schon vorher einzeln archiviert waren, bleiben im Archiv.

> [!NOTE]
> Die Suche findet archivierte Seiten nur auf Wunsch: über die API mit `archived=1` an `GET /api/search`. Die Befehle `page.archive` und `page.unarchive` archivieren und holen eine Seite zurück. Der Markdown-Export eines Bereichs nimmt archivierte Seiten mit und vermerkt sie im Frontmatter (`flowplan: archived:` mit dem Tag); ein Restore-Archiv behält sie im Archiv.

## Inhaltspflege {since=0.13.0}

Die Inhaltspflege zeigt die Seiten, um die sich jemand kümmern sollte – immer nach einem Filter:

| Filter | Seiten |
| --- | --- |
| Nicht bearbeitet | seit 3, 6, 12 oder 24 Monaten nicht geändert (ohne Journaltage) |
| Ohne Besitzer | ohne Besitzer, oder der Besitzer ist nicht mehr im Arbeitsbereich |
| Prüfung überfällig | das [Prüfdatum](/page-tags#besitzer-und-pruefdatum) ist erreicht |
| Archiviert | das Archiv |

Ausgewählte Seiten kannst du gemeinsam **archivieren** (im Archiv: **wiederherstellen**), einen **Besitzer festlegen** oder ein **Prüfdatum festlegen**. Seiten, die du nicht bearbeiten darfst, werden übersprungen und gezählt. Die Liste zeigt 50 Seiten, **Mehr laden** die nächsten.

- **Für einen Bereich**: **⋯** neben dem Bereichsnamen → **Mehr → Inhaltspflege …**, oder **Bereichseinstellungen … → Inhaltspflege …** – für Eigentümer des Arbeitsbereichs und den Eigentümer des Bereichs.
- **Für den ganzen Arbeitsbereich**: **Einstellungen → Allgemein → Inhaltspflege** – für Eigentümer des Arbeitsbereichs, mit **Überfällige Prüfungen** als Abkürzung zur Liste aller fälligen Prüfungen.

Es erscheinen nur Seiten, die du lesen darfst.

## Geprüfte Seiten {since=0.13.0}

Ist der [Besitzer](/page-tags#besitzer-und-pruefdatum) einer Seite mit einem Prüfdatum zufrieden, wählt er **Als geprüft markieren** – im Hinweis der fälligen Seite oder jederzeit unter **… → Besitzer und Prüfung …**. Das Prüfdatum rückt wie bei **Geprüft** um den Rhythmus weiter, und alle, die die Seite lesen, sehen oben „Geprüft bis …“ mit dem nächsten Prüfdatum. Ist das Datum erreicht, wird daraus „Überprüfung fällig“ und der Besitzer wird wie bisher erinnert. Ohne weiteres Prüfdatum steht dort „Geprüft am …“.

Markiert jemand anderes die Prüfung, ändert jemand das Datum von Hand oder bekommt die Seite einen anderen Besitzer, verschwindet das Abzeichen bis zur nächsten Bestätigung durch den Besitzer.

## Links prüfen {since=0.16.0}

Sammlungen mit Links veralten, etwa importierte [Lesezeichen](/offline-and-apps#lesezeichen). In jeder Datenbank mit einer URL-Eigenschaft prüft **⋯ → Links prüfen …**, welche Adressen noch funktionieren. Geprüft wird die aktuelle Ansicht mit ihren Filtern und der Suche, bis zu 2.000 Links auf einmal. Du brauchst Bearbeitungsrechte; **Anhalten** beendet die Prüfung und behält, was schon da ist.

| Ergebnis | Bedeutung |
| --- | --- |
| Erreichbar | Die Seite antwortet. Vorübergehende Weiterleitungen zählen dazu. |
| Umgeleitet | Die Adresse ist dauerhaft umgezogen, die neue steht daneben. |
| Defekt | Die Seite ist weg (404 oder 410), oder es gibt die Website nicht mehr. |
| Unklar | Alles andere: Anmeldung nötig, keine Antwort in der Zeit, die Website weist Prüfungen ab, ein Fehler. Öffne den Link selbst. |

Ein Klick auf ein Ergebnis über der Liste zeigt nur diese Einträge. Bei umgeleiteten Links setzt **Übernehmen** die neue Adresse ein, **Alle übernehmen** alle auf einmal. Links, die nur noch zur Startseite führen, bleiben dabei außen vor: Dort ist der Inhalt meist weg.

Unter **Ergebnis in Eigenschaften schreiben** trägt Flowplan das Ergebnis in eine Auswahl und das Datum in eine Datumseigenschaft ein, in vorhandene oder in neue. So kannst du danach filtern oder die defekten Links gesammelt bearbeiten. Vor größeren Änderungen entsteht eine Version der Datenbank.

> [!NOTE]
> Der Server ruft die Adressen auf, nicht dein Browser. Er meldet sich nirgends an, sendet weder Cookies noch den Namen oder die Adresse der Instanz und lädt die Seiten nicht herunter. Adressen in privaten Netzen (der Router, ein NAS) werden nie aufgerufen und stehen unter „Unklar“. Pro Person sind es höchstens 150 Anfragen mit je 20 Links in der Stunde. Automatisch im Hintergrund wird nichts geprüft.
