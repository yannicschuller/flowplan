---
keywords: Apple Watch, Wear OS, Uhr, Komplikation, Smart Stack, Health Connect, Achtsamkeitsminuten, Schnellaktionen
---

# Uhren: Apple Watch und Wear OS

Aufgaben abhaken, Termine sehen, per Sprache erfassen, im Chat antworten und Timer starten – direkt am Handgelenk.

## Apple Watch

Die Apple-Watch-App gehört zur iPhone-App und kommt mit ihr auf die Uhr. Sie zeigt:

- **Heute:** fällige und überfällige Aufgaben aus „Meine Aufgaben“ – abhaken, auf morgen oder nächste Woche schieben.
- **Termine** von heute und morgen, mit dem Beitrittslink eines Meetings.
- **Erfassen** per Diktat oder Kritzeln, in den Eingang oder als Aufgabe; Sprachnotizen mit Text, wo die Uhr ihn erkennt. Ohne Verbindung wartet alles in einer Warteschlange.
- **Timer und Fokus** mit Haptik, **Chat und Erwähnungen** lesen und beantworten, **Freigaben** von Workflows entscheiden.
- **Journal:** die Frage des Tages, deine Stimmung und ein kurzer Eintrag; **Gewohnheiten** abhaken.
- **Komplikationen und Smart Stack:** nächste Aufgabe, Anzahl für heute, laufender Timer, nächster Termin. Siri („Neue Aufgabe in Flowplan“), die Aktionstaste der Ultra und Doppeltipp zum Abhaken oder Timer-Stoppen.

**Fokus als Achtsamkeitsminuten** (aus, bis du es einschaltest) schreibt beendete Fokus-Sitzungen in Apple Health. Flowplan liest keine Gesundheitsdaten.

### Wie die Uhr ihre Daten bekommt {since=0.16.0}

Ist das iPhone in der Nähe, holt es die Daten für die Uhr und gibt ihre Aktionen weiter. Ohne iPhone (WLAN oder Mobilfunk) spricht die Uhr direkt mit deiner Instanz – mit einem eigenen Uhr-Token, das die iPhone-App für das angemeldete Profil ausstellt. Es darf nur, was oben steht: keine Seiten, keine Suche, keine Einstellungen, keine Exporte, keine Verwaltung. Rechte sind immer deine eigenen, nie mehr.

- Das Token gehört zur Anmeldung der iPhone-App: Abmelden in der App meldet die Uhr mit ab, ebenso 90 Tage ohne Nutzung.
- **Einstellungen → Konto → Uhren** listet deine Uhren; **Entfernen** meldet eine sofort ab.
- **Freigeben** auf der Uhr braucht eine Bestätigung, die nur die entsperrte Uhr am Handgelenk hat; **Ablehnen** nicht.
- **Ende-zu-Ende-verschlüsselte Bereiche** erscheinen nicht auf der Uhr, wie auch nicht in „Meine Aufgaben“ und den Widgets: Ihre Aufgaben, Chats und Einträge bleiben auf iPhone und im Browser.

### Schnellaktionen aus Datenbanken {since=0.16.0}

In der iPhone-App heftest du Eigenschaften einer Datenbank an die Uhr: die eines Eintrags (etwa „Wasser“ hochzählen) oder die der ersten acht Einträge einer Ansicht, dazu Gewohnheits-Datenbanken. Auf der Uhr lassen sich nur diese ändern – Kontrollkästchen, Auswahl, Zahlen und kurze Texte –, und nur, wenn du sie auch im Web ändern darfst. Angeheftetes steht unter **Einstellungen → Konto → Uhren** und lässt sich dort **lösen**.

## Wear OS (Android)

Flowplan hat keine eigene Wear-OS-App: Die gekoppelte Uhr zeigt die Mitteilungen des Handys mit ihren Knöpfen. **Erledigt**, **Morgen**, **Als gelesen markieren** und bei Workflow-Freigaben **Ablehnen** wirken im Hintergrund, die Uhr bestätigt sie. **Antworten** nimmt Sprache, Tastatur, die Vorschläge der Uhr oder eine Schnellantwort (*Okay*, *Danke!*, *Bin dran*, *Später*). **Genehmigen** öffnet Flowplan auf dem Handy, weil dort dein Fingerabdruck bestätigt.

Laufende Mitteilungen gibt Wear OS nicht an die Uhr weiter. Mit **Zeiterfassung und Fokus auch auf der Uhr** (App-Einstellungen → **Uhr & Gesundheit**) kommen beide als stille Mitteilung mit **Stoppen** bzw. **Beenden** auf die Uhr, auf dem Handy dann ohne Live-Update.

**Fokus als Achtsamkeitsminuten** (aus, bis du es einschaltest) schreibt beendete Fokus-Sitzungen nach Health Connect: nur Beginn und Ende. Flowplan liest keine Gesundheitsdaten. Health Connect muss Achtsamkeitssitzungen kennen (aktuelle Version).

## Für Entwickler {since=0.16.0}

Die Schnittstelle der Uhr (`/api/watch/…`: Token, Übersicht, Aktionen, Sprachnotizen, angeheftete Felder) steht in der [API-Beschreibung](/api-and-webhooks); ein persönliches API-Token erreicht sie nicht.
