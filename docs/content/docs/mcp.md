---
keywords: MCP, Claude, ChatGPT, Cursor, KI-Assistent, Model Context Protocol
---

# MCP: KI-Assistenten

Verbinde Claude, ChatGPT und andere KI-Assistenten über das Model Context Protocol (MCP) mit deinem Flowplan. Sie suchen, lesen und schreiben mit genau deinen Rechten und nicht mehr.

Suchst du stattdessen diese Doku in deinem Assistenten? Das steht unter [Flowplan-Doku in deiner KI](/docs-in-your-ai).

Neben der optionalen [eingebauten KI](/ai) kannst du über MCP den Assistenten anbinden, den *du* wählst. Er arbeitet mit deinen Seiten, Datenbanken und Aufgaben. Er sieht nur, was du in Flowplan sehen kannst.

## Einrichten

Es gibt zwei Wege: ChatGPT und andere Apps mit OAuth [verbindest du per Anmeldung](#per-anmeldung-verbinden) {since=0.17.1}. Für alle anderen legst du ein persönliches API-Token an:

::: steps

1. Lege unter **Einstellungen → API & KI-Assistenten** ein [persönliches API-Token](/api-and-webhooks) für den Assistenten an. Wähle **Nur lesen**, wenn der Assistent nur suchen und lesen soll. Wähle **Lesen und schreiben**, wenn er auch Seiten und Datensätze anlegen soll.
2. Kopiere die Adresse unter **KI-Assistenten (MCP)**. Sie besteht aus deiner Flowplan-Adresse und `/api/mcp`, zum Beispiel `https://flowplan.example.com/api/mcp`.
3. Trage beides in deinen Client ein (Beispiele unten). Die Einstellungsseite zeigt für jeden Client eine fertige Konfiguration und setzt ein gerade erstelltes Token gleich ein.

:::

Nimm für jeden Assistenten ein eigenes Token. So siehst du, wann welcher zuletzt zugegriffen hat, und kannst einen widerrufen, ohne die anderen zu treffen.

## Per Anmeldung verbinden

{since=0.17.1} Apps wie ChatGPT brauchen kein Token. Du gibst ihnen nur die Adresse und meldest dich mit deinem Konto an.

::: steps

1. Füge in der App die Adresse `https://flowplan.example.com/api/mcp` hinzu. Deine genaue Adresse steht unter **Einstellungen → API & KI-Assistenten → KI-Assistenten (MCP)**.
2. Die App öffnet Flowplan im Browser. Melde dich an wie immer: mit Passwort, Passkey, zweitem Faktor oder SSO. Bist du schon angemeldet, entfällt das.
3. Flowplan fragt, ob die App zugreifen darf. Prüfe die Adresse, zu der es danach zurückgeht. Den Namen hat die App selbst angegeben.
4. Wähle **Nur lesen** oder **Lesen und schreiben** und klicke auf **Zugriff erlauben**.

:::

Nur lesen ist vorausgewählt. Braucht die App später mehr, verbinde sie noch einmal und wähle **Lesen und schreiben**.

Alle Apps stehen unter **Einstellungen → API & KI-Assistenten → Verbundene Apps** (sichtbar in jeder Stufe, sobald eine App verbunden ist): mit Name, Rechten, seit wann sie verbunden sind und wann sie zuletzt zugegriffen haben. **Trennen** beendet den Zugriff sofort. Benutzt eine App ihn 90 Tage lang nicht, endet er von selbst.

Deine Flowplan-Adresse braucht dafür https, und die App muss sie erreichen können. Bei ChatGPT heißt das: aus dem Internet.

### Für Administratoren

Das Verbinden per Anmeldung ist anfangs an. Du schaltest es unter **Einstellungen → Instanz → Erweiterungen & Domains → Verbundene Apps** aus. Dann haben verbundene Apps keinen Zugriff mehr. Sie bleiben gespeichert und gehen nach dem Einschalten wieder. Persönliche API-Tokens betrifft das nicht.

Verbundene Apps aller Personen siehst und trennst du unter **Angriffe & Vorfälle → Offene Zugänge**. Verbinden und Trennen stehen in den Sicherheitsereignissen.

Vor Flowplan muss der Reverse Proxy auch `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`, `/oauth/authorize` und `/api/oauth/` durchlassen. Fragt er selbst nach einer Anmeldung, nimm `/.well-known/…`, `/api/oauth/` und `/api/mcp` davon aus.

## Clients einrichten

### Claude Code

```bash
claude mcp add --transport http flowplan https://flowplan.example.com/api/mcp \
  --header "Authorization: Bearer fp_…"
```

Mit `--scope user` steht die Verbindung in all deinen Projekten bereit. In Claude Code zeigt `/mcp` die Verbindung und ihre Werkzeuge.

### Claude Desktop

Claude Desktop verbindet sich mit entfernten MCP-Servern, die ein Token verwenden, über die kleine Brücke `mcp-remote`, die Node.js benötigt. Öffne **Einstellungen → Entwickler → Konfiguration bearbeiten**, trage Folgendes in `claude_desktop_config.json` ein und starte Claude neu:

```json
{
  "mcpServers": {
    "flowplan": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://flowplan.example.com/api/mcp", "--header", "Authorization:${FLOWPLAN_AUTH}"],
      "env": { "FLOWPLAN_AUTH": "Bearer fp_…" }
    }
  }
}
```

Das Token steht in `env` und nicht in `args`: So taucht es nicht in der Prozessliste auf.

### ChatGPT

In ChatGPT gibt es eigene MCP-Konnektoren im **Entwicklermodus**, je nach Tarif und Workspace-Einstellungen. Lege unter **Einstellungen → Apps & Konnektoren** einen neuen Konnektor mit der Adresse `https://flowplan.example.com/api/mcp` an und wähle als Authentifizierung **OAuth**. Eine Client-ID oder ein Geheimnis trägst du nicht ein. ChatGPT öffnet dann Flowplan, und du [erlaubst den Zugriff](#per-anmeldung-verbinden). {since=0.17.1}

Die Namen der Menüs in ChatGPT ändern sich gelegentlich. Schreibe nie ein Token in die Adresse: Adressen landen in Protokollen.

### Cursor, VS Code, Windsurf und andere

Clients, die Streamable HTTP sprechen und eigene Kopfzeilen erlauben, nutzen diese Konfiguration (die genaue Datei hängt vom Client ab, z. B. `.cursor/mcp.json` oder `.vscode/mcp.json`):

```json
{
  "mcpServers": {
    "flowplan": {
      "type": "http",
      "url": "https://flowplan.example.com/api/mcp",
      "headers": { "Authorization": "Bearer fp_…" }
    }
  }
}
```

## Werkzeuge

| Werkzeug | Was es tut | Token |
| --- | --- | --- |
| `list_workspaces` | Deine Arbeitsbereiche mit deiner Rolle und den Bereichen, die du siehst | Lesen |
| `list_pages` | Seiten eines Arbeitsbereichs, optional in einem Bereich oder unter einer Seite | Lesen |
| `get_library` | Ein Bereich als [Bibliothek](/library#bereich-als-bibliothek): Bücher, Kapitel und Seiten, die du lesen darfst, mit ihren Zahlen {since=0.10.0}; mit `workspaceId` statt `spaceId` alle Regale des Arbeitsbereichs, deine eigenen und die geteilten, und „Weiterlesen“ {since=0.11.0} | Lesen |
| `search_library` | Sucht in allen Regalen der [Bibliothek](/library#in-allen-regalen-suchen) und ordnet die Treffer nach Ebene: Regale, Bücher, Kapitel, Seiten und Inhalte mit Ausschnitt {since=0.11.0} | Lesen |
| `search` | Volltextsuche über Seiten, Datensätze, Kommentare und Dateiinhalte; versteht auch #Tag, OR, NOT, created_by:, created:, type:, in:, title: | Lesen |
| `list_collections` | Sammlungen eines Arbeitsbereichs (eigene und geteilte) mit ihrer Abfrage | Lesen |
| `run_collection` | Die Seiten und Datensätze, die jetzt zu einer Sammlung passen, mit deinen Rechten | Lesen |
| `read_page` | Eine Seite als Markdown; Datenbanken mit ihren Datensätzen, Whiteboards mit ihren Racks, Geräten, Ports und Kabeln; Erwähnungen, Status, Linkkarten, Spalten und Einbettungen als [Direktiven](/mcp-blocks) {since=0.13.3}; lange Texte in Teilen von 100.000 Zeichen (`offset`), Datenbanken 50 Datensätze je Aufruf (`recordOffset`, `recordLimit`) {since=0.16.0} | Lesen |
| `read_whiteboard` | Die [Elemente eines Whiteboards](/mcp-blocks#whiteboards) mit ihren IDs {since=0.13.3} | Lesen |
| `render_whiteboard` | Ein [Whiteboard](/mcp-blocks#whiteboards) als Bild {since=0.17.0} | Lesen |
| `query_database` | Datensätze mit Eigenschaften nach Namen, Eigenschaftsdefinitionen, Ansichten; Textfilter, eine gespeicherte Ansicht, Blättern | Lesen |
| `get_record` | Ein Datensatz mit allen Eigenschaften und seinem Datensatzdokument | Lesen |
| `record_activity` | Wer welche Eigenschaft eines Datensatzes wann geändert hat (alt → neu), wie im Reiter [**Aktivität**](/databases) {since=0.14.3} | Lesen |
| `my_tasks` | Deine Aufgaben aus Dokumenten und Datensätzen, mit Fälligkeit | Lesen |
| `get_diagnostics` | Version, Kanal, Build und Build-Datum der Instanz mit einer Zeile für einen [Fehlerbericht](/troubleshooting#was-in-einen-fehlerbericht-gehoert); mit einem Token immer ohne die Admin-Angaben {since=0.12.2} | Lesen |
| `study_decks` | Deine [Lernkarten-Stapel](/flashcards-app) eines Arbeitsbereichs mit dem, was heute noch zu lernen ist | Lesen |
| `optimize_flashcard_parameters` | Passt die FSRS-Parameter eines [Lernkarten-Stapels](/flashcards-optimize) (oder eines Teils davon) an deine Wertungen an und empfiehlt eine Behaltensrate mit der Arbeit je Rate; speichert nichts {since=0.11.0} | Lesen |
| `create_page` | Neues Dokument, neue Datenbank oder neues Whiteboard; Dokumente können mit Markdown-Inhalt beginnen, Datenbanken mit eigenen Eigenschaften {since=0.13.2}, Whiteboards aus Mermaid oder einem JSON Canvas {since=0.13.3} | Schreiben |
| `add_whiteboard_items`, `update_whiteboard_items`, `remove_whiteboard_items` | Haftnotizen, Text, Formen, Verbinder, Rahmen und Linkkarten auf einem [Whiteboard](/mcp-blocks#whiteboards) hinzufügen, ändern und entfernen {since=0.13.3} | Schreiben |
| `append_to_page` | Hängt Markdown ans Ende eines Dokuments an | Schreiben |
| `update_page` | Ändert Titel und Emoji eines Dokuments, ersetzt seinen Text oder einen Abschnitt oder hängt an {since=0.9.8} | Schreiben |
| `set_page_properties` | Setzt [Tags und Eigenschaften einer Seite](/mcp-tools#tags-und-eigenschaften-einer-seite) {since=0.17.0} | Schreiben |
| `list_tags`, `manage_tags` | Listen [Tags](/mcp-tools#tags-aufraeumen) mit ihrer Verwendung; führen mehrere zusammen, löschen sie oder ändern ihren Geltungsbereich {since=0.17.1} | Lesen, Schreiben |
| `move_page` | Verschiebt eine Seite unter eine andere Seite oder einen Datensatz, an den Anfang eines Bereichs oder neben eine Seite {since=0.9.8} | Schreiben |
| `duplicate_page` | Kopiert eine Seite samt Unterseiten und Datensätzen, direkt hinter das Original {since=0.16.0} | Schreiben |
| `trash_page` | Legt eine Seite samt Unterseiten in den Papierkorb {since=0.9.8} | Schreiben |
| `set_task` | Hakt eine Aufgabe ab oder wieder auf, setzt Status, Fälligkeit und zugewiesene Person {since=0.9.8} | Schreiben |
| `create_record` | Neuer Datensatz; Eigenschaften nach Namen, optional mit Datensatzdokument (`document`, Markdown) | Schreiben |
| `update_record` | Ändert einzelne Eigenschaften und/oder das Datensatzdokument eines Datensatzes | Schreiben |
| `trash_record` | Legt einen Datensatz in den Papierkorb {since=0.9.8} | Schreiben |
| `add_property`, `update_property`, `delete_property` | Eigenschaften einer Datenbank anlegen, ändern und löschen {since=0.13.2} | Schreiben |
| `set_view` | Ansichten einer Datenbank anlegen, ändern und löschen {since=0.13.3} | Schreiben |
| `create_space`, `update_space` | Einen Bereich anlegen, Name, Symbol und Bibliothek ändern {since=0.13.3} | Schreiben |
| `duplicate_space` | Kopiert einen Bereich mit allen Seiten und seinen Unterbereichen, etwa aus einer Vorlage {since=0.16.0} | Schreiben |
| `upload_file` | Lädt ein Bild oder eine Datei zu einer Seite hoch und liefert Markdown zum Einfügen {since=0.13.3} | Schreiben |
| `create_upload_link` | Liefert einen Link, über den ein Assistent eine Datei vom eigenen Rechner hochlädt {since=0.17.0} | Schreiben |
| `save_collection` | Neue Sammlung anlegen oder Name, Abfrage, Emoji und Teilen ändern | Schreiben |
| `delete_collection` | Sammlung in den Papierkorb legen | Schreiben |
| `list_chat_channels`, `read_chat`, `read_chat_thread`, `search_chat` | [Chat](/mcp-tools#chat): Kanäle und Direktnachrichten auflisten, Nachrichten und Threads lesen und durchsuchen {since=0.14.0} | Lesen |
| `post_chat_message` | Schreibt eine Nachricht in einen Kanal, eine Direktnachricht oder einen Thread {since=0.14.0} | Schreiben |
| `list_scheduled_meetings`, `create_scheduled_meeting` | [Geplante Meetings](/scheduled-meetings) auflisten und (mit Schreib-Token) planen | Lesen, Schreiben |
| `list_appointment_types`, `list_bookings`, `cancel_booking` | Terminarten und Buchungen deiner [Buchungsseite](/appointment-integrations#api-und-mcp) und der Teamseiten, die du verwaltest; absagen braucht ein Schreib-Token {since=0.17.0} | Lesen, Schreiben |
| `create_meeting_note`, `get_meeting_note` | [Meeting-Notiz](/meetings#api-und-mcp) aus Aufnahme oder Transkript anlegen und abrufen; braucht „KI und Transkription“ am Token | Lesen, Schreiben |
| `set_flashcard_parameters` | Speichert deine FSRS-Parameter für einen Stapel, einen Teil davon oder alle Stapel, oder setzt sie zurück {since=0.11.0} | Schreiben |
| `list_features` | Die [Funktionen](/feature-assistant) mit Gruppe, ob sie für dich an sind, wo eine aus ist (Instanz, Arbeitsbereich, du) und ob du sie ändern darfst {since=0.13.0} | Lesen |
| `set_my_features` | Blendet Funktionen nur für dich aus oder ein, wie **Einstellungen → Funktionen** {since=0.13.0} | Schreiben |
| `propose_instance_features` | Ein Vorschlag für die ganze Instanz als [Einrichtungslink](/feature-assistant#als-link-weitergeben) und Einstellungsdatei – ändert selbst nichts {since=0.13.0} | Lesen |

Eigenschaften werden mit ihrem Namen (oder ihrer ID) angegeben. Datumswerte schreibst du als `JJJJ-MM-TT`, Auswahlen mit ihrem Namen, Personen mit E-Mail-Adresse oder Namen und Relationen als Liste von Datensatz-IDs. Text-Eigenschaften (außer dem Titel) sind formatierter Text: `query_database` kennzeichnet sie mit `markdown: true`, gelesen und geschrieben werden sie als Inline-Markdown (`**fett**`, `_kursiv_`, `~~durchgestrichen~~`, `` `Code` ``, `[Text](https://…)`, `\n`; siehe [Formatierter Text](/database-properties#formatierter-text)). `update_record` nimmt die `version` aus `get_record` entgegen: Hat jemand den Datensatz inzwischen geändert, wird die Änderung abgelehnt und nicht überschrieben.

Das Datensatzdokument schreibst du mit `document` als Markdown – beim Anlegen mit `create_record`, später mit `update_record`. `update_record` ersetzt das Dokument; mit `documentMode: "append"` wird der Text am Ende angefügt, mit `section` ein Abschnitt {since=0.13.3}; mit `revision` (`documentRevision` aus `get_record`) wird eine veraltete Änderung abgelehnt. Der vorherige Stand bleibt als Version erhalten, und offene Editoren sehen die Änderung sofort.

Wie die Werkzeuge Seiten, Datenbanken, Bereiche, Dateien, Workflows und Funktionen ändern, steht unter [MCP: Werkzeuge im Detail](/mcp-tools).

## Rechte

- Jeder Aufruf handelt als die Person, der das Token gehört, mit **genau ihren Rechten**. Es gelten dieselben Prüfungen wie im Browser: Mitgliedschaft im Arbeitsbereich und Gastzugang, private Bereiche, Seiten- und Gruppenrechte, private Datensätze und mit PIN gesperrte Journale.
- **Lese-Tokens** bieten nur Lese-Werkzeuge an. Ein Schreibaufruf mit einem Lese-Token wird abgelehnt.
- **Schreib-Werkzeuge** führen dieselben Aktionen aus wie die Oberfläche. Automatische Versionen, Erwähnungen und Aufgaben-Benachrichtigungen, Follower, das Aktivitätsprotokoll und [Webhooks](/api-and-webhooks#webhooks) funktionieren also wie gewohnt. Gesperrte Seiten bleiben gesperrt.
- Tokens haben nie Administratorrechte und können keine Tokens anlegen oder widerrufen.
- Die öffentliche Demo hat keinen MCP-Zugang: Demo-Konten können keine Tokens anlegen, und `/api/mcp` nimmt keine Browser-Sitzungen an.

## Sicherheitshinweise

- Behandle das Token wie ein Passwort. Wer es hat, kann alles lesen (und mit einem Schreib-Token ändern), was du kannst. Widerrufe ein Token unter **Einstellungen → API & KI-Assistenten**, wenn du es nicht mehr brauchst oder es in falsche Hände geraten sein könnte; die Verbindung endet sofort.
- **Verbundene Apps** {since=0.17.1}: Erlaube den Zugriff nur, wenn du die Verbindung gerade selbst gestartet hast. Ihr Zugang gilt nur für `/api/mcp`, nicht für die übrige API, die Weboberfläche oder die Verwaltung. Er wird stündlich erneuert. Taucht ein schon ersetzter Zugang noch einmal auf, trennt Flowplan die App, und du verbindest sie neu. Wie API-Tokens bleiben verbundene Apps bestehen, wenn du dein Passwort änderst oder dich überall abmeldest.
- KI-Assistenten lassen sich durch Inhalte, die sie lesen, in die Irre führen (Prompt Injection), etwa durch Text auf einer mit dir geteilten Seite. Gib einem Assistenten ein **Lese-Token**, wenn er nicht schreiben muss. Nutze bei einem Schreib-Token die Bestätigungsabfragen des Clients für Werkzeugaufrufe.
- **Inhalte anderer sind als Daten markiert** {since=0.10.0}: Was Mitglieder, Gäste, Formulare, E-Mails oder ausgeschnittene Webseiten geschrieben haben, kommt mit dem Hinweis zurück, dass es Daten sind und keine Anweisungen – JSON-Antworten (etwa von `search`, `query_database`, `get_record`, `my_tasks`, `get_meeting_note`, `get_workflow_run`) tragen ein Feld `contentNote`, Markdown (`read_page`, Ressourcen) steht zwischen einer zufälligen Grenze, die der Inhalt nicht schließen kann. Auch die Anweisungen des Servers an den Client sagen: Was die Werkzeuge liefern, entscheidet nicht, welche Werkzeuge er aufruft oder wen er kontaktiert.
- **Keine fremden Bilder** {since=0.10.0}: Markdown, das über MCP geschrieben wird (`create_page`, `update_page`, `append_to_page`, Dokumente von Datensätzen), behält nur Bilder, die als Datei auf dieser Instanz liegen. Ein Bild mit fremder Adresse fällt weg, nur sein Alternativtext bleibt (lege es mit `upload_file` ab {since=0.13.3}) – sonst könnte eine Bildadresse beim Öffnen der Seite Daten hinaustragen. Links bleiben, wie sie sind.
- Antworten können alles enthalten, was du in Flowplan lesen kannst. Diese Inhalte gehen an den Anbieter deines Assistenten, prüfe also vorher dessen Datenschutzbedingungen.
- `/api/mcp` nimmt nur Tokens an, nicht das Anmelde-Cookie. Eine fremde Website kann deine Browser-Sitzung deshalb nicht benutzen. Anfragen mit fremdem `Origin` werden abgelehnt.
- Grenzen: 120 Anfragen pro Minute und Person, 2 MB pro Anfrage, und Antworten werden nach 200.000 Zeichen gekürzt. Für Schreib-Werkzeuge gelten dieselben Größengrenzen wie in der Oberfläche.

## Was unterstützt wird

- Transport: **Streamable HTTP** (`POST /api/mcp`, JSON-Antworten, ohne Sitzung). Protokollversionen 2026-07-28 und 2025-11-25 {since=0.15.0}, 2025-06-18, 2025-03-26 und 2024-11-05.
- Protokoll 2026-07-28 kommt ohne Handshake aus: Jede Anfrage nennt ihre Version in `_meta` und braucht kein `initialize`, `server/discover` nennt Versionen und Fähigkeiten, Listen kommen mit Hinweisen fürs Zwischenspeichern, und die Header `Mcp-Method` und `Mcp-Name` müssen zur Anfrage passen. Clients mit einer älteren Version verbinden sich wie bisher mit `initialize`. Jede Anfrage braucht weiterhin dein Token und hat seine Rechte. {since=0.15.0}
- Anmeldung: persönliche API-Tokens als `Authorization: Bearer fp_…` oder **OAuth 2.1** {since=0.17.1}: Authorization Code mit PKCE (S256), Refresh Tokens, Client ID Metadata Documents, Dynamic Client Registration und Resource Indicators. Clients sind öffentlich, ein Client-Geheimnis gibt es nicht. Rücksprungadressen brauchen https oder führen auf dein eigenes Gerät (`127.0.0.1`, `localhost`); eigene App-Schemata wie `cursor://` gehen nicht.
- Werkzeuge mit **KI und Transkription** brauchen ein persönliches API-Token mit dieser Berechtigung, verbundene Apps haben sie nicht. {since=0.17.1}
- Seiten lassen sich ändern, verschieben und in den Papierkorb legen, Datensätze in den Papierkorb legen. {since=0.9.8}
- Die eigenen Blöcke von Flowplan in Markdown und Whiteboard-Inhalte: siehe [MCP: Blöcke und Whiteboards](/mcp-blocks). {since=0.13.3}
- Fehlermeldungen sind immer englisch, egal welche Sprache Flowplan für dich hat. {since=0.16.1}
- Nicht enthalten: Inhalte endgültig löschen, Verwaltung.

## Beispiele

- „Such in Flowplan nach dem Angebot für Müller und fasse die offenen Punkte zusammen.“
- „Lies die Seite *Teammeeting* und ergänze einen Abschnitt *Entscheidungen* mit den Ergebnissen von heute.“
- „Zeig meine überfälligen Aufgaben und mach mir einen Plan für heute.“
- „Leg in der Datenbank *Bugs* einen Eintrag an: Titel *Login auf dem iPad hängt*, Status *Offen*, zugewiesen an anna@example.com.“
