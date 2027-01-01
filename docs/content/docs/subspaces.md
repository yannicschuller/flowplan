---
keywords: Unterbereich, Unterbereiche, Ordner, Bereich im Bereich, Wiki, Wiki-Startseite, Übersichtsseite, angeheftet, eigene Rechte, Zugriff, Gruppen, Abteilung, Handbuch, Karten, Cover, Symbol, Eigenschaften auf Karten
---

# Unterbereiche

Unterbereiche sind Ordner in einem Bereich: mit eigenen Seiten, eigenen Unterbereichen, einer Übersichtsseite und auf Wunsch eigenen Rechten.

**Mehr zum Thema:** [Seiten und Bereiche](/pages-and-spaces) · [Arbeitsbereiche und Rechte](/workspaces-and-permissions)

## Unterbereich anlegen {since=0.13.0}

**Unterbereich hinzufügen …** steht im **⋯**-Menü jedes Bereichs in der Seitenleiste, im Menü jedes Unterbereichs (Rechtsklick oder **⋯**) und auf seiner Übersichtsseite. Gib einen Namen ein und wähle, wer Zugriff hat:

- **Wie „Bereich“** (Standard): alle, die den übergeordneten Bereich sehen, mit denselben Rechten. Änderungen dort gelten auch hier.
- **Eigene Rechte**: nur du und wen du in den Einstellungen des Unterbereichs hinzufügst.

Unterbereiche gehen höchstens drei Ebenen tief: Bereich → Unterbereich → Unterbereich → Unterbereich. Anlegen darf, wer im übergeordneten Bereich bearbeiten darf. Verschlüsselte Bereiche haben keine Unterbereiche.

In der Seitenleiste steht ein Unterbereich als Ordner mit der Zahl seiner Seiten, darunter seine Seiten und Unterbereiche. Ein Schloss zeigt eigene Rechte. Der Pfeil klappt den Ordner auf und zu, ein Klick auf den Namen öffnet die Übersichtsseite. Öffnest du eine Seite in einem Unterbereich, klappen ihre Ordner auf, und der Pfad oben zeigt **Bereich / Unterbereich / Seite**.

Gibst du einem Unterbereich unter **⋯ → Bereichseinstellungen …** ein Symbol oder eine Farbe, steht es überall statt des Ordners: in der Seitenleiste, im Tab, im Kopf seiner Übersichtsseite und auf den Karten, in der Liste und in der Wiki-Startseite des Bereichs darüber. {since=0.13.2}

