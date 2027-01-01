// The rules speak German, as the server's messages do (translated in the
// browser); the tool is English. tests/flowlet-cli.test.ts checks that every
// message of the rules has its English here.
export const ENGLISH: [RegExp, string][] = [
  [/^Höchstens 200 Dateien je Flowlet-Paket\.$/, "At most 200 files per Flowlet."],
  [/^Unzulässiger Dateiname im Paket: (.*)$/s, "This file name is not allowed (letters, digits, _ . - and at most eight folders): $1"],
  [/^Dieser Dateityp ist in Flowlets nicht erlaubt: (.*)$/s, "This file type is not allowed in Flowlets: $1"],
  [/^Die Datei ist größer als 2 MB: (.*)$/s, "The file is larger than 2 MB: $1"],
  [/^Das entpackte Flowlet-Paket ist größer als 10 MB\.$/, "The files are larger than 10 MB together."],
  [/^Im Paket fehlt flowplan-plugin\.json\.$/, "flowplan-plugin.json is missing."],
  [/^Das Manifest ist größer als 64 KB\.$/, "The manifest is larger than 64 KB."],
  [/^Das Manifest ist kein gültiges JSON\.$/, "The manifest is not valid JSON."],
  [/^Flowlets brauchen ein Manifest mit „manifestVersion“: 2\.$/, "Flowlets need a manifest with \"manifestVersion\": 2."],
  [/^Das Manifest ist ungültig: (.*)$/s, "Manifest, $1"],
  [/^Die Einstiegsseite fehlt im Paket: (.*)$/s, "The entry page is missing: $1"],
  [/^Unbekannte Berechtigung\.$/, "Unknown permission."],
  [/^Schlüssel bestehen aus Buchstaben, Ziffern, _ und -\.$/, "Keys start with a letter and hold letters, digits, _ and - (at most 40)."],
  [/^1 bis 30 Eigenschaften\.$/, "1 to 30 properties."],
  [/^Der Einstieg muss ein Pfad im Paket sein\.$/, "The entry must be a path inside the bundle."],
  [/^Höchstens 20 Felder\.$/, "At most 20 fields."],
  [/^Version im Format 1\.2\.3 angeben\.$/, "Write the version as 1.2.3."],
  [/^Blocktypen bestehen aus Kleinbuchstaben, Ziffern und Bindestrichen\.$/, "Block types hold lower-case letters, digits and hyphens."],
  [/^Blocktypen müssen eindeutig sein\.$/, "Block types must be unique."],
  [/^Höchstens 5 Datenquellen\.$/, "At most 5 data sources."],
  [/^Höchstens 10 Aktionen\.$/, "At most 10 actions."],
  [/^Höchstens 10 Ereignisse\.$/, "At most 10 events."],
  [/^Höchstens 20 Einstellungen\.$/, "At most 20 settings."],
  [/^Unbekannte Datenquelle: (.*)$/s, "Unknown data source: $1"],
  [/^Berechtigungen für Einträge brauchen eine Datenquelle\.$/, "Record permissions need a data source."],
  [/^Die Aktion braucht die Berechtigung (.*)\.$/s, "The action needs the permission $1."],
  [/^Unbekannte Eigenschaft: (.*)$/s, "Unknown property: $1"],
  [/^Unbekannte Eingabe: (.*)$/s, "Unknown input: $1"],
  [/^Unbekannter Wert: (.*)$/s, "Unknown value: $1"],
  [/^Es fehlt ein Wert: (.*)$/s, "A value is missing: $1"],
  [/^(.*): Wert passt nicht zum Typ (.*)\.$/s, "$1: the value does not fit the type $2."],
  [/^Ereignisse brauchen die Berechtigung workflow\.trigger\.$/, "Events need the permission workflow.trigger."],
];
export function english(message: string) {
  for (const [pattern, text] of ENGLISH) if (pattern.test(message)) return message.replace(pattern, text);
  return message;
}
