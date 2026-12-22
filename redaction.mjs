/** @file redaction.mjs
 * @brief Gemeinsamer Filter für Desktop- und Handy-Chat.
 *
 * Geschwärzt wird, was sich am Aufbau oder am Wort davor erkennen lässt. Trennzeichen dürfen auch geschützte und
 * schmale Leerzeichen, Punkte, Striche oder (bei IBANs) Zeilenumbrüche sein, wie sie aus PDFs und Kontoauszügen kommen.
 * Ein Filter erkennt nie alles: Namen, Orte und Beträge bleiben lesbar.
 */
// Länge der IBAN je Land: Was danach kommt (etwa ein Betrag), bleibt stehen.
const IBAN_LENGTH = {
  DE: 22,
  AT: 20,
  CH: 21,
  LI: 21,
  LU: 20,
  NL: 18,
  BE: 16,
  FR: 27,
  ES: 24,
  IT: 27,
  IE: 22,
  LT: 20,
  EE: 20,
  GB: 22
};
const COUNTRIES = Object.keys(IBAN_LENGTH).join("|"),
  // Waagerechte Leerzeichen (auch U+00A0 und U+202F), Strich, Punkt
  GAP = "[^\\S\\n\\r]",
  DATE = "(?!\\d{4}-\\d\\d-\\d\\d|\\d\\d?\\.\\d\\d?\\.\\d{2,4})";
