---
keywords: Team einladen, Mitglieder, Rollen, Gäste, Gruppen, Rechte, Arbeitsbereich, Bereich, Struktur, ordnen, Kunden, Arbeitsbereich oder Bereich, Unterseiten, nur lesen, Rechte einschränken, Seitenrechte, Familie, sperren, Seite sperren, entsperren, schreibgeschützt, Schreibschutz, Passwort, schützen, Seite mit Passwort
---

# Mitglieder, Rollen und Rechte

Ein Arbeitsbereich gehört einem Team: eigene Mitglieder, Gruppen, Bereiche und Vorlagen. Rechte wirken von Arbeitsbereich über Bereich bis zur einzelnen Seite und zum einzelnen Eintrag.

**Mehr zum Thema:** [Arbeitsbereich gestalten](/workspace-appearance)

## Arbeitsbereiche

- **Erstellen**: Name oben in der Seitenleiste oder Schnellsuche → **Arbeitsbereich erstellen**. Ob alle das dürfen, legt die Administration fest.
- **Wechseln**: über denselben Namen; jede Person kann Mitglied mehrerer Arbeitsbereiche sein.
- **Einstellungen → Allgemein**: Name und Symbol ändern (**Name & Symbol**). Verlassen und Löschen stehen am Ende in der **Gefahrenzone**; ist ein Knopf ausgegraut, steht darüber, warum.

Beim **Verlassen** muss ein letzter Eigentümer vorher unter **Einstellungen → Mitglieder** jemand anderen zum Eigentümer machen; eigene Bereiche gehen an einen gewählten verbleibenden Eigentümer über. **Löschen** geht erst, wenn du einen weiteren Arbeitsbereich hast, entfernt alle Inhalte, Vorlagen, Dateien und Freigaben für alle Mitglieder und lässt sich nicht rückgängig machen. Beides bestätigst du mit dem Namen des Arbeitsbereichs.

### Schritt für Schritt einrichten {since=0.14.1}

Ein Name genügt: **Erstellen** (oder <kbd>Enter</kbd>) legt den Arbeitsbereich mit einem Bereich „Teamspace“ an. **Weiter einrichten** führt durch vier weitere Schritte mit einer Vorschau der Seitenleiste; **Überspringen** lässt einen aus, **Jetzt erstellen** geht in jedem.

