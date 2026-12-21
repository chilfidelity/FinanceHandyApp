/** @file redaction.mjs
 * @brief Gemeinsamer Filter für Desktop- und Handy-Chat.
 */
/** @brief Schwärzt IBAN, Steuernummer, Steuer-ID und lange Kennnummern. Beträge und Daten bleiben lesbar. */
export function redact(text) {
  return String(text)
    .replace(
      /(?<![A-Za-z])(?:DE|AT|CH|LI|LU|NL|BE|FR|ES|IT|IE|LT|EE|GB)\d{2}(?:[ -]?[A-Z0-9]{4}){3,7}(?:[ -]?[A-Z0-9]{1,3})?(?![A-Za-z0-9])/g,
      "[IBAN]"
    )
    .replace(/(?<![A-Za-z])DE\d{2}(?:[ -]?\d){18}/gi, "[IBAN]")
    .replace(/(?<!\d)\d{2,3} ?\/ ?\d{3} ?\/ ?\d{4,5}(?!\d)/g, "[Steuernummer]")
    .replace(/(?<!\d)\d{2} \d{3} \d{3} \d{3}(?!\d)/g, "[Steuer-ID]")
    .replace(/[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,4}/gu, "[E-Mail]")
    .replace(/(?<!\d)(?:\d{4}[ -]){3}\d{4}(?!\d)/g, "[Kartennummer]")
    .replace(/(?<![\d.,])(?:\+49 ?|0)1[5-7]\d[ /-]?\d{3,4}[ -]?\d{3,5}(?!\d)/g, "[Telefon]")
    .replace(/\d{8,}/g, (run, at, all) => (isFraction(run, at, all) ? run : "[Nr.]"));
}

/** Keine Kennnummer sind nur Nachkommastellen einer freistehenden Zahl (Kurs, Krypto-Menge). */
function isFraction(run, at, all) {
  const before = all.slice(Math.max(0, at - 12), at),
    after = all.slice(at + run.length);
  return /(?:^|[\s("'+:·=-])\d{1,7}[.,]$/.test(before) && !/^[.,/-]?\d/.test(after);
}

/** @file redaction.mjs
 * @brief Gemeinsamer Filter für Desktop- und Handy-Chat.
 */
/** @brief Schwärzt alle Zeichenketten eines Auftrags. Zahlen und Feldnamen bleiben. */
export function redactDeep(value) {
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, redactDeep(v)]));
  return value;
}
