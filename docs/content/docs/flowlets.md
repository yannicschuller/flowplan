---
keywords: Flowlet, eigener Block, Erweiterung, SDK, Entwickler, Verknüpfung
---

# Flowlets

Flowlets sind eigene Blöcke, deren Code Flowplan selbst ausliefert: eine Aufgabenliste an einer Datenbank, eine Abstimmungstafel, ein kleines Dashboard. Du lädst ein Flowlet als ZIP hoch, fügst es mit `/Flowlet` ein, verknüpfst es mit einer Datenbank – und es liest und ändert Einträge, immer nur mit den Rechten der Person, die liest.

{since=0.16.0} Flowlets sind die nächste Version der [Block-Erweiterungen](/plugins): Diese laufen unverändert weiter auf ihrer eigenen Adresse, Flowlets brauchen keinen eigenen Server.

Statt ein ZIP hochzuladen, kannst du ein Flowlet auch im [Flowlet-Editor](/flowlet-editor) schreiben, mit Live-Vorschau, Versionen und KI.

## Ein Flowlet hochladen {since=0.16.0}

::: steps

1. Unter **Einstellungen → Block-Erweiterungen → Flowlets** wählst du **ZIP hochladen**. Das dürfen die Eigentümer des Arbeitsbereichs und Mitglieder einer Gruppe mit dem Recht **Flowlets erstellen** (**Einstellungen → Gruppen & Rechte →** eine Gruppe → **Rechte der Gruppe**).
2. Flowplan prüft das ZIP und zeigt das Flowlet als Karte: seine Blöcke, wonach es fragt, seinen Netzwerkzugriff und seine Versionen.
3. **Neue Version hochladen** fügt eine Version hinzu. Versionen ändern sich nie und heißen nach dem SHA-256 ihrer Dateien; **Aktivieren** wählt, welche lädt, **Löschen** entfernt eine inaktive.

:::

**Aktiv** schaltet ein Flowlet aus: Seine Blöcke zeigen dann nur ihren Text, seine Dateien werden nicht mehr ausgeliefert. Das Papierkorb-Symbol entfernt es mit allen Versionen.

