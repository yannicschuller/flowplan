// Guests of an edit link: the server names them for everyone with a German
// word, "Gast" or "Gast · <name of the link>" (lib/share-canvas.ts,
// lib/share-presence.ts). Shown in the reader's language.
export const guestLabel = (t: (de: string, en: string) => string, name: string) => (/^Gast(?: · |$)/.test(name) ? t("Gast", "Guest") + name.slice("Gast".length) : name);
