---
keywords: Display, Fernseher, TV, Apple TV, Raumdisplay, Türschild, Signage, Koppeln, Code, QR-Code, Playlist, Zeitplan
---

# Displays: Fernseher und Tablets im Büro

Zeig Dashboards, Ankündigungen und Willkommensseiten auf den Bildschirmen im Büro, zentral verwaltet und ohne dass sich dort jemand anmeldet.

## Was ein Display ist {since=0.16.0}

Ein Display ist ein **Gerät, keine Person**. Es hat einen eigenen Zugang, der nur die Displays-Schnittstelle erreicht: keine Suche, keine Einstellungen, kein Postfach, keine Verwaltung. Es zeigt genau das, was ihm unter **Einstellungen → Instanz → Displays** zugewiesen ist.

Displays sind ausgeschaltet, bis eine Administratorin oder ein Administrator dort **Displays erlauben** einschaltet. Ausgeschaltet lässt sich nichts koppeln, und gekoppelte Displays bekommen keine Inhalte mehr; ihre Einträge bleiben erhalten.

## Ein Display koppeln {since=0.16.0}

1. Öffne Flowplan auf dem Bildschirm. Er zeigt einen Code aus acht Zeichen und einen QR-Code, zehn Minuten lang gültig.
2. Gib den Code unter **Einstellungen → Instanz → Displays** ein oder scanne den QR-Code mit dem Handy.
3. Prüfe das angezeigte Gerät. **Koppel es nur, wenn du genau diesen Code auf dem Bildschirm vor dir siehst**; sonst **Ablehnen**.
4. Wähle Arbeitsbereich, Name und Art (**Anzeige im Büro**, **Im Besprechungsraum**, **An der Tür**), bei Bedarf den [Raum](/rooms), dessen Buchungen es zeigt. War das Gerät schon einmal gekoppelt, ist sein bisheriger Eintrag vorausgewählt. Danach öffnet sich das Display, und du legst die Inhalte fest.

Du koppelst nur in Arbeitsbereiche, in denen du selbst Mitglied bist. Ein Display, das sich abgemeldet hat, bleibt in der Liste; beim nächsten Koppeln übernimmst du unter **Eintrag** seine Playlist und seinen Zeitplan.

## Inhalte und Leserechte {since=0.16.0}

Unter **Bearbeiten → Inhalte** stellst du die Playlist zusammen: Dashboards, Ankündigungen (eine Datenbankansicht), Kalender, Boards, Dokumente, Whiteboards als Bild, die Raumübersicht, eine Willkommensseite mit Gästen und einem Bild aus der Mediathek, und QR-Codes. Jeder Inhalt kann eine eigene Dauer haben, sonst gilt der **Wechsel**.

- Du gibst Inhalte **mit deinen Leserechten** frei. Verlierst du den Zugriff oder wird dein Konto deaktiviert, verschwindet der Inhalt vom Display. Die Liste nennt, mit wessen Rechten ein Display zeigt.
- **Mit meinen Rechten zeigen** übernimmt einen Inhalt, den jemand anderes zugewiesen hat.
- Seiten aus Ende-zu-Ende-verschlüsselten Bereichen, hinter einer Journal-PIN oder mit Seitenschutz lassen sich nicht zeigen, auch nicht nachträglich.
- Titel von Seiten, die du nicht lesen darfst, siehst du auch in der Verwaltung nicht.

## Auf einem Display präsentieren {since=0.16.0}

Dokumente und Whiteboards lassen sich [auf einem Display zeigen](/reading-and-presenting#auf-bildschirm-zeigen), gesteuert vom Laptop oder Handy. Dafür schaltest du das Display unter **Bearbeiten → Allgemein** mit **Zum Präsentieren freigeben** ein. Ausgeschaltet ist es, bis du das tust.

Präsentieren dürfen dann alle Mitglieder des Arbeitsbereichs, Gäste nicht. Gezeigt wird **mit den Leserechten der präsentierenden Person**, nie mit deinen. Eine laufende Präsentation liegt über der Playlist, der Raumansicht und auch über einem schwarzen Bildschirm; nur eine dringende Nachricht geht vor. Schaltest du die Freigabe aus oder entfernst das Display, endet sie sofort. Der Beginn jeder Präsentation steht im [Aktivitätsprotokoll](/administration).

## Zeiten {since=0.16.0}

Unter **Zeiten** legst du je Wochentag fest, wann das Display **an** ist; außerhalb wird der Bildschirm schwarz. Den Fernseher selbst schaltet Flowplan nicht aus. Ein Zeitfenster wie 22:00–06:00 läuft in den nächsten Tag.

**Playlists nach Tageszeit** zeigen zu bestimmten Zeiten andere Inhalte, etwa morgens Ankündigungen und sonst ein Dashboard. Es gilt die erste passende Playlist mit Inhalten. Alle Zeiten gelten in der Zeitzone des Displays (**Allgemein**).

## Nachricht, Identifizieren, Entfernen {since=0.16.0}

Unter **Aktionen**:

- **Nachricht:** ein Hinweis oder eine dringende Meldung für 10 Minuten bis 24 Stunden. *Dringend* liegt über allem.
- **Identifizieren** zeigt zehn Sekunden lang den Namen des Displays, **Neu laden** verwirft alles Zwischengespeicherte.
- **Entfernen** beendet den Zugang sofort, etwa wenn ein Gerät verloren geht.

Ein Display ohne Kontakt seit drei Minuten steht als **Offline** in der Liste; nach 90 Tagen ohne Kontakt endet sein Zugang. Koppeln, Zuweisen und Entfernen stehen im [Aktivitätsprotokoll](/administration) und unter den [Sicherheitsereignissen](/security-monitoring).

## Für Entwickler {since=0.16.0}

Die Schnittstelle der Displays (`/api/display/…`) steht in der [API-Beschreibung](/openapi); API-Tokens von Personen erreichen sie nicht.
