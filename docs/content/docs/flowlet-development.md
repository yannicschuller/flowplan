---
keywords: Flowlet CLI, Flowlet-Aktion, Flowlet-Ereignis, Workflow, MCP, Entwickler, Coding-Agent
---

# Flowlets entwickeln

Wie ein [Flowlet](/flowlets) mit Workflows und KI-Assistenten zusammenarbeitet und mit welchem Kommandozeilenwerkzeug du es baust, prüfst und veröffentlichst.

{since=0.16.0} Die Grundlagen – Manifest, Berechtigungen, SDK – stehen unter [Flowlets: für Entwickler](/flowlets#fuer-entwickler-ein-flowlet-bauen).

## Aktionen {since=0.16.0}

Eine Aktion erstellt oder ändert **einen Datensatz**. Sie ist eine Angabe im Manifest, kein Code: Flowplan führt sie selbst aus, ohne dass das Flowlet irgendwo geöffnet ist.

```json
"actions": {
  "add": {
    "name": "Eintrag hinzufügen",
    "source": "items",
    "op": "create",
    "inputs": { "title": { "name": "Titel", "type": "text", "required": true } },
    "values": { "title": { "input": "title" }, "done": { "value": false } }
  }
}
```

| Feld | Regel |
| --- | --- |
| `name`, `description` | Was man beim Auswählen der Aktion liest. |
| `source` | Eine der `dataSources` des Manifests. |
| `op` | `create` oder `update`. Braucht `records.create` oder `records.update` in `grants`. |
| `inputs` | Bis zu 20 Werte, die beim Aufruf übergeben werden, je mit `name`, `type` und `required`. |
| `values` | Was geschrieben wird, je Eigenschaft der Datenquelle: eine Eingabe (`{ "input": "title" }`) oder ein fester Wert (`{ "value": false }`). Fehlt eine freiwillige Eingabe, bleibt ihre Eigenschaft unverändert. |

Ein Manifest enthält höchstens 10 Aktionen. Löschen kann keine.

### In einem Workflow

Der Schritt **Flowlet-Aktion** führt eine Aktion in einem [Workflow](/workflows) aus:

::: steps

1. Wähle das Flowlet und eine seiner Aktionen.
2. Wähle die Datenbank und für jede Eigenschaft, die die Aktion schreibt, eine Eigenschaft dieser Datenbank. Gleichnamige werden vorgeschlagen.
3. Fülle die Eingaben aus, auf Wunsch mit Platzhaltern. Aktionen, die einen Datensatz ändern, nehmen den auslösenden oder den, den du nennst.

:::

Sie läuft mit den Rechten der Person, als die der Workflow läuft. Die Ausgabe ist der `record`. Ein Probelauf zeigt nur, was geschrieben würde.

### Für KI-Assistenten

Über [MCP](/mcp) listet `list_flowlet_actions` die Aktionen eines Arbeitsbereichs, `run_flowlet_action` führt eine aus – mit einem Schreib-Token und den Rechten der Person, der es gehört. Der Aufruf nennt die Datenbank, die Eigenschaften, die Eingaben und bei Änderungen den Datensatz.

## Ereignisse {since=0.16.0}

Ein Flowlet meldet ein Ereignis, ein Workflow startet. Nenne es im Manifest, zusammen mit der Berechtigung `workflow.trigger`:

```json
"events": {
  "completed": {
    "name": "Eintrag erledigt",
    "values": { "title": { "name": "Titel", "type": "text", "required": true } }
  }
}
```

```js
await flowlet.emit("completed", { title: "Papier bestellen" });
```

Der Auslöser **Flowlet-Ereignis** eines Workflows nennt das Flowlet und das Ereignis und wo es zählt: im ganzen Arbeitsbereich, in einem Bereich oder unterhalb einer Seite. Ein Ereignis von der Startseite hat keine Seite, dort passt nur der ganze Arbeitsbereich. Die Ausgaben des Auslösers sind `event`, `values`, `page` und `actor`.

- Höchstens 10 Ereignisse mit je 20 Werten; die Werte eines Ereignisses zusammen höchstens 10 KB.
- Höchstens 10 Ereignisse je Minute, Person und Ort. Weitere werden mit einem Fehler abgelehnt.
- Nur wer die Seite bearbeiten darf (auf der Startseite: den Arbeitsbereich), meldet Ereignisse, nie Betrachter und Gäste und nie aus einem [verschlüsselten Bereich](/encrypted-spaces).
- Das Flowlet erfährt nicht, ob ein Workflow gestartet ist.
- Die Werte kommen aus dem Code des Flowlets. Ein Workflow behandelt sie wie Daten von außen: Sie dürfen Texte und Eigenschaften füllen, aber nicht bestimmen, welcher Datensatz geändert wird oder wer eine Nachricht bekommt, außer die Einstellungen des Workflows erlauben es.

**Vermeide Schleifen.** Melde ein Ereignis, wenn jemand etwas getan hat, nicht aus einem Abonnement oder beim Laden. Ein Workflow startet sich durch eigene Änderungen nie selbst. Ein Flowlet, das von einer Änderung hört und sie wieder als Ereignis meldet, startet aber einen neuen Lauf. Das bremst nur die Grenze von 10 je Minute.

## Was immer gilt {since=0.16.0}

Aktionen und Ereignisse brauchen ein aktives, eingeschaltetes Flowlet, dessen Berechtigungen jemand für genau diese Version [freigegeben](/flowlets#einfuegen-freigeben-und-verknuepfen) hat. Nach einem Update, das nach mehr fragt, schlagen sie fehl, bis es wieder freigegeben ist. Nichts geht über die Rechte der Person hinaus: Verborgene Eigenschaften und private Datensätze bleiben unerreichbar, verschlüsselte Bereiche und Seiten hinter einer PIN sind zu.

## Das Kommandozeilenwerkzeug {since=0.16.0}

`flowlet` braucht Node.js 20.15 oder neuer und sonst nichts. Es liegt im Repository und ist noch nicht auf npm:

```sh
git clone https://github.com/yannicschuller/flowplan
alias flowlet="node $PWD/flowplan/sdk/flowlet-cli/bin/flowlet.mjs"
flowlet init mein-flowlet
flowlet dev mein-flowlet
```

| Befehl | Was er tut |
| --- | --- |
| `flowlet init [Ordner]` | Legt ein laufendes Flowlet mit Datensätzen, zwei Aktionen und einem Ereignis an. `--name` gibt ihm einen Namen. |
| `flowlet dev [Ordner]` | Zeigt es auf `http://127.0.0.1:4870` mit Beispieldaten und lädt neu, wenn sich eine Datei ändert. `--port` nimmt einen anderen Port. |
| `flowlet check [Ordner]` | Prüft es mit den Regeln des Servers und zeigt, was der Rahmen blockieren wird. |
| `flowlet pack [Ordner]` | Schreibt das ZIP zum [Hochladen](/flowlets#ein-flowlet-hochladen). `--out` nennt die Datei. |
| `flowlet publish [Ordner]` | Lädt es direkt hoch. |

`dev` nutzt dieselbe Abschottung, dieselbe Richtlinie und dasselbe SDK wie Flowplan. Oben wechselst du zwischen hell und dunkel, hohem Kontrast, nur lesen und nicht verknüpft; an der Seite führst du die Aktionen aus und siehst jede Nachricht. Es lauscht nur auf deinem Computer und antwortet keiner anderen Website.

Versteckte Dateien, `node_modules`, `package.json`, ZIPs und Verknüpfungen kommen nie ins Paket.

### Veröffentlichen

```sh
flowlet publish mein-flowlet --server https://flowplan.example.com --workspace <ID des Arbeitsbereichs>
```

`publish` braucht ein persönliches [API-Token](/api-and-webhooks) mit Schreibrecht von jemandem, der Flowlets erstellen darf. Es kommt aus `FLOWPLAN_TOKEN`; ohne die Variable fragt das Werkzeug danach und zeigt nichts von dem, was du tippst. **Als Argument wird es abgelehnt**, denn es bliebe im Verlauf deiner Shell. Es geht nur an den Server, den du nennst, und nur über HTTPS (oder an deinen eigenen Computer).

Der erste Aufruf legt das Flowlet an; es ist sofort aktiv und wartet auf seine Freigabe. Jeder weitere fügt eine Version hinzu, die du unter **Einstellungen → Block-Erweiterungen** aktivierst. Zu welchem Flowlet der Ordner gehört, steht in `.flowlet.json`, ohne das Token. `--flowlet <ID>` nennt ein anderes, `--new` legt ein neues an.

### Mit einem Coding-Agenten

`sdk/flowlet-cli/SKILL.md` erklärt all das Coding-Agenten wie Claude Code: die Schritte, die Regeln des Rahmens und den Umgang mit dem Token. Kopiere die Datei zu den Skills deines Projekts oder lass den Agenten sie lesen.
