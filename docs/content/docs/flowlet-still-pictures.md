---
keywords: Flowlet, Standbild, veröffentlichen, Export, Druck, Vorlage, Kopie, snapshot
---

# Standbilder von Flowlets

Ein [Flowlet](/flowlets) läuft nur in Flowplan. Auf veröffentlichten Seiten, in Links, in Exporten (PDF, Word, Markdown, HTML) und im Ausdruck steht an seiner Stelle ein Standbild – oder, solange es keins gibt, sein Name mit dem Hinweis „Nur in Flowplan“.

## Ein Standbild aufnehmen {since=0.16.0}

::: steps

1. Drücke unter dem Block **Standbild aktualisieren**. Nach dem Veröffentlichen einer Seite fragt Flowplan auch von selbst, wenn ihre Flowlets noch keins haben.
2. Sieh dir die Vorschau an: Genau das sehen andere.
3. Bestätige mit **Standbild verwenden**.

:::

Das Standbild zeigt, was **du** gerade siehst – auch Datensätze, die andere nicht sehen dürfen. Es erscheint für alle, die die Seite veröffentlicht oder über einen Link öffnen, und in jedem Export. Es ändert sich nicht von selbst: Nimm es neu auf, wenn sich die Daten geändert haben, oder entferne es im selben Dialog mit **Standbild entfernen**.

Aufnehmen und entfernen können Personen, die die Seite bearbeiten dürfen, in Dokumenten, Journalen und Datensätzen. Der Knopf erscheint, wenn das Flowlet die Berechtigung `snapshot` hat und freigegeben ist. In verschlüsselten Bereichen gibt es keine Standbilder.

Der Zustand des Blocks, seine Datenquellen und sein Suchtext verlassen Flowplan auf veröffentlichten Seiten und Links nie. Bearbeitet jemand die Seite über einen Link, bleiben sie für die Mitglieder erhalten. Ist das Flowlet ausgeschaltet oder gesperrt, erscheint wieder nur sein Name.

## Kopien, Vorlagen und Importe {since=0.16.0}

| Was | Verknüpfte Datenbank | Standbild |
| --- | --- | --- |
| Seite dupliziert oder Arbeitsbereich importiert | Mitkopierte Datenbanken bleiben verbunden, andere Verknüpfungen sind leer. | Fehlt, bis du ein neues aufnimmst. |
| [Vorlage](/templates) | Nur die eigene Datenbank der Vorlage bleibt verbunden. | Fehlt. |
| Kopie einer veröffentlichten Seite | Leer, auch der Zustand des Blocks. | Fehlt. |

Der eigene Zustand des Blocks kommt in Kopien, Vorlagen und Importe mit.

## Ein Standbild liefern {since=0.16.0}

Für Entwickler: Trage `snapshot` bei den `grants` des Manifests ein und nenne dem SDK eine Funktion. Flowplan ruft sie auf, wenn jemand ein Standbild aufnimmt; sie gibt das Standbild, ein Promise oder `null` zurück.

```js
flowlet.snapshot.provide(() => ({
  parts: [
    { type: "heading", text: "Offene Aufgaben", level: 2 },
    { type: "list", items: [{ text: "Ankündigung schreiben", checked: false }] },
    { type: "bars", unit: "h", items: [{ label: "Montag", value: 3 }] },
  ],
}));
```

Ein Standbild besteht aus einfachen Teilen, nie aus HTML:

| `type` | Felder |
| --- | --- |
| `text` | `text`, `tone` (`normal`, `muted`, `strong`) |
| `heading` | `text`, `level` (1–3) |
| `list` | `items` (`text`, `checked`, `items` eine Ebene tief), `ordered` |
| `table` | `columns` (höchstens 20), `rows` (höchstens 200) aus Texten und Zahlen |
| `bars` | `items` (`label`, `value` ab 0), `title`, `unit` |
| `image` | `src` als Data-URI (PNG, JPEG oder WebP, kein SVG), `alt` |

Höchstens 100 KB, 100 Teile und 5 Bilder mit bis zu 4.096 Pixeln Kantenlänge. Unbekannte Felder lehnt Flowplan ab (`bad-snapshot`). Ein Flowlet kann von sich aus kein Standbild speichern: Ohne Anfrage antwortet Flowplan mit `not-requested`. Kommt zehn Sekunden lang keine Antwort, gilt das Flowlet als ohne Standbild.