Zeig einen Unterbereich in seinen Einstellungen unter **Lesen und Bibliothek** als [Bibliothek](/library#regale-in-einem-bereich-sammeln), und ein Klick auf seinen Namen öffnet sein Regal statt der Übersichtsseite. So sammelst du viele Regale in einem Bereich. {since=0.18.0}

> [!TIP]
> Ein Unterbereich in einem Unterbereich öffnet sich mit einem Klick auf seinen Namen als eigene Übersichtsseite. Wie einen Ordner auf- und zuklappen kannst du ihn in der Seitenleiste mit dem Pfeil davor – dann stehen seine Seiten und Unterbereiche direkt darunter.

## Reihenfolge und Menü {since=0.13.2}

Die Unterbereiche eines Bereichs stehen in der Seitenleiste in einer Reihenfolge, die alle sehen – auf der Übersichtsseite darüber ebenso. Zieh einen Unterbereich mit der Maus über oder unter einen anderen im selben Bereich; eine Linie zeigt, wo er landet. Oder nimm im Menü des Unterbereichs **Nach oben** oder **Nach unten**. Umsortieren darf, wer im übergeordneten Bereich bearbeiten darf – wie bei Seiten. In einen anderen Bereich verschiebt das Ziehen nicht; das machst du [in den Einstellungen](#in-einen-anderen-bereich-verschieben).

Das Menü öffnest du mit einem Rechtsklick auf den Unterbereich, mit **⋯** an seiner Zeile, mit der Kontextmenü-Taste oder auf dem Handy durch langes Drücken. Es zeigt nur, was du darfst:

- **Öffnen** und **Einstellungen …** (wie das Zahnrad auf der Übersichtsseite)
- **Neue Seite** und **Unterbereich hinzufügen …** in diesem Unterbereich
- **Nach oben** / **Nach unten**
- **Alle aufklappen** / **Alle zuklappen**: seine Seiten und Unterbereiche darunter
- **Link kopieren**, [Offline behalten](/what-works-offline#offline-behalten), **Als Markdown exportieren …** und **Im Web veröffentlichen …** ([einen ganzen Bereich veröffentlichen](/publishing#einen-ganzen-bereich-veroeffentlichen)) {since=0.16.0}
- **In den Papierkorb …** (für alle, die ihn verwalten), mit derselben Rückfrage wie unten

## In einen anderen Bereich verschieben {since=0.18.0}

Unter **⋯ → Bereichseinstellungen … → Allgemein → Übergeordneter Bereich** legst du einen Bereich in einen anderen, einen Unterbereich in einen anderen übergeordneten Bereich oder mit **Kein übergeordneter Bereich** auf die oberste Ebene. Seiten und Unterbereiche ziehen mit. Zur Wahl stehen nur Bereiche, in denen du bearbeiten darfst und in die er passt: höchstens drei Ebenen tief, nicht verschlüsselt, nicht er selbst und nichts darunter. Verschieben darf, wer den Bereich verwaltet und sieht; aus einem privaten Bereich hinaus nur, wer auch diesen verwaltet.

Nach **Speichern** fragt Flowplan nach und nennt, wer Zugriff bekommt oder verliert:

- **Ohne eigene Rechte** folgt der Bereich seinem neuen Platz: Es sehen ihn alle, die den übergeordneten Bereich sehen, auf der obersten Ebene das ganze Team. Rechte, die ein Bereich der obersten Ebene an einzelne Personen, Gruppen oder Gäste vergeben hat, ruhen, solange er in einem anderen liegt.
- **Mit eigenen Rechten** sehen ihn weiterhin nur die Berechtigten.
- Wer den übergeordneten Bereich verwaltet, verwaltet auch den Bereich darin.
- Ist ein Bereich [für KI gesperrt](/ai#seiten-und-bereiche-fuer-die-ki-sperren), gilt das auch für die Bereiche darin. Die Frage sagt es, wenn die KI den Bereich nach dem Umzug lesen darf oder nicht mehr lesen darf.
- Sie nennt auch einen [Git-Export](/markdown-git-export#git-export-eines-bereichs) am neuen Platz, der den Bereich mitnimmt, und bei deinem eigenen privaten Bereich den Notfallzugriff deiner Vertrauenspersonen, der nur für private Bereiche der obersten Ebene gilt.
- In einem privaten Bereich steht außerdem: Wird das Konto gelöscht, dem er gehört, verschwinden auch alle Bereiche darin.

Namen stehen in der Frage nur, wenn du die Zugriffslisten beider Bereiche einsehen darfst. **Rückgängig** in der Meldung danach legt den Bereich zurück. Die Meldung bietet es nur an, wenn du ihn auch zurück verschieben darfst.

## Wer was sieht {since=0.13.0}

Unter **⋯ → Bereichseinstellungen …** am Unterbereich (oder dem Zahnrad auf seiner Übersichtsseite) steht **Wer hat Zugriff?**:

- **Wie „Bereich“**: Der Unterbereich folgt dem übergeordneten Bereich. Liegt er in einem privaten Bereich, ist auch er privat.
- **Eigene Rechte**: Nur die Besitzerin oder der Besitzer des Unterbereichs und die Personen und [Gruppen](/workspaces-and-permissions#gruppen) in der Liste – jeweils mit **Ansehen** (Lesen und Kommentieren) oder **Bearbeiten**. Das kann enger sein als der Bereich: Wer „Firma“ sieht, sieht „Personal“ deshalb noch nicht.

Unterbereiche darin erben diese Rechte wieder, oder sie haben eigene. Die Rechte gelten überall, wo Seiten auftauchen: Seitenleiste, Suche, Links und „Verlinkt von“, Erwähnungen, eingebettete Seiten, Exporte und Restore-Archive, die API und der MCP-Server, der Papierkorb. Wer einen Unterbereich nicht sehen darf, erfährt nicht einmal seinen Namen – es sei denn, eine einzelne Seite darin wurde ihm unter **Teilen** freigegeben.

Die Rechte ändert, wer den Unterbereich verwaltet: Eigentümer des Arbeitsbereichs und die Besitzerin oder der Besitzer des Unterbereichs oder eines Bereichs darüber. Auf „Wie Bereich“ zurückstellen oder Rechte vergeben darf nur, wer den Unterbereich selbst sieht.

> [!NOTE]
> Verschiebst du eine Seite in einen Unterbereich mit eigenen Rechten, sehen sie danach nur noch die Berechtigten; verschiebst du sie hinaus, sehen sie alle, die das Ziel sehen. Verschieben darf, wer in beiden Bereichen bearbeiten darf – wie zwischen Bereichen. Aus einem privaten Bereich oder einem Unterbereich mit eigenen Rechten hinaus verschiebt nur, wer ihn verwaltet. {since=0.17.1}

## Unterbereiche exportieren {since=0.17.0}

Exportierst du einen [ganzen Bereich](/export#einen-ganzen-bereich-exportieren) als Markdown-ZIP, PDF oder E-Book, sind alle Unterbereiche dabei, die du lesen darfst – im ZIP als verschachtelte Ordner, sonst als eigene Teile. Beim [Git-Export](/markdown-git-export#git-export-eines-bereichs) entscheidet der Schalter **Unterbereiche einschließen**. Nur einen Unterbereich exportierst du über **⋯ → Mehr → Als Markdown exportieren …** an ihm.

## Die Übersichtsseite {since=0.13.0}

Ein Klick auf einen Unterbereich öffnet seine Übersicht. Wie sie aussieht, wählst du in den Einstellungen unter **Übersichtsseite**:

- **Wiki-Startseite** (Standard): oben Name und Beschreibung, darunter die **angehefteten** Seiten, unter **Seiten** alle übrigen Seiten des Unterbereichs (mit angehefteten Seiten heißt der Abschnitt **Weitere Seiten**) {since=0.13.2}, unter **Unterbereiche** die Unterbereiche als Karten mit ihren ersten Seiten und „N Seiten →“, rechts **Zuletzt geändert** (auch aus Unterbereichen). Eine zuletzt geänderte Seite steht in beiden Listen. {since=0.13.2}
- **Karten**: alle Seiten und Unterbereiche als Karten, gefiltert nach Dokumenten, Ordnern oder Datenbanken. Hat eine Seite ein Cover, zeigt ihre Karte es oben als Vorschaubild. {since=0.13.2}
- **Liste**: eine Tabelle mit Titel, Art, Änderung, Erstellung und Unterseiten; ein Klick auf eine Spalte sortiert.
- **Eigene Seite**: Eine Seite des Unterbereichs ist die Übersicht und öffnet sich direkt.

Mit **Wiki-Startseite**, **Karten** und **Liste** oben auf der Übersicht wechselst du die Ansicht; wer im Unterbereich bearbeiten darf, ändert damit die Übersicht für alle. Seiten heftest du in der Liste oder unter **Seiten** mit der Stecknadel an.

## Was die Karten zeigen {since=0.13.2}

In der Ansicht **Karten** wählst du unter **Auf den Karten**, was jede Karte auf einen Blick zeigt:

- **Tags**: die [Tags](/page-tags) der Seite als farbige Chips (Standard: an).
- **Datum**: **Zuletzt geändert** (Standard), **Erstellt** oder **Kein Datum**.
- **Eigenschaften**: bis zu zwei [Eigenschaften](/page-tags) der Seiten. Eine Text-Eigenschaft steht als kurze Beschreibung unter dem Titel (höchstens zwei Zeilen), andere – etwa ein Datum oder eine Auswahl – als Zeile mit ihrem Namen.

Die Wahl gilt für den Unterbereich und alle, die ihn sehen; ändern darf sie, wer im Unterbereich bearbeiten darf. Die Karten zeigen nur Werte von Seiten, die du lesen darfst.

## Löschen, wiederherstellen, duplizieren {since=0.13.0}

- **⋯ → In den Papierkorb …** {since=0.18.0} fragt, wohin die Seiten gehen: **Nach „Bereich“ verschieben** (Seiten und Unterbereiche bleiben und bekommen dessen Rechte; nur wer den Unterbereich sieht und im Bereich bearbeiten darf) oder **Mit in den Papierkorb**.
- Ein Bereich im Papierkorb nimmt seine Unterbereiche mit; **Wiederherstellen** holt alles zurück, was mit ihm ging. Ein Unterbereich, dessen Bereich im Papierkorb liegt, kommt nur mit diesem zurück.
- **Bereich duplizieren** kopiert die Unterbereiche mit, die du sehen darfst. Eigene Rechte werden nicht kopiert: Die Kopie eines Unterbereichs mit eigenen Rechten sieht zunächst nur du.

> [!NOTE]
> Über die API ist ein Unterbereich ein Bereich mit `parent_id`: `space.create` mit `parentId`, `space.move` verschiebt ihn, `space.reorderChildren` mit `parentId` und `order` ändert die Reihenfolge der Unterbereiche eines Bereichs {since=0.13.2}, `space.overview` ändert Beschreibung, Übersicht, angeheftete Seiten und mit `cards` {since=0.13.2}, was die Karten zeigen; `GET /api/space-cards` liefert die Werte der gewählten Eigenschaften. Tags und Eigenschaften eines Bereichs gelten nicht in seinen Unterbereichen – lege sie für den ganzen Arbeitsbereich an, wenn sie überall gebraucht werden.
