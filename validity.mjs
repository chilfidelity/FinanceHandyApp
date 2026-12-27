/** @file validity.mjs
 * @brief Gültigkeit eines Merksatzes (Philipp, 22.12.2026, Ausbauschritt „Gedächtnis“ im Fahrplan). Ohne DOM.
 *
 * Der Zeitraum steht lesbar am Ende des Satzes: „Miete = 900 € (gilt bis 31.12.2026)“. So gilt er für Wissen,
 * Anweisungen und Fachwissen gleich, bleibt beim Bearbeiten von Hand erhalten und braucht kein neues Feld in der Akte.
 */
const MONTHS = "januar februar märz april mai juni juli august september oktober november dezember".split(" "),
  SUFFIX = /\s*\((?:gilt|gültig)\s+([^()]*)\)\s*$/i;

// Sieht nach einem Datum aus: Jahr, Tag.Monat oder Monatsname.
const DATED = new RegExp(
  "(?:19|20)\\d{2}|\\d{1,2}\\.\\s?\\d{1,2}|(?<!\\p{L})(?:" + MONTHS.join("|") + ")(?!\\p{L})",
  "iu"
);

const two = (n) => String(n).padStart(2, "0");
const today = () => new Date().toLocaleDateString("sv-SE");
const lastDay = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
/** Tag davor oder danach (JJJJ-MM-TT). */
export const shiftDay = (day, by) =>
  new Date(Date.parse(day + "T12:00:00Z") + by * 86400000).toISOString().slice(0, 10);
/** @brief Gibt es diesen Tag (JJJJ-MM-TT)? */
export function isDate(value) {
  const date = String(value ?? "");
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date))) return false;
  return new Date(date + "T12:00:00Z").toISOString().slice(0, 10) === date;
}
const german = (day) => day.split("-").reverse().join(".");

/** Eine Zeitangabe als Spanne {from, to}: Tag, Monat oder Jahr; null, wenn sie nicht eindeutig ist. */
function span(text) {
  const value = text
    .trim()
    .toLocaleLowerCase("de")
    .replace(/^(?:zum|dem|den|einschließlich)\s+/, "");
  let m = /^(\d{1,2})\.\s?(\d{1,2})\.\s?((?:19|20)\d{2})$/.exec(value) || null;
  if (!m && (m = /^((?:19|20)\d{2})-(\d{2})-(\d{2})$/.exec(value))) m = [m[0], m[3], m[2], m[1]];
  if (!m && (m = /^(\d{1,2})\.\s?(\p{L}+)\s+((?:19|20)\d{2})$/u.exec(value))) {
    const month = MONTHS.indexOf(m[2]) + 1;
    m = month ? [m[0], m[1], month, m[3]] : null;
  }
  if (m) {
    const [day, month, year] = m.slice(1).map(Number);
    if (month < 1 || month > 12 || day < 1 || day > lastDay(year, month)) return null;
    const iso = `${year}-${two(month)}-${two(day)}`;
    return { from: iso, to: iso };
  }
  m = /^(anfang|ende)?\s*(?:(?:des\s+)?jahre?s?\s+)?((?:19|20)\d{2})$/.exec(value);
  if (m) {
    const first = m[2] + "-01-01",
      last = m[2] + "-12-31";
    return m[1] === "anfang" ? { from: first, to: first } : m[1] ? { from: last, to: last } : { from: first, to: last };
  }
  m = /^(anfang|ende)?\s*(?:(\p{L}+)\s+|(\d{1,2})[./])((?:19|20)\d{2})$/u.exec(value);
  const month = m && (m[2] ? MONTHS.indexOf(m[2]) + 1 : Number(m[3]));
  if (!month || month > 12) return null;
  const start = `${m[4]}-${two(month)}-01`,
    end = `${m[4]}-${two(month)}-${lastDay(Number(m[4]), month)}`;
  return m[1] === "anfang" ? { from: start, to: start } : m[1] ? { from: end, to: end } : { from: start, to: end };
}

/**
 * @brief Liest „ab 01.01.2027“, „bis Ende 2026“, „von März 2026 bis Juni 2026“ oder „2026“.
 * @return {from, to} als JJJJ-MM-TT, leer = offen; null, wenn die Angabe nicht eindeutig ist
 */
export function readPeriod(phrase) {
  const text = String(phrase || "")
      .replace(/\s+/g, " ")
      .trim(),
    both = /^(?:(?:von|vom|ab|seit)\s+)?(.+?)\s*(?:\bbis\b|–)\s*(.+)$/i.exec(text);
  let from = "",
    to = "";
  if (/^bis\s/i.test(text)) to = span(text.slice(4))?.to || null;
  else if (both) [from, to] = [span(both[1])?.from || null, span(both[2])?.to || null];
  else if (/^(?:ab|seit)\s/i.test(text)) from = span(text.replace(/^\S+\s/, ""))?.from || null;
  else ({ from, to } = span(text.replace(/^(?:nur|im|am|für)\s+/i, "")) || { from: null, to: null });
  if (from === null || to === null || (from && to && from > to)) return null;
  return { from, to };
}

/** @brief Zeitraum in Worten: „gilt ab 01.01.2027“; leer ohne Grenze. */
export function periodText({ from = "", to = "" }) {
  if (from && to) return `gilt ${german(from)} bis ${german(to)}`;
  return from ? "gilt ab " + german(from) : to ? "gilt bis " + german(to) : "";
}

/**
 * @brief Trennt Satz und Zeitraum.
 * @return {text, from, to, unclear}; unclear = es steht ein Zeitraum da, den die App nicht versteht. Dann gilt der Satz
 * unbegrenzt und bleibt im Wortlaut.
 */
export function splitValidity(line) {
  const text = String(line || "").trim(),
    found = SUFFIX.exec(text);
  // „(gilt nur für Andrea)“ oder „(gilt bis auf Weiteres)“ ist kein Datum und gehört einfach zum Satz.
  if (!found || !DATED.test(found[1])) return { text, from: "", to: "", unclear: false };
  const period = readPeriod(found[1]);
  return period
    ? { text: text.slice(0, found.index).trim(), ...period, unclear: false }
    : { text, from: "", to: "", unclear: true };
}

/** @brief Hängt einen Zeitraum an den Satz; ein vorhandener wird ersetzt. */
export function withValidity(line, period) {
  const { text } = splitValidity(line),
    words = periodText(period);
  if (period.from && period.to && period.from > period.to) throw new Error("„Gilt ab“ liegt nach „Gilt bis“.");
  return words ? `${text} (${words})` : text;
}

/** @brief Stand eines Satzes am Tag: "gilt", "künftig" oder "abgelaufen". */
export function validityState(line, day = today()) {
  const { from, to } = splitValidity(line);
  return to && to < day ? "abgelaufen" : from && from > day ? "künftig" : "gilt";
}

/** @brief Überschneiden sich zwei Zeiträume? Leere Grenzen sind offen. */
export const overlaps = (a, b) => (!a.to || !b.from || b.from <= a.to) && (!b.to || !a.from || a.from <= b.to);
