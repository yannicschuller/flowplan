// The texts of the display in a browser (client/), in one language: the
// page carries those of the request, /display/texts/<language> gives those
// of the display's own. The page itself knows no catalogue – the whole one
// would be many times its size. "{0}" is filled in by the page.
import { localeTag, translate, type Locale } from "@/modules/i18n/i18n";

export function displayTexts(locale: Locale) {
  const t = translate(locale);
  return {
    // For dates and times ("en-GB").
    tag: localeTag(locale),
    // Pairing
    pairTitle: t("Dieses Display verbinden", "Connect this display"),
    pairHow: t("Scanne den QR-Code oder gib diesen Code in K-Note ein: Einstellungen → Offline & Geräte. Displays für Räume koppelt die Verwaltung unter Instanz → Displays.", "Scan the QR code or enter this code in K-Note: Settings → Offline & devices. Administrators pair displays for rooms under Instance → Displays."),
    pairWaiting: t("Wartet auf die Verbindung …", "Waiting for the connection …"),
    pairOffTitle: t("Displays sind ausgeschaltet", "Displays are switched off"),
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
    // Calls and shared screens
    join: t("Am Meeting teilnehmen", "Join the meeting"),
    roomInCall: t("Der Raum ist im Anruf.", "The room is in the call."),
    callNotStarted: t("Der Anruf hat noch nicht begonnen.", "The call hasn't started yet."),
    callNoServer: t("Räume können diesem Anruf nicht beitreten.", "Rooms can't join this call."),
    connecting: t("Verbindung wird aufgebaut …", "Connecting …"),
    reconnecting: t("Verbindung unterbrochen. Neuer Versuch …", "Connection lost. Trying again …"),
    mediaFailed: t("Der Medienserver ist gerade nicht erreichbar.", "The media server can't be reached at the moment."),
    liveTooOld: t("Dieser Browser ist zu alt für Anrufe und geteilte Bildschirme.", "This browser is too old for calls and shared screens."),
    alone: t("Noch niemand sonst im Anruf", "Nobody else in the call yet"),
    listensOnly: t("Der Raum hört nur zu.", "The room only listens."),
    micOn: t("Mikrofon einschalten", "Switch the microphone on"),
    micOff: t("Mikrofon ausschalten", "Switch the microphone off"),
    camOn: t("Kamera einschalten", "Switch the camera on"),
    camOff: t("Kamera ausschalten", "Switch the camera off"),
    noMicrophone: t("Das Mikrofon lässt sich nicht einschalten. Ist eines angeschlossen und im Browser erlaubt?", "The microphone can't be switched on. Is one connected and allowed in the browser?"),
    noCamera: t("Die Kamera lässt sich nicht einschalten. Ist eine angeschlossen und im Browser erlaubt?", "The camera can't be switched on. Is one connected and allowed in the browser?"),
    leave: t("Verlassen", "Leave"),
    callEnded: t("Der Raum ist nicht mehr im Anruf.", "The room is no longer in the call."),
    // Sent here by somebody in the call (#1518)
    sentBy: t("Gesendet von {0}", "Sent by {0}"),
    sentComing: t("{0} sendet einen Anruf an dieses Display …", "{0} is sending a call to this display …"),
    sentQuiet: t("Mikrofon und Kamera bleiben aus, bis sie hier jemand einschaltet.", "The microphone and the camera stay off until somebody here switches them on."),
    sentWatches: t("Dieses Display schaut und hört nur zu.", "This display only watches and listens."),
    sentEnd: t("Hier beenden", "End it here"),
    sentEnded: t("Der Anruf auf diesem Display ist beendet.", "The call on this display has ended."),
    soundOn: t("Ton einschalten", "Switch the sound on"),
    recording: t("Wird aufgezeichnet", "Being recorded"),
    recordedJoin: t("Dieser Anruf wird aufgezeichnet. Sind alle im Raum einverstanden?", "This call is being recorded. Does everybody in the room agree?"),
    recordingAsk: t("{0} möchte den Anruf aufzeichnen. Sind alle im Raum einverstanden?", "{0} would like to record the call. Does everybody in the room agree?"),
    somebody: t("Jemand", "Somebody"),
    agree: t("Einverstanden", "Agree"),
    agreeJoin: t("Einverstanden, teilnehmen", "Agree and join"),
    refuse: t("Ablehnen", "Decline"),
    cancel: t("Abbrechen", "Cancel"),
    shareTitle: t("Bildschirm teilen", "Share screen"),
    shareHow: t("Auf dem Laptop öffnen: {0}", "Open on the laptop: {0}"),
    shareShort: t("Bildschirm teilen: {0}, Code {1}", "Share a screen: {0}, code {1}"),
    shareStop: t("Teilen beenden", "Stop sharing"),
    screenSoon: t("Das Bild kommt gleich …", "The picture is on its way …"),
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
