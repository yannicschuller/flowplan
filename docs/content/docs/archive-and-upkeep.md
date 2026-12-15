---
keywords: Archiv, archivieren, Inhaltspflege, Content-Manager, veraltete Seiten, ohne Besitzer, überfällige Prüfungen, geprüft, verifiziert, Geprüft bis, Wissensbasis, Wiki aufräumen
---

# Archiv und Inhaltspflege

Seiten, die niemand mehr braucht, wandern ins Archiv statt in den Papierkorb; die Inhaltspflege findet veraltete Seiten, Seiten ohne Besitzer und überfällige Prüfungen, und geprüfte Seiten zeigen „Geprüft bis …“.

## Seiten archivieren {since=0.13.0}

Eine Seite, die nicht mehr aktuell ist, aber nachlesbar bleiben soll – ein abgeschlossenes Projekt, eine alte Richtlinie –, archivierst du über **… → Archivieren** (im Seitenmenü oben oder per Rechtsklick in der Seitenleiste). Ihre Unterseiten gehen mit. Mehrere Seiten auf einmal: in der Seitenleiste auswählen und unter **⋯** in der Auswahlleiste **Archivieren** wählen.

Archivierte Seiten

- fehlen in der Seitenleiste, in der Suche und der Schnellsuche, in **Meine Aufgaben**, im Graph und unter **Verwandte Seiten**,
- fließen nicht in die Antworten der KI ein (weder über Wörter noch über die Bedeutungssuche),
- bekommen keine Prüf-Erinnerungen mehr,
- bleiben aber lesbar: Links und Erwähnungen führen weiter zu ihnen, Freigaben und Veröffentlichungen bleiben bestehen. Oben auf der Seite steht „Archiviert am …“ mit **Wiederherstellen**.

Anders als im [Papierkorb](/pages-and-spaces#papierkorb) wird im Archiv nichts nach einer Frist gelöscht. Archivieren und wiederherstellen darf, wer die Seite verschieben oder löschen darf (Bearbeitungsrecht für die Seite und ihre Unterseiten); jede Aktion steht im Aktivitätsprotokoll.

## Das Archiv eines Bereichs

Jeder Bereich hat ein Archiv: **⋯** neben dem Bereichsnamen → **Archiv**. Es listet jede archivierte Seite einmal – mit dem Tag, wer sie archiviert hat und wie viele Unterseiten mit ihr gingen. **Wiederherstellen** holt die Seite samt diesen Unterseiten an ihren alten Platz zurück; ist die übergeordnete Seite inzwischen im Papierkorb oder selbst archiviert, landet sie oben im Bereich. Unterseiten, die schon vorher einzeln archiviert waren, bleiben im Archiv.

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

- **Für einen Bereich**: **⋯** neben dem Bereichsnamen → **Inhaltspflege …**, oder **Bereich bearbeiten … → Inhaltspflege …** – für Eigentümer des Arbeitsbereichs und den Eigentümer des Bereichs.
- **Für den ganzen Arbeitsbereich**: **Einstellungen → Allgemein → Inhaltspflege** – für Eigentümer des Arbeitsbereichs, mit **Überfällige Prüfungen** als Abkürzung zur Liste aller fälligen Prüfungen.

Es erscheinen nur Seiten, die du lesen darfst.

## Geprüfte Seiten {since=0.13.0}

Ist der [Besitzer](/page-tags#besitzer-und-pruefdatum) einer Seite mit einem Prüfdatum zufrieden, wählt er **Als geprüft markieren** – im Hinweis der fälligen Seite oder jederzeit unter **… → Besitzer und Prüfung …**. Das Prüfdatum rückt wie bei **Geprüft** um den Rhythmus weiter, und alle, die die Seite lesen, sehen oben „Geprüft bis …“ mit dem nächsten Prüfdatum. Ist das Datum erreicht, wird daraus „Überprüfung fällig“ und der Besitzer wird wie bisher erinnert. Ohne weiteres Prüfdatum steht dort „Geprüft am …“.

Markiert jemand anderes die Prüfung, ändert jemand das Datum von Hand oder bekommt die Seite einen anderen Besitzer, verschwindet das Abzeichen bis zur nächsten Bestätigung durch den Besitzer.
