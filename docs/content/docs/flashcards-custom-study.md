---
keywords: Lernkarten, benutzerdefiniert lernen, Custom Study, vergessene Karten, vorausschauend lernen, früher wiederholen, Vorschau, neue Karten ansehen, pauken, Prüfung, ohne Planung, Kartenliste, Suche, Lernstand, fällig, Intervall, Stabilität, Schwierigkeit, Lernbremse, Anki-Suche, prop, is:due
---

# Lernkarten: Benutzerdefiniert lernen und suchen

Neben dem täglichen Lernen kannst du gezielt üben: vergessene Karten wiederholen, vor einer Prüfung vorausschauend lernen, neue Karten ansehen oder einen Teil des Stapels pauken – auf Wunsch, ohne dass sich dein Lernstand ändert. In der Kartenliste suchst und sortierst du Karten nach ihrem Lernstand. Grundlagen der Stapel stehen unter [Lernkarten](/flashcards).

## Benutzerdefiniert lernen {since=0.13.0}

In der Lernen-Ansicht öffnet **Benutzerdefiniert lernen** einen Dialog. Du wählst eine Art, wie viele Karten höchstens kommen (bis 200) und startest die Sitzung im gewohnten [Fokusmodus](/flashcards#lernen-im-fokusmodus).

| Art | Welche Karten | Planung |
| --- | --- | --- |
| **Vergessene Karten wiederholen** | die du in den letzten Tagen (du wählst, wie viele) mit **Nochmal** bewertet hast | plant neu, wie beim normalen Lernen |
| **Vorausschauend wiederholen** | Wiederholungen, die erst in den nächsten Tagen fällig werden – etwa vor einer Prüfung | plant neu, wie beim normalen Lernen |
| **Neue Karten vorschauen** | neue Karten in der Reihenfolge, in der sie angelegt wurden – auch über die Tagesgrenze hinaus | nie: sie bleiben neu |
| **Pauken** | die Karten einer [Suche](#suche-nach-lernstand), etwa `tag:biologie` oder `is:review prop:lapses>2` | nie |

Ausgesetzte und zurückgestellte Karten bleiben draußen; beim Pauken kommen zurückgestellte mit, ausgesetzte nur mit `is:suspended` in der Suche.

**Neu planen oder nur üben.** Beim Wiederholen vergessener Karten und beim vorausschauenden Wiederholen zählt jede Wertung wie beim normalen Lernen: FSRS plant die Karte neu und die Wertung zählt zu den heutigen Wiederholungen. Wiederholst du früher, berücksichtigt FSRS die kürzere Zeit – das Intervall wächst dann weniger. Mit **Nur üben – Karten nicht neu planen** schaltest du das ab. **Neue Karten vorschauen** und **Pauken** sind immer nur Übung: Fälligkeit, Intervall, Stabilität und Tagesgrenzen bleiben, wie sie sind, und deine Wertungen verlassen das Gerät nicht. Ein Hinweis unter dem Fortschritt sagt das während der Sitzung.

Beim Üben stehen unter den Knöpfen keine Intervalle, sondern was in der Sitzung passiert: **Nochmal** und **Schwer** bringen die Karte nach ein paar anderen **gleich wieder**, **Gut** und **Leicht** machen sie **fertig**. In einer Sitzung, die neu plant, kommt eine vergessene Karte ebenfalls nach drei anderen wieder. **Rückgängig** (<kbd>Z</kbd>) funktioniert wie immer. Benutzerdefiniertes Lernen braucht eine Verbindung.

## Suche nach Lernstand {since=0.13.0}

Das Suchfeld der [Kartenliste](/flashcards#kartenliste-und-kartenaktionen) und die Art **Pauken** verstehen neben Wörtern auch den Lernstand – ähnlich wie die Suche in Anki. Mehrere Angaben gelten zusammen, ein Minus davor schließt aus (`-is:new`), Anführungszeichen halten Wörter zusammen. **Suche nach Lernstand** unter dem Feld klappt die Übersicht auf.

| Suche | findet |
| --- | --- |
| `zelle` | Karten mit dem Wort auf Vorder- oder Rückseite |
| `is:due` | fällige Karten (heute oder überfällig) |
| `is:new`, `is:learning`, `is:review` | Karten nach Zustand |
| `is:suspended`, `is:buried`, `is:leech` | ausgesetzte, zurückgestellte Karten, Lernbremsen |
| `is:flagged`, `flag:1` | markierte Karten; 1 rot, 2 orange, 3 grün, 4 blau, 0 ohne |
| `tag:biologie`, `tag:bio*`, `tag:none` | ein Schlagwort, Schlagwörter, die so beginnen, Karten ohne |
| `type:cloze` | ein Kartentyp: `basic`, `cloze`, `typed`, `choice`, `occlusion` |
| `prop:due<=3` | fällig in höchstens drei Tagen (0 heute, negativ überfällig) |
| `prop:ivl>=30` | Intervall von mindestens 30 Tagen |
| `prop:lapses>2` | öfter als zweimal vergessen; `prop:reps` zählt alle Wertungen |
| `prop:s<10`, `prop:d>7` | Stabilität in Tagen, Schwierigkeit von 1 bis 10 |

Vergleiche gehen mit `=`, `!=`, `<`, `<=`, `>` und `>=`. Neue Karten haben noch keine Fälligkeit, kein Intervall, keine Stabilität und Schwierigkeit. Deutsche Wörter verstehen die Suchen auch, etwa `ist:fällig` oder `schlagwort:biologie`.

## Spalten der Kartenliste {since=0.13.0}

Die Kartenliste zeigt Zustand, Fälligkeit, Intervall und wie oft eine Karte vergessen wurde. Unter **Spalten** blendest du Stabilität, Schwierigkeit, Wiederholungen und Schlagwörter dazu; die Wahl merkt sich dein Gerät. Ein Klick auf eine Überschrift sortiert nach dieser Spalte, ein zweiter absteigend, ein dritter zurück in die Reihenfolge des Anlegens. Neue Karten stehen beim Sortieren immer am Ende.

Über die [API](/api-and-webhooks) liefert `study.cards` mit `query` dieselbe Suche, `study.custom` die Karten einer benutzerdefinierten Sitzung.
