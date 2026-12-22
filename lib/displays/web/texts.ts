// The texts of the display in a browser (client/), in one language: the
// page carries those of the request, /display/texts/<language> gives those
// of the display's own. The page itself knows no catalogue – the whole one
// would be many times its size. "{0}" is filled in by the page.
import { localeTag, translate, type Locale } from "../../i18n";

export function displayTexts(locale: Locale) {
  const t = translate(locale);
  return {
    // For dates and times ("en-GB").
    tag: localeTag(locale),
    // Pairing
    pairTitle: t("Dieses Display verbinden", "Connect this display"),
    pairHow: t("In Flowplan: Einstellungen → Instanz → Displays. Dort diesen Code eingeben oder den QR-Code scannen.", "In Flowplan: Settings → Instance → Displays. Enter this code there or scan the QR code."),
    pairWaiting: t("Wartet auf die Verbindung …", "Waiting for the connection …"),
    pairOff: t("Displays sind auf dieser Instanz ausgeschaltet. Ein Administrator kann sie unter Einstellungen → Instanz → Displays einschalten.", "Displays are switched off on this instance. An administrator can switch them on under Settings → Instance → Displays."),
    pairDeclined: t("Die Verbindung wurde abgelehnt.", "The connection was declined."),
    pairBusy: t("Zu viele Versuche. Es geht gleich weiter.", "Too many attempts. It continues in a moment."),
    newCode: t("Neuer Code", "New code"),
    fullScreen: t("Vollbild", "Full screen"),
    // Room
    free: t("Frei", "Free||room"),
    busy: t("Belegt", "Busy"),
    checkin: t("Check-in", "Check-in"),
    freeUntil: t("Frei bis {0}", "Free until {0}"),
    freeAllDay: t("Heute durchgehend frei", "Free for the rest of the day"),
    busyUntil: t("Belegt bis {0}", "Busy until {0}"),
    checkinBy: t("Bitte bis {0} einchecken, sonst wird der Raum frei.", "Please check in by {0}, otherwise the room becomes free."),
    checkIn: t("Einchecken", "Check in"),
    bookNow: t("Jetzt buchen", "Book now"),
    minutes: t("{0} Min.", "{0} min"),
    more: t("+{0} Min.", "+{0} min"),
    end: t("Beenden", "End||room"),
    endSure: t("Wirklich beenden?", "Really end?"),
    next: t("Heute noch", "Later today"),
    nothingNext: t("Heute keine weiteren Termine", "No more events today"),
    seats: t("{0} Plätze", "{0} seats"),
    elsewhere: t("Dieses Meeting findet woanders statt, nicht auf diesem Display.", "This meeting takes place elsewhere, not on this display."),
    // Live notes
    tasks: t("Aufgaben", "Tasks"),
    decisions: t("Entscheidungen", "Decisions"),
    notes: t("Notizen", "Notes"),
    summary: t("Zusammenfassung", "Summary"),
    transcribing: t("Dieses Meeting wird transkribiert", "This meeting is being transcribed"),
    // Everywhere
    noConnection: t("Keine Verbindung", "No connection"),
    noConnectionSince: t("Keine Verbindung seit {0}", "No connection since {0}"),
    failed: t("Das hat nicht geklappt. Bitte erneut versuchen.", "That didn't work. Please try again."),
    today: t("Heute", "Today"),
    moreItems: t("+{0} weitere", "+{0} more"),
    pageOf: t("{0} von {1}", "{0} of {1}"),
    guests: t("Unsere Gäste", "Our guests"),
  };
}
export type DisplayTexts = ReturnType<typeof displayTexts>;
