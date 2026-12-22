---
keywords: Flowlet, Editor, Entwurf, Version, veröffentlichen, zurückrollen, anheften, Vorschau, KI
---

# Flowlet-Editor

Ein [Flowlet](/flowlets) kannst du direkt in Flowplan schreiben: links Dateien und Code, rechts eine Live-Vorschau. Was du tippst, ist dein eigener Entwurf. Alle anderen behalten die aktive Version, bis du deine veröffentlichst.

Den Editor nutzen die Eigentümer des Arbeitsbereichs und Mitglieder einer Gruppe mit dem Recht **Flowlets erstellen**. Gruppen ändern die Flowlets, die sie selbst erstellt haben, Eigentümer alle.

## Ein Flowlet schreiben {since=0.16.0}

::: steps

1. Unter **Einstellungen → Block-Erweiterungen → Flowlets** wählst du **Neues Flowlet** und gibst ihm einen Namen. Es beginnt als kleine Liste, die eine Datenbank liest.
2. Ändere den Code. Kurz nachdem du aufhörst zu tippen, wird der Entwurf gespeichert und die Vorschau führt ihn aus. ⌘/Strg + S macht das sofort.
3. Unter **Manifest** stellst du Name, Beschreibung und Berechtigungen ein. Alles andere, etwa Datenquellen und Blöcke, steht im JSON darunter ([Manifest](/flowlets#das-manifest)).
4. **Veröffentlichen …** macht eine Version daraus.

:::

Ein vorhandenes Flowlet öffnest du mit **Bearbeiten** in seiner Karte oder mit **Bearbeiten** unter einem seiner Blöcke in einer Seite. Dateien kommen mit **Neue Datei** oder **Hochladen** dazu, auch Bilder und Schriften. Sie werden geprüft wie ein hochgeladenes ZIP; passt etwas nicht, sagt der Editor was und behält deinen Text.

Tab rückt im Code ein. Mit der Tastatur verlässt du das Feld mit Escape und dann Tab.

## Entwürfe {since=0.16.0}

- Jede Person hat einen Entwurf je Flowlet. Niemand sonst sieht ihn, auch Eigentümer und Administration nicht.
- Ein Flowlet, das noch nie veröffentlicht wurde, gibt es nur für dich, höchstens fünf davon gleichzeitig je Arbeitsbereich. **Verwerfen** entfernt es endgültig.
- Wurde der Entwurf in einem anderen Tab geändert, überschreibt der Editor ihn nicht: **Neu laden** holt den neueren.
- Entwürfe zählen nicht zu den 50 Versionen eines Flowlets.

## Die Vorschau {since=0.16.0}

Die Vorschau führt deinen Entwurf im selben abgeschotteten Rahmen aus wie ein Block, mit **Beispieldaten** aus dem Manifest. Mit **Datenquellen** verknüpfst du eine echte Datenbank: Ihre Datensätze werden dann mit deinen Rechten gelesen, aber nie geändert. Anfragen ins Netz sind in der Vorschau immer gesperrt, auch wenn das Manifest danach fragt. [Ereignisse](/flowlet-development#ereignisse) starten dort keinen Workflow.

## Veröffentlichen, aktivieren und zurückgehen {since=0.16.0}

**Veröffentlichen …** zeigt, was du herausgibst: die Berechtigungen, neue fett, und die Dateien, die sich seit der aktiven Version geändert haben. Gib eine Versionsnummer an und, wenn du magst, eine Notiz, was neu ist.

Mit **Gleich aktivieren** laden alle Blöcke die neue Version. Fragt sie nach mehr Berechtigungen als die letzte, warten sie auf eine [neue Freigabe](/flowlets#einfuegen-freigeben-und-verknuepfen).

In den Einstellungen zeigt jede Version ihre Notiz, Datum, Autor und ob die KI daran geschrieben hat. Zurück geht es mit **Aktivieren** bei einer älteren Version. **Öffnen** beginnt damit einen neuen Entwurf.

## Einen Block auf einer Version halten {since=0.16.0}

Ein Block folgt der aktiven Version. Soll einer bleiben, wie er ist, wähle unter dem Block **Version** und dort eine Version. Zur Wahl stehen Versionen, deren Berechtigungen schon einmal freigegeben wurden oder die nach keinen fragen. Wird die Version später gelöscht, läuft im Block die aktive und er sagt es dazu. Soll eine Version nirgends mehr laufen, lösch sie also, statt nur eine neue zu aktivieren. Widgets der Startseite folgen immer der aktiven Version.

## Mit KI schreiben {since=0.16.0}

Erlaubt die Administration [KI](/ai) und die Funktion **KI für Flowlets**, hat der Editor den Bereich **Mit KI ändern**. Beschreib, was das Flowlet tun soll, und wähle **Ändern**. Soll es zu einer deiner Datenbanken passen, wähle sie aus.

- Die KI sieht deine Beschreibung, den Code des Entwurfs und von der Datenbank nur Namen und Typen der Eigenschaften, die du sehen darfst. Einträge und die Optionen einer Auswahl sieht sie nie.
- Das Ergebnis wird geprüft wie ein Upload und ist dann dein Entwurf. Veröffentlichen oder freigeben kann die KI nichts, und **Änderung zurücknehmen** holt die vorherigen Dateien zurück.
- Anfragen ins Netz werden aus dem Entwurf der KI entfernt. Willst du eine, trag sie selbst im Manifest ein.
- In eine Anfrage passen bis zu 60.000 Zeichen Code. Sie zählt zu deinem [KI-Kontingent](/ai-quotas).

Lies den Code, bevor du ihn veröffentlichst: Er läuft mit den Rechten aller, die den Block öffnen.