const RULES = [
  [new RegExp(`(?<![A-Za-z])DE[\\s.-]{0,2}\\d{2}(?:[\\s.-]{0,3}\\d){18}`, "gi"), "[IBAN]"],
  [
    new RegExp(
      `(?<![A-Za-z0-9])(${COUNTRIES})\\d{2}(?:[\\s.-]{0,3}[A-Z0-9]{4}){3,7}(?:[\\s.-]{0,3}[A-Z0-9]{1,3})?(?![A-Za-z0-9])`,
      "g"
    ),
    foreignIban
  ],
  // Mit dem Wort davor genügt der Zusammenhang, auch bei ungewöhnlicher Schreibweise.
  [
    /((?:St(?:euer)?\.?[- ]?Nr\.?|Steuer-?nummer)\s{0,3}:?\s{0,3})\d(?:[\s/.-]{0,2}\d){9,12}(?!\d)/gi,
    "$1[Steuernummer]"
  ],
  [
    /((?:Steuer-?ID(?:-?Nr\.?)?|IdNr\.?|Identifikations-?nummer|\bTIN)\s{0,3}:?\s{0,3})\d(?:[\s/.-]{0,2}\d){10}(?!\d)/gi,
    "$1[Steuer-ID]"
  ],
  [/((?:\bBLZ|Bankleitzahl)\s{0,3}:?\s{0,3})\d{3}\s?\d{3}\s?\d{2}(?!\d)/gi, "$1[BLZ]"],
  [/((?:\bBIC|\bSWIFT)(?:-?Code)?\s{0,3}:?\s{0,3})[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?(?![A-Za-z0-9])/g, "$1[BIC]"],
  [
    new RegExp(
      `((?:Konto(?:nummer|-?Nr\\.?)|\\bKto\\.?(?:[ -]?Nr\\.?)?)\\s{0,3}:?\\s{0,3})${DATE}(?:\\d{5,}|\\d{1,4}(?:${GAP}\\d{2,4}){1,3}(?![\\d.,]))`,
      "gi"
    ),
    "$1[Nr.]"
  ],
  [
    new RegExp(
      `((?:\\bTel\\.?|Telefon(?:nummer)?|\\bFon|Mobil(?:nummer)?|Handy(?:nummer)?|\\bFax)\\s{0,3}:?\\s{0,3})${DATE}\\+?\\d(?:[ \\u00a0\\u202f/()-]{0,3}\\d){5,14}(?!\\d)`,
      "gi"
    ),
    "$1[Telefon]"
  ],
  [/(?<!\d)\d{2,3}\s?[/-]\s?\d{3,4}\s?[/-]\s?\d{4,5}(?!\d)/g, "[Steuernummer]"],
  [/(?<!\d)\d{5}\s?\/\s?\d{5}(?!\d)/g, "[Steuernummer]"],
  // Versicherungsnummer der Rentenversicherung: Bereich, Geburtsdatum, Buchstabe, Serie
  [new RegExp(`(?<![A-Za-z0-9])\\d{2}${GAP}?\\d{6}${GAP}?[A-Z]${GAP}?\\d{3}(?![A-Za-z0-9])`, "g"), "[SV-Nummer]"],
  [
    new RegExp(`(?<![\\d.,])\\d{2}(?:${GAP}|-)\\d{3}(?:${GAP}|-)\\d{3}(?:${GAP}|-)\\d{3}(?![\\d.,]?\\d)`, "g"),
    "[Steuer-ID]"
  ],
  [
    new RegExp(`(?<![\\d.,])\\d{3}(?:${GAP}|-)\\d{3}(?:${GAP}|-)\\d{3}(?:${GAP}|-)\\d{2}(?![\\d.,]?\\d)`, "g"),
    "[Steuer-ID]"
  ],
  [/[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,4}/gu, "[E-Mail]"],
  [new RegExp(`(?<!\\d)(?:\\d{4}(?:${GAP}|-)){3}\\d{4}(?!\\d)`, "g"), card],
  [new RegExp(`(?<!\\d)3[47]\\d{2}(?:${GAP}|-)\\d{6}(?:${GAP}|-)\\d{5}(?!\\d)`, "g"), "[Kartennummer]"],
  [
    new RegExp(
      `(?<![\\d.,])(?:\\+|00)4[139](?:${GAP}|[/()-]){0,3}${DATE}\\d(?:(?:${GAP}|[/()-]){0,3}\\d){6,12}(?![\\d.,]?\\d)`,
      "g"
    ),
    "[Telefon]"
  ],
  [new RegExp(`(?<![\\d.,])01[5-7]\\d(?:(?:${GAP}|[/-]){0,3}\\d){6,9}(?!\\d)`, "g"), "[Telefon]"],
  [new RegExp(`(?<![\\d.,/-])0[2-9]\\d{1,3}(?:${GAP}?[/-]${GAP}?|${GAP})\\d{5,8}(?![\\d.,]?\\d)`, "g"), "[Telefon]"],
  [/\d{8,}/g, (run, at, all) => (isFraction(run, at, all) ? run : "[Nr.]")]
];
/** @brief Schwärzt IBAN, Steuernummer, Steuer-ID, Telefon und lange Kennnummern. Beträge und Daten bleiben lesbar. */
export function redact(text) {
  let out = String(text);
  for (const [pattern, by] of RULES) out = out.replace(pattern, by);
  return out;
}

/** Vier Jahreszahlen nebeneinander (Tabellenkopf) sind keine Karte. */
function card(run) {
  return (run.match(/\d{4}/g) || []).every((part) => /^(?:19|20)\d\d$/.test(part)) ? run : "[Kartennummer]";
}

/** Ausländische IBAN bis zu ihrer festen Länge; eine ISIN mit folgendem Text („IE00B4L5Y983 MSCI“) ist keine. */
function foreignIban(run, country) {
  const compact = run.replace(/[\s.-]/g, "");
  if (/^[A-Z]{2}[A-Z0-9]{9}\d(?![A-Za-z0-9])/.test(run) && !validIban(compact.slice(0, IBAN_LENGTH[country])))
    return run;
  let left = IBAN_LENGTH[country],
    end = 0;
  while (end < run.length && left > 0) if (/[A-Z0-9]/.test(run[end++])) left--;
  return "[IBAN]" + run.slice(end);
}
/** Prüfsumme nach ISO 13616. */
function validIban(iban) {
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const digit of digits) rest = (rest * 10 + Number(digit)) % 97;
  return iban.length > 14 && rest === 1;
}

/** Keine Kennnummer sind nur Nachkommastellen einer freistehenden Zahl (Kurs, Krypto-Menge). */
function isFraction(run, at, all) {
  const before = all.slice(Math.max(0, at - 12), at),
    after = all.slice(at + run.length);
  return /(?:^|[\s("'+:·=-])\d{1,7}[.,]$/.test(before) && !/^[.,/-]?\d/.test(after);
}

/**
 * @brief Schwärzt alle Zeichenketten eines Auftrags, auch in Feldnamen (selbst vergebene Kategorien). Zahlen bleiben.
 */
export function redactDeep(value) {
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      const base = redact(key);
      let name = base;
      for (let n = 2; Object.hasOwn(out, name); n++) name = `${base} (${n})`;
      out[name] = redactDeep(v);
    }
    return out;
  }
  return value;
}
