// The names of the icon library's colours and symbols in the interface's
// language, for the page icon dialog and the whiteboard's icons.
import { iconColors, type LibraryIconName } from "@/lib/icon-library";
import { colorLabel } from "./color-label";

type T = (de: string, en: string) => string;

export function iconColorLabel(value: string, t: T) {
  const color = iconColors.find(([, c]) => c === value)?.[0] ?? "gray";
  return color === "brown" ? t("Braun", "Brown") : color === "black" ? t("Schwarz", "Black") : colorLabel(color, t);
}

// The name of a symbol first, then what it stands for: words to search by.
const words = (t: T): Record<LibraryIconName, string> => ({
  House: t("Haus, Start", "House, home"),
  Briefcase: t("Aktentasche, Arbeit, Projekt", "Briefcase, work, project"),
  Rocket: t("Rakete, Start", "Rocket, launch"),
  Lightbulb: t("Glühbirne, Idee", "Light bulb, idea"),
  Star: t("Stern, Favorit", "Star, favourite"),
  Heart: t("Herz, Liebe", "Heart, love"),
  Flag: t("Flagge, Ziel", "Flag, goal"),
  Target: t("Ziel, Zielscheibe", "Target, goal"),
  Trophy: t("Pokal, Erfolg", "Trophy, success"),
  Calendar: t("Kalender, Termin", "Calendar, event"),
  Clock: t("Uhr, Zeit", "Clock, time"),
  Bell: t("Glocke, Hinweis", "Bell, reminder"),
  Book: t("Buch, Lesen", "Book, reading"),
  BookOpen: t("Offenes Buch, Wiki", "Open book, wiki"),
  Notebook: t("Notizbuch, Heft", "Notebook, exercise book"),
  NotePencil: t("Notiz, Schreiben", "Note, writing"),
  FileText: t("Dokument, Datei", "Document, file"),
  Folder: t("Ordner, Ablage", "Folder, filing"),
  Archive: t("Archiv, Kiste", "Archive, box"),
  Tag: t("Etikett, Preis", "Label, price"),
  Bookmark: t("Lesezeichen, Merken", "Bookmark, saved"),
  CheckCircle: t("Haken, erledigt, Aufgabe", "Tick, done, task"),
  ListChecks: t("Checkliste, Aufgaben", "Checklist, tasks"),
  Kanban: t("Kanban, Board", "Kanban, board"),
  ChartBar: t("Balkendiagramm, Statistik", "Bar chart, statistics"),
  ChartLine: t("Liniendiagramm, Verlauf", "Line chart, trend"),
  ChartPie: t("Kreisdiagramm, Anteile", "Pie chart, shares"),
  Table: t("Tabelle, Raster", "Table, grid"),
  Database: t("Datenbank, Daten", "Database, data"),
  Code: t("Code, Programmieren", "Code, programming"),
  Terminal: t("Konsole, Terminal", "Terminal, console"),
  Bug: t("Käfer, Fehler", "Bug, error"),
  Gear: t("Zahnrad, Einstellungen", "Gear, settings"),
  Wrench: t("Schraubenschlüssel, Werkzeug", "Wrench, spanner, tool"),
  Hammer: t("Hammer, Werkzeug, Bauen", "Hammer, tool, building"),
  Lock: t("Schloss, privat", "Lock, private"),
  Key: t("Schlüssel, Zugang", "Key, access"),
  Shield: t("Schild, Schutz, Sicherheit", "Shield, protection, security"),
  Users: t("Personen, Team, Gruppe", "People, team, group"),
  User: t("Person, Kontakt", "Person, contact"),
  UserCircle: t("Profil, Konto", "Profile, account"),
  ChatCircle: t("Sprechblase, Chat", "Speech bubble, chat"),
  Envelope: t("Briefumschlag, E-Mail", "Envelope, e-mail"),
  Phone: t("Telefon, Anruf", "Phone, call"),
  Globe: t("Globus, Welt, Web", "Globe, world, web"),
  MapPin: t("Stecknadel, Ort, Karte", "Pin, place, map"),
  Airplane: t("Flugzeug, Flug, Reise", "Plane, flight, travel"),
  Car: t("Auto, Fahrt", "Car, drive"),
  Train: t("Zug, Bahn", "Train, railway"),
  Coffee: t("Kaffee, Pause", "Coffee, break"),
  Pizza: t("Pizza, Essen", "Pizza, food"),
  ShoppingCart: t("Einkaufswagen, Einkauf", "Shopping cart, shopping"),
  CreditCard: t("Kreditkarte, Zahlung", "Credit card, payment"),
  Money: t("Geldschein, Geld", "Banknote, money"),
  Bank: t("Bank, Institution", "Bank, institution"),
  Receipt: t("Beleg, Rechnung", "Receipt, invoice"),
  Gift: t("Geschenk, Geburtstag", "Gift, birthday"),
  Camera: t("Kamera, Foto", "Camera, photo"),
  Image: t("Bild, Galerie", "Picture, gallery"),
  MusicNote: t("Note, Musik", "Musical note, music"),
  FilmSlate: t("Filmklappe, Video", "Clapperboard, film, video"),
  GameController: t("Gamecontroller, Spiel", "Game controller, game"),
  PaintBrush: t("Pinsel, Malen, Design", "Paintbrush, painting, design"),
  Palette: t("Farbpalette, Farben, Design", "Palette, colours, design"),
  PencilSimple: t("Stift, Entwurf", "Pencil, draft"),
  Sparkle: t("Funkeln, neu", "Sparkle, new"),
  Sun: t("Sonne, Wetter, Tag", "Sun, weather, day"),
  Moon: t("Mond, Nacht", "Moon, night"),
  Cloud: t("Wolke, Wetter", "Cloud, weather"),
  Leaf: t("Blatt, Natur", "Leaf, nature"),
  Tree: t("Baum, Wald", "Tree, forest"),
  Flower: t("Blume, Garten", "Flower, garden"),
  Fire: t("Feuer, Flamme", "Fire, flame"),
  Lightning: t("Blitz, Energie", "Lightning, energy"),
  Atom: t("Atom, Wissenschaft", "Atom, science"),
  Flask: t("Kolben, Labor", "Flask, laboratory"),
  GraduationCap: t("Doktorhut, Studium", "Graduation cap, studies"),
  Student: t("Lernende Person, Schule", "Student, school"),
  Buildings: t("Gebäude, Firma", "Buildings, company"),
  Storefront: t("Laden, Geschäft", "Shop, business"),
  Handshake: t("Händedruck, Partner", "Handshake, partner"),
  Megaphone: t("Megafon, Ankündigung", "Megaphone, announcement"),
  Newspaper: t("Zeitung, Neuigkeiten", "Newspaper, news"),
  Question: t("Fragezeichen, Hilfe", "Question mark, help"),
  Info: t("Info, Hinweis", "Info, note"),
  Warning: t("Warnung, Achtung", "Warning, caution"),
  Compass: t("Kompass, Richtung", "Compass, direction"),
  Cube: t("Würfel, Produkt", "Cube, product"),
  Plant: t("Pflanze, Wachstum", "Plant, growth"),
  Package: t("Paket, Lieferung", "Parcel, package, delivery"),
  Wallet: t("Geldbörse, Ausgaben", "Wallet, expenses"),
  Stethoscope: t("Stethoskop, Gesundheit", "Stethoscope, health"),
  Barbell: t("Hantel, Sport", "Barbell, sport"),
});

// Every symbol with its name and whether it fits a search: by these words, or
// by its English name in the icon set.
export function libraryIconNames(t: T, query = "") {
  const term = query.trim().toLocaleLowerCase();
  return Object.entries(words(t))
    .map(([name, text]) => ({ name, label: text.split(/[,،，、]/)[0].trim(), words: text }))
    .filter((icon) => !term || icon.name.toLowerCase().includes(term) || icon.words.toLocaleLowerCase().includes(term));
}
