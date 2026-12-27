/** @file note-scope.mjs
 * @brief Für wen ein Merksatz gilt und auf welchem Beleg er beruht (Philipp, 27.12.2026, Ausbauschritt „Gedächtnis“).
 *
 * Beides steht wie der Zeitraum (validity.mjs) lesbar am Ende des Satzes: „Miete = 900 € (für Andrea) (Beleg:
 * Mietvertrag.pdf) (gilt bis 31.12.2026)“. So gilt es für Wissen, Anweisungen und Fachwissen gleich und übersteht das
 * Bearbeiten von Hand. Ohne DOM.
 */
import { splitValidity, withValidity } from "./validity.mjs";

/** Personen, denen ein Merksatz gehören kann; leer = alle. */
export const NOTE_PEOPLE = ["Philipp", "Andrea"];
const FOR = /\s*\(für (Philipp|Andrea)\)\s*$/i,
  SOURCE = /\s*\(Beleg: ([^()]{1,160})\)\s*$/i;

/**
 * @brief Zerlegt einen Merksatz: {text, person, source, from, to, unclear}. text ist der Satz ohne Zusätze.
 */
export function splitNote(line) {
  const { text: said, ...period } = splitValidity(line);
  let text = said,
    person = "",
    source = "";
  for (let i = 0; i < 2; i++) {
    const who = !person && FOR.exec(text),
      from = !source && SOURCE.exec(text);
    if (who) person = NOTE_PEOPLE.find((p) => p.toLowerCase() === who[1].toLowerCase());
    if (from) source = from[1].trim();
    if (who || from) text = text.slice(0, (who || from).index).trim();
  }
  return { text, person, source, ...period };
}

/** Dateiname ohne Klammern, sonst endete die Angabe mitten im Namen. */
const plainSource = (name) =>
  String(name || "")
    .replace(/[()\s]+/g, " ")
    .trim()
    .slice(0, 160);

/** @brief Setzt Person und Beleg eines Merksatzes, leer = keine Angabe; der Zeitraum bleibt. */
export function withScope(line, { person = "", source = "" }) {
  if (person && !NOTE_PEOPLE.includes(person)) throw new Error("Diese Person gibt es nicht.");
  const { text, from, to } = splitNote(line),
    file = plainSource(source),
    said = [text, person && `(für ${person})`, file && `(Beleg: ${file})`].filter(Boolean).join(" ");
  return from || to ? withValidity(said, { from, to }) : said;
}

/**
 * @brief Passt ein Merksatz zu den Personen einer Frage? Gehört er jemand anderem als der genannten Person, nein.
 * @param question Frage; ohne Namen passt jeder Merksatz
 */
export function forPerson(line, question) {
  const { person } = splitNote(line);
  if (!person) return true;
  const named = NOTE_PEOPLE.filter((p) => new RegExp(`(?<!\\p{L})${p}s?(?!\\p{L})`, "iu").test(String(question || "")));
  return !named.length || named.includes(person);
}