Fertige Flowlets anderer gibt es im [Marketplace](/marketplace#flowlets): geprüft, signiert und mit einem Klick übernommen. Dort veröffentlichst du auch eigene.

## Einfügen, freigeben und verknüpfen {since=0.16.0}

::: steps

1. Tippe in einer Seite `/Flowlet` und wähle einen Block.
2. Der Block zeigt, wonach das Flowlet fragt. **Erlauben** gibt es für diese Version frei – einmal für den Arbeitsbereich. Freiwillige Berechtigungen (etwa deinen Namen zu sehen) gelten nur angehakt. Wer nur ansieht, sieht einen Hinweis, bis jemand freigibt, der die Seite bearbeiten darf. Gäste geben nichts frei, auch nicht auf Seiten, die sie bearbeiten dürfen. {since=0.17.1}
3. **Datenquellen** in der Fußzeile des Blocks: Wähle je Datenquelle eine Datenbank, optional eine Ansicht (ihr Filter und ihre Sortierung gelten) und für jede Eigenschaft, die das Flowlet nennt, eine Eigenschaft der Datenbank. Gleichnamige werden vorgeschlagen.

:::

Eine spätere Version, die nach nichts Neuem fragt, lädt ohne Rückfrage. Eine, die nach mehr fragt, wartet auf eine neue Freigabe und lädt bis dahin nicht.

## Auf der Startseite {since=0.16.0}

Der Block eines Flowlets geht auch als [Widget der Startseite](/home-widgets#flowlets): Unter **Anpassen → Widget hinzufügen** ist jeder Block der Flowlets des Arbeitsbereichs eine Kachel in der Gruppe **Flowlets**. Das Widget läuft im selben Rahmen mit denselben Prüfungen wie in einem Dokument, und die Freigabe ist dieselbe, einmal je Version für den Arbeitsbereich.

Was anders ist als auf einer Seite:

- Es gibt keine Seite: Ein Flowlet mit `page.read` erfährt auf der Startseite keinen Titel. `user.self` zeigt deinen eigenen Namen, wie in einem Dokument.
- Einträge werden nur mit deinen Rechten gelesen und geändert. Datenquellen verknüpfst du im Widget selbst; die Verknüpfung gehört zu deiner Startseite.
- Sein Zustand liegt in deiner Startseite, höchstens 4.000 Byte. Eine Vorlage des Arbeitsbereichs für die Startseite gibt das Flowlet und seine Verknüpfungen weiter, nie den Zustand.
- Freigeben und Einträge oder den Zustand ändern braucht Bearbeitungsrechte im Arbeitsbereich; wer nur ansieht und Gäste lesen nur.

Entfernt, ausgeschaltet oder gesperrt zeigt das Widget stattdessen einen kurzen Hinweis und behält seine Einstellungen, bis das Flowlet zurück ist.

## Auf Dashboards, in Datenbanken und auf Whiteboards {since=0.16.0}

Ein Flowlet nennt für jeden seiner Blöcke die Orte, für die er gemacht ist; nur dort wird er angeboten. Freigabe, Rahmen und deine Rechte sind überall dieselben.

| Ort | So fügst du es hinzu |
| --- | --- |
| [Dashboard](/dashboards) | **Bearbeiten → Kachel hinzufügen**, Art **Flowlet**. |
| Datenbank | **Ansicht hinzufügen → Flowlet**. Die Ansicht selbst ist die erste Datenquelle: Ihr Filter und ihre Sortierung, deine eigenen Filter und die Suche gelten, bevor das Flowlet die Einträge bekommt. Welche Eigenschaft welche ist, stellst du unter **Datenquellen** ein. |
| Eintrag | In den Einstellungen einer Flowlet-Ansicht: **Auch in jedem Eintrag zeigen**. Wird angeboten, wenn das Flowlet dafür gemacht ist. {since=0.18.0} |
| [Whiteboard](/whiteboards) | **+ → Flowlet** (am Handy unter **Weitere Werkzeuge**). |

- **In einer Karte** der Startseite oder eines Dashboards gehören Rahmen und Titel der Karte. Zeigt dein Flowlet selbst eine Überschrift, blende sie dort aus: `flowlet.context()` nennt den Ort als `surface` (`home`, `dashboard`). {since=0.17.0}
- **In einem Eintrag** steht das Flowlet unter den Eigenschaften und bekommt nur diesen Eintrag, egal was die Ansicht filtert. Es nutzt die Einstellungen der Ansicht; geändert werden sie dort. {since=0.18.0}
- **Auf einem Whiteboard** zeigt das Flowlet nur an, bis du **Bedienen** drückst oder es doppelt anklickst: Verschieben, Zoomen, Auswählen und der Pencil gehören dem Board. **Esc**, ein Klick daneben oder ein anderes Werkzeug beendet es. Flowlets außerhalb des Bildes werden nach ein paar Sekunden entladen, und höchstens 12 laufen gleichzeitig.
- **Der Zustand** ist höchstens 16 KB groß je Kachel, Ansicht oder Element. Ihn zu ändern braucht Bearbeitungsrechte an der Seite; auf einem Whiteboard ist er kein Schritt von „Rückgängig“.
- **Ohne Konto** gibt es keinen Rahmen: Wer einen Link oder eine Veröffentlichung besucht, sieht höchstens den Namen; [Standbilder](/flowlet-still-pictures) gibt es nur für Blöcke in Dokumenten und Einträgen. [Bildschirme](/displays) lassen Flowlets weg. In verknüpften Datenbanken gibt es keine Flowlet-Ansichten.
- Eine ältere App zeigt einen Platzhalter und behält die Einstellungen.

## Was ein Flowlet darf – und was nicht {since=0.16.0}

| Berechtigung | Bedeutung |
| --- | --- |
| `records.read` | Einträge der verknüpften Datenbanken lesen – nur die zugeordneten Eigenschaften. |
| `records.subscribe` | Mitbekommen, wenn sich diese Einträge ändern. |
| `records.update` | Zugeordnete Eigenschaften von Einträgen ändern. |
| `records.create` | Einträge anlegen. |
| `snapshot` | Ein [Standbild](/flowlet-still-pictures) für veröffentlichte Seiten und Exporte liefern, wenn jemand es anfordert. |
| `page.read` | Der Titel der Seite, auf der der Block steht. |
| `workflow.trigger` | [Workflows](/flowlet-development#ereignisse) mit den Ereignissen starten, die das Manifest nennt. |
| `user.self` | Kennung und Name der lesenden Person – freiwillig, nur angehakt. |
| `live` | Kurze Nachrichten an andere, die denselben Block offen haben. |
| `network:https://…` | Anfragen an diesen Ursprung (siehe unten). |

Einträge löschen geht nicht – eine solche Berechtigung gibt es nicht.

Alles läuft mit den Rechten der lesenden Person: Private Einträge und Eigenschaften mit Leseregel werden nie gesendet, Eigenschaften, die jemand nicht ändern darf, bleiben unverändert, wer nur ansieht, liest nur. Der eigene Zustand des Blocks (höchstens 64 KB) liegt in der Seite und ändert sich nur durch Personen mit Bearbeitungsrecht. Auf [veröffentlichten Seiten](/publishing), in Links und Exporten läuft ein Flowlet nicht: Dort steht sein [Standbild](/flowlet-still-pictures).

### Sicherheitsmodell

- Die Dateien kommen von `/ext/<flowlet>/<version>/…` mit einer eigenen Richtlinie: `sandbox allow-scripts` (ein anonymer Ursprung – keine Cookies, kein Speicher, kein Zugriff auf die Seite drumherum), nur in einen Rahmen ausgeliefert, nie als eigene Seite in einem Tab; Skripte, Stile, Bilder und Schriften nur vom Pfad der Version und des SDK, keine Formulare, eingebettet nur von Flowplan.
- Der Rahmen hat `sandbox="allow-scripts"` und nie `allow-same-origin`. Jede Nachricht wird auf Absender, Form und die Nonce des Handshakes geprüft; mehr als 60 pro Sekunde werden verworfen.
- Der Server prüft jede Anfrage nach Einträgen erneut: die freigegebenen Berechtigungen der aktiven Version, die verknüpfte Datenbank im selben Arbeitsbereich, die zugeordneten Eigenschaften und die Rechte der lesenden Person.
- Eine Adresse zu öffnen fragt immer erst die lesende Person und zeigt sie vollständig.

### Netzwerkzugriff

Standardmäßig aus. Ein Flowlet erreicht einen Ursprung nur, wenn sein Manifest danach fragt, die Freigabe ihn umfasst und die Administration ihn unter **Einstellungen → Instanz → Erweiterungen & Domains → Flowlets → Erlaubte Netzwerkziele** einträgt. `FLOWLETS_NETWORK=off` hält jedes Flowlet vom Netz fern, `FLOWLETS=off` schaltet Flowlets ganz ab. Dort **sperrt** die Administration auch ein einzelnes Flowlet für die ganze Instanz.

`FLOWPLAN_EXTENSION_ORIGIN` (etwa `https://ext.example.org`) liefert die Dateien zusätzlich von einem eigenen Ursprung aus; dieser Host beantwortet dann nur `/ext/`. Siehe [Konfiguration](/configuration-integrations#integrationen).

## Grenzen {since=0.16.0}

| Was | Grenze |
| --- | --- |
| ZIP | 5 MB |
| Dateien | 200, je höchstens 2 MB, entpackt 10 MB |
| Dateitypen | `html`, `js`, `mjs`, `css`, `json`, `map`, `txt`, `md`, `svg`, `png`, `jpg`, `gif`, `webp`, `avif`, `ico`, `woff`, `woff2`, `wasm` |
| Versionen | 50 je Flowlet; 50 Erweiterungen und Flowlets je Arbeitsbereich |
| Einträge | 100 je Seite (standardmäßig 50), blätterbar bis 10.000 |
| Zustand des Blocks | 64 KB (16 KB auf Dashboards, in Datenbankansichten und auf Whiteboards; 4.000 Byte in einem Widget der Startseite) |
| Live-Nachrichten | je 2 KB, 10 pro Sekunde und Block, 100 Rahmen je Block |

## Für Entwickler: ein Flowlet bauen {since=0.16.0}

Ein vollständiges Beispiel – eine Aufgabenliste, die liest, abhakt und anlegt – liegt im Repository unter `examples/flowlet-tasks/`. Packe die Dateien des Ordners in ein ZIP und lade es hoch. Einfacher geht es mit dem [Kommandozeilenwerkzeug](/flowlet-development#das-kommandozeilenwerkzeug), mit Vorschau und Prüfung.

### Das Manifest

`flowplan-plugin.json` oben im ZIP (ein einzelner Ordner um alles herum ist in Ordnung):

```json
{
  "manifestVersion": 2,
  "name": "Task list",
  "version": "1.0.0",
  "entry": "index.html",
  "blocks": [{ "type": "tasks", "label": "Task list", "icon": "✅", "dataSources": ["tasks"] }],
  "dataSources": {
    "tasks": {
      "name": "Tasks",
      "properties": {
        "title": { "name": "Title", "type": "text", "required": true },
        "done": { "name": "Done", "type": "checkbox", "required": true }
      }
    }
  },
  "grants": ["records.read", "records.subscribe", "records.update", "records.create"],
  "size": { "height": 220, "maxHeight": 800 }
}
```

| Feld | Regel |
| --- | --- |
| `manifestVersion` | Immer `2`. |
| `name`, `version`, `description`, `size`, `settings` | Wie bei [Block-Erweiterungen](/plugins#das-manifest). |
| `entry` | Pfad der Seite im Paket; ein Block kann einen eigenen `entry` haben. |
| `blocks[].dataSources` | Die Datenquellen, die der Block nutzt (Standard: alle). |
| `blocks[].surfaces` | Wo der Block stehen kann: `page`, `home` (beide als Standard), `dashboard`, `database`, `record` (zusammen mit `database`, ab 0.18.0), `whiteboard`. |
| `dataSources` | Bis zu 5, je mit `name` und 1–30 `properties` der Typen `text`, `number`, `checkbox`, `select`, `multiSelect`, `date`, `url`, `person`. |
| `grants` | Die Berechtigungen oben; Berechtigungen für Einträge brauchen eine Datenquelle. |
| `actions`, `events` | Für Workflows und KI-Assistenten: [Flowlets entwickeln](/flowlet-development). |

### Das SDK

Binde das SDK und sein Stylesheet ein, die Flowplan neben jedem Flowlet ausliefert:

```html
<link rel="stylesheet" href="/ext/sdk/1/flowlet.css" />
<script src="/ext/sdk/1/flowlet.js"></script>
<script src="app.js"></script>
```

Keine Inline-Skripte oder -Stile: Die Richtlinie erlaubt nur Dateien. Das Stylesheet bringt Klassen (`fp-button`, `fp-input`, `fp-card`, `fp-muted`) und Flowplans Design-Tokens als CSS-Variablen (`--fp-bg`, `--fp-text`, `--fp-accent`, `--fp-border` …), die hellem und dunklem Modus, Kontrast und der Akzentfarbe des Arbeitsbereichs folgen.

{since=0.18.0} **Abstand zum Rahmen:** Der Rahmen um ein Flowlet hat keinen Innenabstand, dein Stylesheet gibt ihn: `body { padding: 12px; }`. Auf der Startseite und auf Dashboards hat die Karte schon einen, dort reichen `2px`; den Ort nennt `info.context.surface` aus `flowlet.ready` (`home`, `dashboard`). Die Vorlage für neue Flowlets und das Beispiel bringen beides mit.

| Aufruf | Was er tut |
| --- | --- |
| `flowlet.ready` | Promise des Handshakes: `blockType`, `readOnly`, `grants`, `settings`, `context`, `bindings` (je Datenquelle `bound` und die zugeordneten `properties`), `data`. |
| `flowlet.on("data" \| "context", fn)` | Zustand des Blocks woanders geändert; Thema, Kontrast oder Sprache geändert. Gibt eine Funktion zum Beenden zurück. |
| `flowlet.state.get()`, `.set(data, text)`, `.patch(ops, text)` | Der Zustand des Blocks. `ops`: `{ op: "set" \| "delete" \| "merge", path: [...], value }`. `text` geht in die Suche. |
| `flowlet.records.query(source, query)` | `{ records: [{ id, values }], total, cursor, colors }`. `query`: `filter` (`{ join, rules: [{ property, op, value }] }`), `sort` (`[{ property, direction }]`), `limit`, `cursor`. `colors` nennt je Auswahl-Eigenschaft die Farbe der vorkommenden Werte (`{ kind: { Fest: "purple" } }`), im CSS `var(--fp-color-purple)`. {since=0.18.0} |
| `flowlet.records.subscribe(source, query, fn)` | Wie `query`, danach bei jeder Änderung erneut. Gibt eine Funktion zum Beenden zurück. |
| `flowlet.records.update(source, id, values)`, `.create(source, values)` | Der geänderte oder neue Eintrag. |
| `flowlet.emit(event, values)` | Meldet ein [Ereignis](/flowlet-development#ereignisse) an Workflows. |
| `flowlet.live.send(data)`, `.on(fn)` | Mit Berechtigung `live`: eine kurze Nachricht an die anderen, die denselben Block offen haben; `fn` bekommt `{ from: { id }, data }`. |
| `flowlet.context()` | Thema, Sprache, `surface` (der Ort) und mit Berechtigung `page` und `user`. |
| `flowlet.snapshot.provide(fn)` | Die Funktion, die das [Standbild](/flowlet-still-pictures#ein-standbild-liefern) liefert. |
| `flowlet.openPage(id)`, `.openRecord(source, id)` | Öffnet eine Seite oder einen Eintrag. Ein Eintrag zeigt sich über der aktuellen Seite {since=0.18.0}, außer seine Datenbank öffnet sie daneben oder als Seite. |
| `flowlet.openUrl(url)` | Öffnet eine `http(s)`-Adresse, nachdem die lesende Person bestätigt. |
| `flowlet.toast(text, "info" \| "error")` | Eine kurze Meldung in Flowplan. |

Live-Nachrichten sind für Flüchtiges – Mauszeiger, „schreibt gerade“, ein gestarteter Timer. Sie werden nie gespeichert, und `from.id` ist eine zufällige Kennung je offenem Rahmen, keine Person. Was bleiben soll, gehört in den Zustand oder in Einträge.

Filteroperatoren: `eq`, `neq`, `contains`, `not_contains`, `gt`, `gte`, `lt`, `lte`, `empty`, `notempty`, `checked`, `unchecked`, `any_of`, `none_of`, `before`, `after`. Filtern und sortieren lässt sich nur nach zugeordneten Eigenschaften. Die Höhe passt sich von selbst an.

Ohne SDK spricht der Rahmen `flowplan-plugin/2` direkt: Nach `init` (mit der Nonce) antwortet er `ready`; Anfragen sind `state.get`, `state.set`, `state.patch`, `context.get`, `records.query`, `records.subscribe`, `records.unsubscribe`, `records.update`, `records.create`, `event.emit`, `snapshot.set`, `page.open`, `url.open`, `live.send` und `toast`, jeweils mit einer `id`; Antworten sind `response`-Nachrichten wie in Protokoll 1.
