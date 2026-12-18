// The currencies of number properties (modules/database-model/field-format.ts): the
// German name and the ISO code per format key, and the number formats built
// from them. Here because the label tables of i18n (modules/i18n/i18n-labels.ts)
// list them and i18n imports no feature.
export const currencies = {
  eur: ["Euro", "EUR"],
  usd: ["US-Dollar", "USD"],
  gbp: ["Britisches Pfund", "GBP"],
  chf: ["Schweizer Franken", "CHF"],
  jpy: ["Japanischer Yen", "JPY"],
  cny: ["Chinesischer Yuan", "CNY"],
  cad: ["Kanadischer Dollar", "CAD"],
  aud: ["Australischer Dollar", "AUD"],
  nzd: ["Neuseeland-Dollar", "NZD"],
  hkd: ["Hongkong-Dollar", "HKD"],
  sgd: ["Singapur-Dollar", "SGD"],
  sek: ["Schwedische Krone", "SEK"],
  nok: ["Norwegische Krone", "NOK"],
  dkk: ["Dänische Krone", "DKK"],
  pln: ["Polnischer Złoty", "PLN"],
  czk: ["Tschechische Krone", "CZK"],
  huf: ["Ungarischer Forint", "HUF"],
  ron: ["Rumänischer Leu", "RON"],
  try: ["Türkische Lira", "TRY"],
  rub: ["Russischer Rubel", "RUB"],
  inr: ["Indische Rupie", "INR"],
  idr: ["Indonesische Rupiah", "IDR"],
  krw: ["Südkoreanischer Won", "KRW"],
  twd: ["Neuer Taiwan-Dollar", "TWD"],
  thb: ["Thailändischer Baht", "THB"],
  php: ["Philippinischer Peso", "PHP"],
  myr: ["Malaysischer Ringgit", "MYR"],
  brl: ["Brasilianischer Real", "BRL"],
  mxn: ["Mexikanischer Peso", "MXN"],
  ars: ["Argentinischer Peso", "ARS"],
  clp: ["Chilenischer Peso", "CLP"],
  cop: ["Kolumbianischer Peso", "COP"],
  uyu: ["Uruguayischer Peso", "UYU"],
  zar: ["Südafrikanischer Rand", "ZAR"],
  ils: ["Israelischer Schekel", "ILS"],
  aed: ["VAE-Dirham", "AED"],
  sar: ["Saudi-Riyal", "SAR"],
} as const;
// Display formats of number properties (#1276: here with the currencies).
// Stored values never change; only their presentation does.
export const numberFormats = Object.fromEntries<string>([
  ["", "Zahl"],
  ["plain", "Zahl ohne Tausendertrennzeichen"],
  ["decimal2", "Zahl mit 2 Nachkommastellen"],
  ["percent", "Prozent"],
  ...Object.entries(currencies).map(([key, [name, code]]) => [key, `${name} (${code})`] as const),
]);
