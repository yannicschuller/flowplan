---
keywords: KI, Kontingent, Limit, Grenze, Tokens, Kosten, Budget, Verbrauch, Gruppen, Ausnahme, Workflows, übrig
---

# KI-Kontingente

Die Administration kann begrenzen, wie viel KI über den [Anbieter der Instanz](/ai#anbieter) genutzt wird – für die ganze Instanz, als Standard je Person, für Rollen und Gruppen und für einzelne Konten, je Tag, Woche, Monat und Jahr. Jede Person sieht, wie viel ihr noch bleibt.

> [!NOTE]
> **Nur der Anbieter der Instanz zählt.** Ein [eigener Anbieter](/ai#fuer-nutzer) mit eigenem Schlüssel und die [KI auf dem Gerät](/ai#ki-auf-dem-geraet-apple) zählen nie und funktionieren weiter, wenn ein Kontingent aufgebraucht ist.

## Was gezählt wird {since=0.11.0}

- **Tokens:** Eingabe und Ausgabe zusammen, wie der Anbieter sie meldet – sonst schätzt Flowplan sie aus der Textlänge.
- **Oder Kosten:** Sind unter **Einstellungen → Instanz → KI → Kontingente & Preise** {since=0.14.1} Preise je Modell eingetragen (je Million Tokens, Eingabe und Ausgabe getrennt), lassen sich die Grenzen auch als geschätzte Kosten in der Währung der Instanz setzen. Ein Modell ohne Preis zählt dann nicht mit – die Administration sieht dazu einen Hinweis.
- **Alle KI-Funktionen** mit dem Anbieter der Instanz: Schreibassistent, Zusammenfassungen, KI fragen, KI-Aktionen, KI in Datenbanken, Whiteboards, Handschrift, Bilder, Lernkarten und Besprechungsnotizen. Die [Suche nach Bedeutung](/ask-ai#suche-nach-bedeutung-optional) zählt zur Grenze der ganzen Instanz, keiner Person.
- **Workflows** behalten ihr eigenes Tagesbudget. Ob ihre KI-Knoten zur Grenze der ganzen Instanz zählen, ist eine Einstellung (Standard: ja); zur Person, als die ein Workflow läuft, zählen sie nie.
- **Nicht gezählt** wird die Transkription von Sprachnotizen und Besprechungen: Sie läuft über den eigenen Whisper-Dienst, nicht über den KI-Anbieter.

Die Zeiträume sind Kalenderzeiträume in der Zeitzone, die die Administration festlegt: Ein Tag beginnt um Mitternacht, eine Woche am Montag (oder Sonntag), ein Monat am Ersten, ein Jahr am 1. Januar.

## Für Admins {since=0.11.0}

Unter **Einstellungen → Instanz → KI → Kontingente & Preise → Kontingente** {since=0.14.1}:

::: steps

1. **Einheit** wählen: **Tokens** oder – mit Preisen je Modell – **Kosten**. Beim Wechsel der Einheit werden die eingetragenen Grenzen geleert.
2. **Zeitzone** und **Woche beginnt am** festlegen.
3. **Hinweis ab** (Standard 80 %): Ab diesem Anteil sehen Personen einen Hinweis; für die ganze Instanz bekommst du eine Benachrichtigung.
4. **Workflows zählen zur Instanzgrenze** an- oder ausschalten.
5. Unter **Grenzen** die Zahlen je Tag, Woche, Monat und Jahr eintragen. Leer heißt: keine Grenze für diesen Zeitraum. Mehrere Zeiträume gelten zugleich, etwa 50 000 Tokens am Tag und 1 Million im Monat.

:::

Die Ebenen:

| Ebene | Gilt für |
| --- | --- |
| **Ganze Instanz** | Alle zusammen – eine Obergrenze, damit die Rechnung nicht davonläuft. Sie gilt immer zusätzlich. |
| **Standard je Person** | Alle ohne eigene Grenze und ohne Gruppe mit Grenze. |
| **Rollen** | **Administratoren** und **Gäste** (Personen, die nur Gastzugänge haben). |
| **Gruppen** | Gruppen der Arbeitsbereiche – auch die, die über die [SSO-Zuordnungen](/sso-oidc#sso-gruppen-arbeitsbereichen-zuordnen) aus SSO-, SCIM- und LDAP-Gruppen gefüllt werden. Dazu **Verzeichnisgruppen** direkt nach ihrem Namen – eine SCIM-, LDAP- oder SSO-Gruppe ohne Arbeitsbereich und Zuordnung, auch für Konten mit E-Mail und Passwort, die das Verzeichnis als Mitglied führt ([Grenzen pro Gruppe](/account-limits#grenzen-pro-gruppe)). {since=0.11.1} |
| **Einzelne Personen** | Mehr, weniger oder **ausgenommen**. |

Welche Grenze für eine Person gilt: ihre eigene, sonst die **höchste** ihrer Gruppen und Rollen (je Zeitraum; lässt eine ihrer Gruppen einen Zeitraum offen, gibt es dort keine Grenze), sonst der Standard. **Ausgenommen** – eine Person oder eine Gruppe – hebt die persönlichen Grenzen auf; die Grenze der ganzen Instanz bleibt.

**Danach – nach Erreichen des Kontingents:** {since=0.11.1} In der Spalte **Danach** (und im Abschnitt **KI** einer Person unter **Nach Erreichen des Kontingents**) stellst du je Zeile ein, was passiert, wenn die persönliche Grenze aufgebraucht ist: **KI aus** (Standard – Anfragen werden abgelehnt wie bisher) oder **weiter mit …** einem Modell des Anbieters der Instanz (Standard-Modell, Modelle der Preisliste und der Modellregeln). Dann gehen die Anfragen mit diesem Modell weiter – gezählt, aber nicht mehr begrenzt; die Grenze der ganzen Instanz gilt weiter und lehnt ab, sobald sie erreicht ist. So kann etwa eine Gruppe nach ihrem Monatskontingent mit einem kleinen, günstigen Modell weiterarbeiten, während für alle anderen die KI bis zum nächsten Monat aus ist. Gehört eine Person zu mehreren Gruppen mit einem Modell für danach, gilt das leistungsfähigste (wie beim [Modell](#modell-je-person-und-gruppe)); ihre eigene Grenze ohne Modell heißt: KI aus. Wechselt die Instanz zu einem anderen Anbieter, gilt ein für den alten gewähltes Modell nicht mehr (die Auswahl zeigt „anderer Anbieter – gilt nicht“).

**Höchstens … für danach:** {since=0.11.3} Neben **weiter mit …** begrenzt **höchstens** die Fortsetzung je Person – in der Einheit der Kontingente je Tag, Woche, Monat oder Jahr, etwa 20.000.000 Tokens im Monat; leer = unbegrenzt wie bisher. Gezählt wird nur, was mit dem Modell für danach lief. Ist auch das aufgebraucht, ist die KI aus, bis ein Zeitraum neu beginnt („KI aus bis …“); die Grenze der Instanz gilt weiter obendrauf. Welche Grenze gilt, folgt den übrigen Regeln: die eigene Regel der Person, sonst die großzügigste ihrer Gruppen und Rollen, die weitermachen (lässt eine davon den Zeitraum offen, ist er offen), sonst der Standard. Beim Wechsel der Einheit beginnt die Grenze leer. Im [Export / Import](/account-limits#export-import) heißt sie `aiAfterTokens` (und `defaultAfterTokens`).

**Direkt bei der Person oder Gruppe:** Unter **Einstellungen → Instanz → Benutzer** hat jede Person im Abschnitt **KI** ihr **Kontingent** – **Geerbt** (mit dem, was gerade gilt), **Eigene Grenzen** je Tag, Woche, Monat und Jahr oder **Ausgenommen** – und darunter ihren Verbrauch je Zeitraum mit dem, was übrig ist. Dasselbe gibt es für Gruppen im Dialog **Gruppen & Rechte → Verwalten** des Arbeitsbereichs (nur für Administratoren). Es sind dieselben Grenzen wie in der Tabelle hier, kein zweiter Speicher. Dort legst du auch das [Modell](#modell-je-person-und-gruppe) fest; die Tabelle **Grenzen** zeigt es in der Spalte **Modell**, die Tabelle **Nach Person** das Modell, das für jede Person gilt. {since=0.11.0}

Unter **Nutzung und Grenzen** siehst du für den gewählten Zeitraum den Verbrauch der ganzen Instanz, je Person (sortierbar nach Verbrauch, Rest oder Name, mit der Grenze und woher sie kommt), je Gruppe und je Modell. Die [KI-Statistik](/administration#ueberwachung) zeigt die Grenzen der Instanz als Linie.

**Benachrichtigungen:** Erreicht die ganze Instanz den Hinweis-Anteil und später 100 %, bekommen alle Administratoren je Zeitraum einmal eine Nachricht (Art **KI-Kontingent der Instanz** unter **Einstellungen → Benachrichtigungen**).

## Modell je Person und Gruppe {since=0.11.0}

Das Modell unter **Anbieter der Instanz** ist der **Standard der Instanz**. Einzelnen Personen, Gruppen oder Rollen kannst du ein anderes Modell desselben Anbieters geben – zum Beispiel nutzt die ganze Instanz ein kleines, günstiges Modell wie Claude Haiku, bestimmte Personen aber Claude Opus.

- **Für eine Person:** **Einstellungen → Instanz → Benutzer**, die Person anklicken, Abschnitt **KI** → **Modell**. Zur Wahl stehen **Standard der Instanz**, die Modelle aus der Preisliste und – mit dem Pfeil daneben – alle Modelle, die der Anbieter meldet. Gehört die Person zu einer Gruppe mit eigenem Modell, steht oben **Wie Gruppe …**; **Standard der Instanz** gilt dann trotzdem für sie.
- **Für eine Gruppe:** in den Einstellungen des Arbeitsbereichs unter **Gruppen & Rechte → Verwalten** (nur für Administratoren sichtbar) oder in der Tabelle **Grenzen** unter **Einstellungen → Instanz → KI → Kontingente & Preise → Kontingente** {since=0.14.1}, Spalte **Modell**. Dort gibt es auch die Rollen **Administratoren** und **Gäste**.

Welches Modell für eine Person gilt:

1. ihr **eigenes** Modell (oder fest der **Standard der Instanz**),
2. sonst das **leistungsfähigste** ihrer Gruppen und Rollen – das mit dem höchsten Preis je Million Tokens (Eingabe und Ausgabe) laut [Preisliste](/ai-quotas#was-gezaehlt-wird); Modelle ohne Preis zählen weniger als solche mit Preis, bei Gleichstand entscheidet der Name,
3. sonst der **Standard der Instanz**.

Das gilt für jede KI-Funktion und wird auf dem Server festgelegt. [Workflows](/workflows) nutzen das Modell der Person, als die sie laufen (die Rolle **Administratoren** zählt dort nicht, weil Workflows nie mit Administratorrechten laufen). Ein [eigener Anbieter](/ai#fuer-nutzer) und die [KI auf dem Gerät](/ai#ki-auf-dem-geraet-apple) wählen ihr Modell selbst. Wechselt die Instanz die Art des Anbieters (etwa von Anthropic zu OpenAI), gelten die bisherigen Modelle nicht mehr, bis du sie neu wählst – die Tabelle zeigt sie als **anderer Anbieter – gilt nicht**. Jede Änderung steht im Protokoll unter **Überwachung**.

### Bis … – frei wählbar {since=0.11.6}

Für eine Gruppe oder Rolle kannst du statt eines festen Modells **Bis Opus – frei wählbar** (bzw. **Bis Sonnet …**) wählen. Dann dürfen ihre Mitglieder dieses Modell oder ein kleineres der Instanz nutzen: die Modelle der Familien Haiku, Sonnet und Opus, die laut Preisliste nicht mehr kosten (bei Anbietern ohne diese Familien alle Modelle der Preisliste, die nicht mehr kosten). Wer durch Gruppen und Rollen mehr als ein Modell darf, wählt selbst im KI-Fenster oder unter **Einstellungen → KI → Standardmodell**. Womit sie starten, legst du neben der Regel fest: **Standard: kleinstes Modell** (das laut Preisliste günstigste der erlaubten) oder **Standard: stärkstes Modell**; neue Regeln starten mit dem kleinsten, ältere bleiben beim stärksten. Gelten mehrere solcher Regeln, gibt es das kleinste nur, wenn alle es sagen. Ein eigenes Modell der Person gilt weiter fest. Der Server prüft jede Wahl; erlaubt der Tarif das gewählte Modell nicht mehr, gilt wieder der Standard. [Workflows](/workflows) nutzen immer das stärkste erlaubte Modell. Das Kontingent zählt das gewählte Modell. In der [Grenzen-Datei](/account-limits) steht `"aiModels": "all"` für „Bis Opus – frei wählbar“.

## Mehrere Anbieter {since=0.17.1}

**Anbieter hinzufügen** speichert bis zu 10, für dich oder in den Einstellungen der Instanz. **Verwenden** wechselt zu einem anderen, ohne etwas neu einzugeben; laufende Antworten beendet der bisherige. Den aktiven kannst du erst nach einem Wechsel löschen. Modelle, die für Personen oder Gruppen festgelegt sind, gelten für jeden Anbieter derselben Art. Bei der Instanz kann ein Wechsel den Index der Suche nach Bedeutung neu aufbauen.

## Für Nutzer {since=0.11.0}

- **Einstellungen → Speicher & KI** zeigt je Zeitraum einen Balken: „1.500 von 10.000 übrig“ und wann er neu beginnt – in Tokens oder, wenn die Administration Kosten eingestellt hat, in Geld –, dazu deine Modelle ([Speicher & KI](/account-limits#speicher-ki-in-den-einstellungen)). Bis 0.11.2 stand das unter **Einstellungen → KI → KI-Kontingent**; dort steht jetzt nur noch eine Zeile mit Link. {since=0.11.3}
- **Hinweis bei 80 %:** Erreicht dein persönliches Kontingent den Hinweis-Anteil und dann 100 %, erscheint oben einmal je Zeitraum ein Hinweis mit **Speicher & KI ansehen**. {since=0.11.3}
- **In den KI-Fenstern** (KI fragen, Schreibassistent, Zusammenfassung) erscheint ein kleiner Hinweis, sobald weniger als 20 % übrig sind (oder was die Administration festgelegt hat).
- **Danach weiter:** Hat die Administration für dich ein Modell für danach festgelegt, steht unter **Speicher & KI** „Danach geht es mit … weiter.“ – und die KI arbeitet mit diesem Modell weiter, bis die Grenze der ganzen Instanz erreicht ist. Hat die Fortsetzung eine eigene Grenze, steht dabei, was davon übrig ist („danach weiter mit Haiku – noch 12 Mio. Tokens diesen Monat“); ist auch sie aufgebraucht, ist die KI aus bis zum genannten Zeitpunkt. {since=0.11.1}
- **Modell wählen:** Erlaubt dir die Administration mehrere Modelle, wird die Modellanzeige im KI-Fenster zur Auswahl: „am stärksten“, „ausgewogen“, „schnell & günstig“. Zählt dein Kontingent Kosten, reicht es mit kleineren Modellen länger. Die Wahl gilt sofort für alle KI-Funktionen auf allen Geräten. {since=0.11.6}
- **Aufgebraucht:** Eine Anfrage, die eine Grenze überschreiten würde, wird abgelehnt, bevor sie an den Anbieter geht – mit dem Zeitpunkt, ab dem es wieder geht, und den Alternativen: ein eigener Anbieter (wenn erlaubt) oder die KI auf dem Gerät. Jede KI-Funktion zeigt dieselbe Meldung.

Skripte und KI-Assistenten lesen dasselbe mit `GET /api/ai/quota` (API-Token mit der Berechtigung **KI und Transkription**, siehe [OpenAPI](/openapi)).

## Häufige Fragen

**Wie genau wird vorher geschätzt?**
Vor dem Senden zählt Flowplan die Länge der Anfrage und die größte erlaubte Antwortlänge. Passt das nicht mehr ins Kontingent, wird abgelehnt. Gezählt wird danach, was die Antwort wirklich gebraucht hat.

**Zählen frühere Anfragen?**
Gezählt wird ab dieser Version. Die Zählung ist unabhängig von der Nutzungsstatistik unter Überwachung und läuft auch, wenn diese ausgeschaltet ist.

**Was passiert mit dem Verbrauch gelöschter Konten?**
Er bleibt im Verbrauch der ganzen Instanz, ohne Person.