1. **Zweck**: **Team**, **Projekt**, **Wissensbasis**, **Privat** oder **Leer** füllt die nächsten Schritte vor – etwa Team mit Chat und Anrufen, Wissensbasis als Bibliothek.
2. **Funktionen**: die [Funktionen des Arbeitsbereichs](/feature-assistant), mit KI auch aus einer kurzen Beschreibung.
3. **Bereiche & Mitglieder**: die Startbereiche; Einladungen per E-Mail oder [Einladungslink](#einladungslinks-fuer-mehrere-personen) mit Rolle.
4. **Aussehen**: Symbol oder Logo, Akzentfarbe, Bibliothek und ausgeblendete Stellen der Seitenleiste.

Was die Administration ausgeschaltet hat, bleibt aus. Alles entsteht in einem Zug: Scheitert ein Teil, wird nichts angelegt, und die Meldung sagt, woran es lag.

### Eigene Reihenfolge {since=0.14.0}

Das Arbeitsbereich-Menü zeigt deine Arbeitsbereiche in der Reihenfolge, die du wählst – auf all deinen Geräten und in den Apps gleich; die Reihenfolge der anderen ändert sich nicht. Neue Arbeitsbereiche kommen ans Ende.

- **Ziehen**: Zieh einen Arbeitsbereich im Menü an seinen Platz oder verschieb den fokussierten Eintrag mit <kbd>⌥</kbd> <kbd>↑</kbd> / <kbd>⌥</kbd> <kbd>↓</kbd> (<kbd>Alt</kbd> unter Windows und Linux).
- **Auf Handy und Tablet** tippst du im Menü auf **Anordnen**: Jeder Arbeitsbereich bekommt einen Griff zum Ziehen; **Fertig** beendet es. Mit den Pfeilen daneben geht es ohne Ziehen nach oben oder unten. {since=0.18.0}
- **Tastatur**: <kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>1</kbd> … <kbd>9</kbd> (<kbd>Strg</kbd> <kbd>Umschalt</kbd> unter Windows und Linux) öffnet den 1. … 9. Arbeitsbereich dieser Reihenfolge. Hältst du <kbd>⌘</kbd> <kbd>⇧</kbd> kurz gedrückt, stehen die Nummern neben dem aktuellen Arbeitsbereich und im offenen Menü ([Tastenkürzel](/keyboard-shortcuts#arbeitsbereiche-wechseln)).

## Arbeitsbereich, Bereich oder Unterseite?

Angenommen, du baust Websites für die Kunden A, B und C. Wohin kommt was?

- **Ein Arbeitsbereich** pro Team oder Organisation. Ein Arbeitsbereich ist eine eigene Welt mit eigenen Mitgliedern, Gruppen, Vorlagen und Speicherkontingent – ein zweiter lohnt sich nur für einen anderen Kreis von Menschen, etwa einen Verein neben deiner Firma.
- **Ein Bereich** pro Kunde oder Thema, wenn sich etwas zwischen ihnen unterscheidet:
  - **wer Zugriff hat** – ein privater Bereich, geteilt mit einer [Gruppe](#gruppen) oder mit den Leuten des Kunden als [Gäste](#gaeste),
  - **Export** – der [Git-Export](/markdown-git-export#git-export-eines-bereichs) und der [Export eines ganzen Bereichs](/export#einen-ganzen-bereich-exportieren) arbeiten pro Bereich,
  - **Verschlüsselung** – [verschlüsselte Bereiche](/encrypted-spaces) sind als Ganzes verschlüsselt,
  - **offline** – [Offline behalten](/what-works-offline#offline-behalten) holt einen ganzen Bereich auf ein Gerät,
  - **Tags und Seiteneigenschaften** – sie können [nur in einem Bereich](/page-tags#geltungsbereich-arbeitsbereich-oder-bereich) gelten.
- **Unterseiten** in einem Bereich, wenn sich nichts davon unterscheidet. Einzelne Seiten lassen sich trotzdem eigens teilen, und in der Seitenleiste kannst du [einen Zweig fokussieren](/pages-and-spaces#einen-zweig-in-der-seitenleiste-fokussieren).

Für die Kunden A, B und C, an denen du allein arbeitest: ein Arbeitsbereich, ein privater Bereich „Kunden“ mit einer Seite pro Kunde und darunter Briefings, Notizen und eine Aufgaben-Datenbank. Soll Kunde B mitlesen oder sollen die Seiten von A in ein eigenes Git-Repository, bekommt dieser Kunde einen eigenen Bereich. Seiten lassen sich später in einen anderen Bereich verschieben (**Verschieben …** im Seitenmenü) – einfach anzufangen kostet also nichts.

## Rollen

| Rolle | Darf |
| --- | --- |
| **Eigentümer** | Alles, dazu Mitglieder, Gruppen, Bereiche (auch ihre Reihenfolge in der Seitenleiste), [Tags und Seiteneigenschaften](/page-tags#tags-und-eigenschaften) und den Arbeitsbereich selbst verwalten |
| **Bearbeiten** | Seiten anlegen und ändern, Tags und Eigenschaftswerte vergeben, neue Tags anlegen, kommentieren, teilen |
| **Ansehen** | Lesen und kommentieren |
| **Gast** | Nur ausdrücklich freigegebene Seiten und Bereiche, mit Ansehen oder Bearbeiten |

## Mitglieder einladen

**Einstellungen → Mitglieder → Mitglied einladen** öffnet ein Fenster (auf dem Handy von unten): E-Mail-Adresse, Rolle und – wenn nötig – **Als Gast einladen**. Ist auf der Instanz E-Mail eingerichtet, bekommt die Person eine Einladung. Sie legt mit dieser Adresse ein Konto an – auch wenn die Registrierung sonst geschlossen ist – oder meldet sich per SSO an; der Arbeitsbereich erscheint, sobald die Adresse bestätigt ist. Ohne E-Mail-Versand kopierst du danach unter **Ausstehende Einladungen** den **Einladungslink** (**Link kopieren**) und schickst ihn ihr selbst.

**Einladungslink:** Der Link öffnet die Registrierung mit der eingeladenen Adresse schon eingetragen – auch wenn die Registrierung sonst geschlossen ist. Ein Konto lässt sich damit nur für diese Adresse anlegen. Ohne E-Mail-Versand braucht die Person den Link; die Adresse allein reicht dann nicht.

**Nur bestätigte Adressen:** Ein bestehendes Konto übernimmt eine Einladung automatisch nur, wenn seine Adresse nachweislich ihm gehört – bestätigt per E-Mail-Link, durch die Administration oder vom SSO-Anbieter. Sonst (etwa auf einer Instanz ohne E-Mail-Versand, auf der sich jede Adresse registrieren lässt) zählt nur der Einladungslink: Wer ihn öffnet und sich anmeldet oder registriert, nimmt die Einladung an. Gib den Link deshalb nur der eingeladenen Person.

**Wo die Einladung ankommt:** Offene Einladungen stehen unter **Einstellungen → Mitglieder → Ausstehende Einladungen** – mit Rolle, Gast-Status und geteilten Seiten, wann und von wem eingeladen wurde. Dort lassen sie sich **erneut senden** (mit E-Mail-Versand) oder **zurückziehen**. Die eingeladene Person findet den Arbeitsbereich im Arbeitsbereich-Wechsel oben links und eine Benachrichtigung im **Posteingang** – mit einem neuen Konto sofort, mit einem bestehenden beim nächsten Öffnen von Flowplan (bei Single Sign-on beim nächsten Anmelden). Eine Seite lässt sich auch einzeln teilen, ohne den ganzen Arbeitsbereich: [Eine Seite mit einer Person teilen](/sharing#eine-seite-mit-einer-person-teilen).

**Registrierte Personen kommen sofort dazu:** Gehört die Adresse zu einem Konto mit bestätigter Adresse, ist die Person gleich Mitglied – ohne ausstehende Einladung, sie steht unter **Mitglieder**. Nach wenigen Sekunden erscheint der Arbeitsbereich in ihrem Wechsel, und der Posteingang meldet „Ada hat dich zu ‚Team‘ hinzugefügt“ mit **Öffnen** und **Verlassen** (Verlassen fragt wie unter **Einstellungen → Allgemein** nach dem Namen des Arbeitsbereichs). Für dich sieht die Antwort in beiden Fällen gleich aus – das Einladen verrät also nicht, welche Adressen ein Konto haben. Unbestätigte Adressen behalten die Einladung wie oben beschrieben. {since=0.9.8}

### Einladungslinks für mehrere Personen {since=0.9.8}

**Einstellungen → Mitglieder → Einladungslink erstellen** macht einen Link für mehrere Personen: Du wählst die Rolle (**Bearbeiten** oder **Ansehen**, auf Wunsch **Als Gast beitreten** – nie Eigentümer), wie lange er gilt (**24 Stunden**, **7 Tage** oder **30 Tage**) und auf Wunsch **Höchstens so viele Beitritte**. Links erstellen nur Eigentümer. Wer den Link öffnet, meldet sich an oder legt ein Konto an – auch wenn die Registrierung sonst geschlossen ist – und tritt mit der Rolle des Links bei. Öffnet ein Mitglied ihn noch einmal, ändert sich an der Rolle nichts und es zählt kein Beitritt.

Unter **Einladungslinks** stehen die offenen Links mit ihren Beitritten („1 von 5 Beitritten“), Ablauf und wer sie erstellt hat; **Kopieren** kopiert einen Link erneut, **Zurückziehen** beendet ihn sofort – wer schon beigetreten ist, bleibt Mitglied. Ein abgelaufener, zurückgezogener oder ausgeschöpfter Link sagt das beim Öffnen. Wer den Link hat, kann beitreten, solange er gilt – teile ihn also nur dort, wo er hingehört. Die Administration kann Einladungslinks für die ganze Instanz ausschalten ([Registrierung & Zugang](/user-management#anmeldung-sso)).

### Einladungen mit Gruppen {since=0.13.2}

Beim **Einladungslink erstellen** und beim **Mitglied einladen** wählst du unter **Gruppen** auf Wunsch eine oder mehrere [Gruppen](#gruppen) des Arbeitsbereichs. Wer über den Link beitritt oder die Einladung annimmt, bekommt die Rolle und kommt zusätzlich in diese Gruppen – mit allen Rechten, die die Gruppen haben. Ist die Person schon Mitglied, kommt sie ebenfalls in die Gruppen (beim Link, solange er gilt; es zählt kein Beitritt), ihre Rolle bleibt.

- Das Feld erscheint nur, wenn der Arbeitsbereich Gruppen hat. Gruppen wählen können wie die Gruppen selbst nur Eigentümer. Gruppen aus SSO, SCIM oder LDAP stehen nicht zur Wahl.
- Die Listen unter **Ausstehende Einladungen** und **Einladungslinks** zeigen die Gruppen („Gruppen: Design, Support“).
- Die Gruppen eines Links lassen sich später nicht ändern – zieh ihn zurück und erstelle einen neuen. Eine Einladung per E-Mail an dieselbe Adresse ersetzt Rolle und Gruppen.
- Wird eine Gruppe inzwischen gelöscht, fällt sie still weg; die anderen gelten weiter.
- Ein Eigentümer kommt über eine Einladung nie in eine Gruppe, die ihm private Inhalte öffnen würde, die er nicht sieht – wie beim Hinzufügen von Hand.

Bestehende Mitglieder lassen sich **Zum Gast machen** und umgekehrt **Zum Mitglied machen**. Private Bereiche behält die Person als Gast: Nur sie und wer dort freigegeben ist sehen sie, ihre übrigen Bereiche gehen an dich über. **Entfernst** du jemanden ganz, gehen alle Bereiche an dich über, auch die privaten, und du kannst sie lesen. {since=0.17.1}

**Namen ändern** setzt den Anzeigenamen eines Mitglieds, etwa wenn es nur den Vornamen eingetragen hat. Weil der Name im ganzen Konto gilt, geht das nur bei Personen, die zu keinem Arbeitsbereich gehören, dessen Eigentümer du nicht bist; sonst ist der Knopf ausgegraut und nennt den Grund – dann ändern die Person selbst oder die [Administration](/user-management) den Namen. Auch Namen aus SSO, LDAP oder SCIM bleiben gesperrt. Die Person bekommt eine Benachrichtigung und kann ihren Namen jederzeit unter **Konto & Sicherheit** wieder ändern; die Änderung steht im Aktivitätsprotokoll. {since=0.14.0}

## Gäste

Gäste sind Personen außerhalb des Teams, etwa Kunden oder Freelancer. Sie sehen nur Seiten und Bereiche, die für sie freigegeben wurden, samt Unterseiten, und können keine Seiten anlegen, niemanden einladen und keine Einstellungen ändern. Vorlagen des Arbeitsbereichs sehen sie nicht, nur eigene. Für Personen ganz ohne Konto gibt es stattdessen [Links mit eigenen Berechtigungen](/sharing#links-mit-eigenen-berechtigungen).

## Gruppen

**Einstellungen → Gruppen & Rechte**: Unter **Gruppen** eine Gruppe anlegen, etwa „Design“ oder „Vertrieb“, und mit **Verwalten** Mitglieder an- oder abhaken (mit Suche bei vielen Mitgliedern). Unter **Zugriff auf Bereiche** stellst du je Bereich die Sichtbarkeit ein und darunter je Gruppe **Ansehen** oder **Bearbeiten**; einzelnen Seiten gibst du eine Gruppe über **Teilen**. Neue Mitglieder einer Gruppe erhalten sofort ihre Rechte. Einen privaten Bereich sichtbar machen oder Gruppen Rechte darauf geben kann nur, wer ihn selbst sieht – auch als Eigentümer (siehe [Wie Rechte zusammenwirken](#wie-rechte-zusammenwirken)). {since=0.11.5}

**Umbenennen und löschen:** Im Dialog einer Gruppe (**Verwalten**) änderst du den Namen mit **Umbenennen**. Freigaben, Bereichsrechte, SSO-Zuordnungen, KI-Regeln und Grenzen hängen an der Gruppe selbst und gelten weiter; nur eine exportierte [Grenzen-Datei](/account-limits) nennt die Gruppe beim alten Namen – exportiere sie neu. **Gruppe löschen …** zeigt vorher, wo die Gruppe verwendet wird – Zugriff auf Bereiche, Freigaben von Seiten und Datenbanken, Rechte auf Einträge, Sichtbarkeit von Eigenschaften, SSO-Zuordnungen, KI-Regeln und Grenzen der Instanz – und fragt nach. Was die Gruppe gewährt hat, fällt weg; Personen behalten den Zugriff, den sie auf anderem Weg haben. Eigenschaften, die nur diese Gruppe sehen durfte, sehen danach nur noch die Besitzer der Datenbank. Gruppen aus SCIM, LDAP oder SSO – etwa die Tarifgruppen des Abrechnungsdienstes – sind keine Gruppen des Arbeitsbereichs und lassen sich hier weder umbenennen noch löschen: Sie werden dort verwaltet, wo sie herkommen. {since=0.13.0}

Wer in einem Bereich zusätzliche Rechte hat, siehst und änderst du auch direkt im Bereich: `…` → **Bereichseinstellungen …** → **Wer hat Zugriff** (siehe [Bereiche verwalten](/pages-and-spaces#bereiche-verwalten)). {since=0.13.0}

Mit Single Sign-on können Gruppen des Identitätsanbieters Mitglieder und Gruppen automatisch pflegen – siehe [SSO-Gruppen zuordnen](/sso-oidc#sso-gruppen-arbeitsbereichen-zuordnen).

Regale und Bücher der [Bibliothek](/library#rechte-fuer-regale-und-buecher) folgen denselben Rechten: Ein Regal ist ein Bereich, ein Buch eine Seite. {since=0.11.0}

## Wie Rechte zusammenwirken

1. Der **Bereich** gibt die Grundlage: öffentlich für alle Mitglieder oder privat für Freigegebene. Ein [Unterbereich](/subspaces) übernimmt die Rechte seines Bereichs oder hat eigene, die auch enger sein dürfen. {since=0.13.0}
2. **Seiten** erben die Rechte ihres Bereichs und ihrer übergeordneten Seiten; unter **Teilen** kommen Personen oder Gruppen dazu.
3. **Einträge** einer Datenbank lassen sich schreibgeschützt oder privat stellen (siehe [Datenbanken](/databases#rechte-pro-eintrag)). Eine als eigener Eintrag gelöste Wiederholung und der nächste Eintrag einer [wiederkehrenden Aufgabe](/databases#wiederkehrende-aufgaben) behalten Ersteller, Eintragsrechte und Freigaben des ursprünglichen Eintrags. {since=0.11.5}
4. **Eigenschaften** einer Datenbank lassen sich nur für Bearbeiter, Eigentümer oder ausgewählte Gruppen sichtbar oder bearbeitbar machen (siehe [Sichtbarkeit von Eigenschaften](/properties-and-formulas#sichtbarkeit-von-eigenschaften)).
5. Verknüpfte Datenbanken, Erwähnungen und Links geben nie zusätzliche Rechte: Wer die Quelle nicht lesen darf, sieht sie auch eingebettet nicht.

**Eine Freigabe kann Rechte auf einer Seite auch senken.** Wer unter **Teilen → Personen** zu einer Seite hinzugefügt wird, hat dort genau diese Rolle – auch wenn sie geringer ist als seine Rolle im Arbeitsbereich. Sie gilt für die Seite und ihre Unterseiten, außer eine Unterseite ist eigens mit der Person geteilt; bei mehreren Freigaben derselben Seite (persönlich und über eine Gruppe) zählt die höchste. Einem Mitglied gibt eine Freigabe nie mehr als seine Rolle im Arbeitsbereich. Beispiel: Im Familien-Arbeitsbereich ist deine Tochter Mitglied mit **Bearbeiten**. Teile als Eigentümer die Seite „Haushalt“ mit ihr als **Ansehen**: Sie liest sie und ihre Unterseiten, kann sie aber nicht ändern, und alles andere bleibt für sie bearbeitbar.
Eigentümer eines Arbeitsbereichs verwalten auch Bereiche anderer Mitglieder, erhalten dadurch aber keinen Lesezugriff auf deren private Seiten. Private Bereiche anderer können sie umbenennen, umsortieren, in den Papierkorb legen und wiederherstellen, und sie pflegen die Gruppen. Fürs Team sichtbar machen, Rechte darauf vergeben oder sich selbst in eine Gruppe mit Rechten darauf aufnehmen können sie aber nur, wenn sie den Bereich selbst sehen. {since=0.11.5}

Seiten, Einträge und Unterbereiche aus einem privaten Bereich herausnehmen (verschieben oder umwandeln) darf nur, wer ihn verwaltet und sieht. Wer dort nur bearbeitet, verschiebt innerhalb des Bereichs. {since=0.17.1}

Auch Admin-Rechte der Instanz geben keinen Zugriff auf Inhalte: Admins sehen nur, was ihnen Mitgliedschaft und Freigaben erlauben – was **Einstellungen → Instanz** über Konten und Arbeitsbereiche zeigt, steht unter [Was Admins sehen](/user-management#was-admins-sehen).

**Verschlüsselte Bereiche** gehen einen Schritt weiter: Dort entscheidet nicht nur das Recht auf dem Server, sondern der Schlüssel. Wer keinen Bereichsschlüssel bekommen hat, liest nichts – auch nicht Eigentümer des Arbeitsbereichs oder die Administration. Siehe [Verschlüsselte Bereiche](/encrypted-spaces).

## Seiten sperren und schützen

Beides steht im `…`-Menü einer Seite und in ihrem Rechtsklick-Menü in der Seitenleiste: {since=0.17.0}

- **Schreibgeschützt** (Schloss) verhindert versehentliche Änderungen. Alle können die Seite weiter lesen. Bis 0.16 hieß das **Seite sperren**.
- **Mit Passwort schützen** (Schlüssel) verbirgt den Inhalt, bis jemand das Schutzpasswort des Bereichs eingibt ([Geschützte Seiten](/encrypted-spaces#geschuetzte-seiten)). Bis 0.16 hieß das **Seite schützen**.

**Schreibgeschützt** ist eine Absicherung, kein Recht: Wer die Seite bearbeiten darf, schaltet es im selben Menü wieder aus. Es gilt nicht für Unterseiten. Für mehrere ausgewählte Seiten heißt es **Schreibschützen**.

Solange eine Seite schreibgeschützt ist:

- lässt sich ihr Inhalt nicht ändern – Text, die Einträge einer Datenbank, Whiteboards, Notizbücher, das Cover,
- auch Titel, Symbol, Darstellung und Aliasse nicht; sie lässt sich weder archivieren noch löschen (im Menü ausgegraut), geht aber mit ihrer Oberseite mit; **Duplizieren** geht, die Kopie ist bearbeitbar, {since=0.17.1}
- lässt sie sich nicht verschieben, veröffentlichen oder ihre Veröffentlichung ändern; der Reiter **Web** unter **Teilen** weist darauf hin,
- endet das Bearbeiten über [Links](/sharing#links-mit-eigenen-berechtigungen); Lesen über Links und eine bestehende Veröffentlichung funktionieren weiter,
- lassen sich PDFs darauf nicht anmerken und keine Besprechungen aufnehmen, und [MCP-Server](/mcp), Workflows, Schnellerfassung und Web-Clipper schreiben nicht hinein.

Um Inhalte weiter zu schützen:

- **Rechte:** Lege sie in einen privaten Bereich oder teile die Seite nur mit ausgewählten Personen (siehe oben).
- **Journal-PIN:** Ein [Journal lässt sich mit einer PIN sperren](/journal#pin-sperre).
- **Verschlüsselte Bereiche:** nur mit dem Bereichsschlüssel lesbar – ohne ihn lesen nicht einmal Eigentümer oder Administratoren mit ([Verschlüsselte Bereiche](/encrypted-spaces)).
- **Für Menschen außerhalb:** Freigabelinks und Veröffentlichungen können ein [Passwort und ein Ablaufdatum](/sharing#passwort-und-ablaufdatum) haben.

## Workflows: Rechte und „läuft als“

[Workflow-Seiten](/workflows) folgen den normalen Seitenrechten: Lesende sehen Status, Ablauf und Läufe; Bearbeitende (Vollmitglieder mit Bearbeitungsrecht) bauen, testen, aktivieren und pausieren. **Gäste** sehen Workflow-Seiten nicht und können keinen Workflow starten oder freigeben. Ein aktiver Workflow **läuft als** die Person, die ihn zuletzt aktiviert hat – er sieht und ändert nur, was sie darf, und pausiert, wenn sie ihre Rechte verliert.

## Speicherkontingent

Jeder Arbeitsbereich kann ein Kontingent haben. Uploads, Kopien, Vorlagen und Importe darüber werden abgelehnt. Die Belegung sehen Admins unter **Einstellungen → Instanz → Arbeitsbereiche**.
