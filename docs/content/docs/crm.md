---
keywords: CRM, Vertrieb, Pipeline, Deals, Verkaufschancen, Forecast, Kunden, Firmen, Kontakte
---

# CRM mit Flowplan

Flowplan wird zum CRM aus Bausteinen, die es schon gibt: verknüpfte Datenbanken für Kontakte, Firmen und Deals, ein Board als Pipeline und ein Dashboard für Forecast und Abschlüsse.

**Mehr zum Thema:** [Vorlagen](/templates) · [Kontakte](/contacts) · [Dashboards](/dashboards) · [Eigenschaften und Formeln](/properties-and-formulas#formeln) · [Mail-Client](/mail-client)

## Mails am Datensatz {since=0.16.0}

Hat ein Eintrag eine Eigenschaft vom Typ **E-Mail** mit einer Adresse – ein Kontakt, eine Firma –, zeigt er unter seinen Inhalten den Abschnitt **Mail**: die Mails von, an und in Kopie an diese Adressen, die neuesten zuerst. Mehrere E-Mail-Eigenschaften (oder mehrere Adressen in einer, durch Komma getrennt) zählen alle.

- Gesucht wird **live in deinen entsperrten Postfächern** – deinen eigenen und den mit dir geteilten – im Posteingang, in **Gesendet** und im Archiv (bei Gmail in „Alle Nachrichten“). Die Suche läuft nur in deinem Browser; der Server sieht weder die Mails noch, welche gefunden wurden, und nichts davon wird gespeichert. Jede Person sieht also die Mails ihrer eigenen Postfächer.
- Ist Mail **gesperrt** (oder in diesem Tab noch nicht geöffnet), steht dort **Entsperren**; das öffnet Mail. Nach dem Entsperren zeigt der Eintrag die Mails.
- Ein Klick auf eine Mail öffnet sie im **Mail-Client**. **Schreiben** beginnt eine neue Mail an die (erste) Adresse des Eintrags.
- **Anhängen** hängt eine Mail **bewusst** an den Eintrag. Wie bei einer [Mail-Karte](/mail-client#mail-karten-in-seiten) werden dann Betreff, Absender, Datum und – nur wenn du es ankreuzt – ein kurzer Auszug **unverschlüsselt im Arbeitsbereich** gespeichert, sichtbar für alle, die den Eintrag lesen dürfen; der Dialog sagt das vor dem Speichern. Die ganze Mail öffnet nur, wer das Postfach hat. Angehängte Mails stehen unter **Angehängt**; das Papierkorb-Symbol löst sie wieder vom Eintrag. Anhängen und Lösen dürfen alle, die den Eintrag bearbeiten dürfen.

Den Abschnitt sehen Personen, für die der [Mail-Client](/mail-client) eingeschaltet ist. Angehängte Mails sehen alle mit Zugriff auf den Eintrag auch im **Verlauf**.

## Verlauf am Datensatz {since=0.16.0}

Über den Kommentaren jedes Eintrags wählst du **Kommentare**, **Aktivität** oder **Verlauf**. Der **Verlauf** zeigt alles, was mit dem Eintrag geschah, nach Tagen und in zeitlicher Reihenfolge:

- die **Mails** mit seinen Adressen – live aus deinen entsperrten Postfächern, wie im Abschnitt [Mail](#mails-am-datensatz) – und die angehängten,
- **Anrufe**, **Treffen** und **Notizen**, die jemand festgehalten hat,
- **Termine** und **Aufgaben** anderer Datenbanken, die den Eintrag verknüpfen: Einträge mit einem Datum und einer [Relation](/properties-and-formulas) zu ihm, etwa Termine aus einem Kalender. Hat ihre Datenbank eine Regel für „erledigt“ (eine Status-Eigenschaft mit „Erledigt“ oder eine Checkbox „Erledigt“), gelten sie als Aufgaben,
- die **Aufgaben** im Inhalt des Eintrags mit Fälligkeit,
- die **Kommentare** und die **Änderungen** des Eintrags.

Darüber stehen **Letzter Kontakt** und **Nächster Schritt**. Mit **Anruf**, **Treffen** und **Notiz** unter dem Verlauf hältst du selbst etwas fest: wann (Standard: jetzt) und was. Flowplan merkt sich, wer es eingetragen hat. Bearbeiten und löschen dürfen alle, die den Eintrag bearbeiten dürfen; lesen alle, die ihn lesen dürfen. Termine und Aufgaben aus Datenbanken, die du nicht öffnen darfst, siehst du nicht.

## Letzter Kontakt und Nächster Schritt {since=0.16.0}

Zwei Eigenschaftstypen füllt Flowplan selbst – füge sie wie jede [Eigenschaft](/database-properties) hinzu:

- **Letzter Kontakt**: das Neueste aus Anrufen, Treffen, Notizen, angehängten Mails und verknüpften Terminen, die schon begonnen haben. Kommentare und Änderungen zählen nicht. Mails, die nur live in deinem Postfach liegen, kennt der Server nicht: Damit eine Mail zählt, hänge sie an.
- **Nächster Schritt**: der früheste offene Termin oder die früheste offene Aufgabe, die mit dem Eintrag verknüpft ist – auch eine überfällige. Der Verlauf nennt dazu ihren Titel.

Beide sind Datumswerte: Du filterst („Letzter Kontakt vor mehr als 30 Tagen“, „Nächster Schritt ist leer“), sortierst und zeigst sie in jeder Ansicht wie ein Datum. Flowplan rechnet sie neu, sobald sich ein Eintrag im Verlauf oder ein verknüpfter Termin ändert, und alle paar Minuten, damit vergangene Termine und Aufgaben im Inhalt mitzählen. Eintippen lassen sie sich nicht.
