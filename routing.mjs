/** @file routing.mjs
 * @brief Frage → Fachbereich über eine Schlüsselworttabelle (V8). Ohne Importe, ohne Modell.
 *
 * Schreibweise der Schlüssel, je Wort: "wort" genau · "wort*" Wortanfang · "*wort" Wortende · "*wort*" enthalten.
 * Mehrere Wörter sind eine Folge direkt hintereinander. Frage und Schlüssel werden gleich normalisiert:
 * Kleinschreibung, ß = ss, Umlaut = Grundbuchstabe (ä, ae und a gelten als gleich).
 * Neue Regel? Erst die Beispielfrage in tests/routing.test.mjs ergänzen.
 */

/** @brief Gemeinsame Schreibweise für Fragen und Schlüssel: klein, ohne Umlaute. */
export function normalize(text) {
  return String(text)
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/([aou])e/g, "$1");
}
const wordsOf = (text) => normalize(text).match(/[\p{L}\p{N}]+/gu) || [];

function compile(keys) {
  return keys.map((key) =>
    key.split(" ").map((part) => {
      const open = part.startsWith("*"),
        end = part.endsWith("*"),
        core = normalize(part.replace(/\*/g, ""));
      if (open && end) return (word) => word.includes(core);
      if (open) return (word) => word.endsWith(core);
      if (end) return (word) => word.startsWith(core);
      return (word) => word === core;
    })
  );
}
function matches(words, keys) {
  return keys.some((parts) =>
    words.some((_, i) => parts.every((test, n) => i + n < words.length && test(words[i + n])))
  );
}

/** Belege ohne Steuerjahr: geht allem anderen vor. */
const INBOX = compile([
  "ungeklärt*",
  "ohne jahr",
  "ohne steuerjahr",
  "nicht zugeordnet*",
  "belegeingang*",
  "unzugeordnet*"
]);
/** Wörter, die eine Geldfrage zur Steuerfrage machen („Welche Ausgaben kann ich von der Steuer absetzen?“). */
const TAX_WORDS = compile(["*steuer*", "finanzamt*"]);

/** Von oben nach unten, die erste passende Zeile gewinnt. */
const AREAS = [
  {
    area: "taxopt", // Steueroptimierer: Haltefristen, Freigrenzen, offene Krypto-Lose (vor „Steuer“, weil „steuerfrei“)
    keys: [
      "steuerfrei*",
      "steueroptimier*",
      "haltefrist*",
      "jahresfrist*",
      "spekulationsfrist*",
      "freigrenze*",
      "jahresende*",
      "vor ende des jahres",
      "bis ende des jahres",
      "offene lose",
      "offenen lose",
      "junge lose",
      "jungen lose",
      "meine lose",
      "lose frei",
      "lose werden"
    ]
  },
  {
    area: "tax", // eindeutige Steuerbegriffe, auch wenn zugleich Depot, Konto oder Beleg genannt ist
    keys: [
      "*verlust*",
      "*freibetrag*",
      "*freibeträge*",
      "*pauschbetrag*",
      "*pauschbeträge*",
      "*pauschale*",
      "freistellungsauftr*",
      "*sonderausgabe*",
      "*werbungskosten*",
      "absetz*",
      "steuererklärung*",
      "steuerjahr*",
      "einreich*",
      "günstigerprüfung*",
      "zusammenveranlagung*",
      "abgleich*",
      "klärpunkt*",
      "klärungspunkt*",
      "beraterpaket*",
      "fragen an die beratung",
      "fragen an die steuerberatung"
    ]
  },
  {
    area: "family", // Familienplaner (15.12.2026): vor Haushalt und vor „Bescheid“ (Elterngeldbescheid)
    keys: [
      "*elterngeld*",
      "elternzeit*",
      "*kindergeld*",
      "*kita*",
      "kindergarten*",
      "partnerschaftsbonus*",
      "familienplan*",
      "mutterschutz*",
      "eingewöhnung*",
      "geschwisterbonus*",
      "lebensmonat*",
      "geburtstermin*",
      "teilzeit*",
      "zweites kind",
      "zweiten kind*",
      "weiteres kind",
      "weiteren kind*",
      "noch ein kind",
      "schwanger*"
    ]
  },
  {
    area: "household",
    keys: ["*haushalt*", "*budget*", "plan ist", "*preiserhöhung*", "teurer", "einspar*", "geld sparen"]
  },
  {
    area: "household",
    unless: TAX_WORDS,
    keys: [
      "*ausgabe",
      "*ausgaben",
      "ausgegeben",
      "*einnahme",
      "*einnahmen",
      "lebensmittel*",
      "kategorie*",
      "*buchung",
      "*buchungen",
      "konto*",
      "*konto",
      "*umsatz",
      "*umsätze",
      "*umsätzen"
    ]
  },
  {
    area: "depot",
    keys: [
      "*depot*",
      "smartbroker*",
      "investment*",
      "position*",
      "alpha",
      "beta",
      "wkn",
      "isin",
      "trade",
      "trades",
      "zielplan*",
      "wertpapier*"
    ]
  },
  {
    area: "evidence",
    // bewusst nicht "beleg*": "belegt" ist ein Verb und keine Frage nach Belegen
    keys: ["*beleg", "*belege", "*belegen", "*belegs", "belegakte*", "original*", "*unterlage*", "datei*", "dokument*"]
  },
  {
    area: "tax",
    keys: [
      "*steuer*",
      "finanzamt*",
      "*bescheid*",
      "abweichung*",
      "*einkommen*",
      "*brutto*",
      "*frist*",
      "fällig*",
      "abgabe*",
      "elster"
    ]
  }
].map((row) => ({ ...row, keys: compile(row.keys) }));

/** @brief Fragt nach Belegen ohne Steuerjahr? */
export function isInboxQuestion(question) {
  return matches(wordsOf(question), INBOX);
}
/** Klärpunkte mit der Steuerberatung (tax-issues.mjs, V37). */
const ISSUE_KEYS = [
  "klärpunkt*",
  "klärungspunkt*",
  "beraterpaket*",
  "mit dem steuerberater klären",
  "mit der steuerberatung klären",
  "mit der beratung klären",
  "mit dem berater klären",
  "fragen an die beratung",
  "fragen an die steuerberatung",
  "fragen an den steuerberater"
];
const ISSUES = compile(ISSUE_KEYS);
/** @brief Fragt nach den Klärpunkten mit der Beratung? */
export function isIssueQuestion(question) {
  return matches(wordsOf(question), ISSUES);
}
/** @brief Fachbereich (taxopt, tax, family, depot, evidence, household) oder null, wenn die Frage keinen nennt. */
export function classify(question) {
  const words = wordsOf(question);
  if (matches(words, INBOX)) return "evidence";
  return AREAS.find((row) => matches(words, row.keys) && !(row.unless && matches(words, row.unless)))?.area || null;
}

const FOLLOW_UP = compile([
  "und",
  "warum",
  "wieso",
  "was davon",
  "wie kommst",
  "welche davon",
  "erklär mir das",
  "erkläre mir das"
]);
/** @brief Anschlussfrage: bezieht sich mit ihren ersten Wörtern auf die vorige Antwort. */
export function isFollowUp(question) {
  const words = wordsOf(question);
  return FOLLOW_UP.some((parts) => parts.length <= words.length && parts.every((test, i) => test(words[i])));
}

const EXPLAIN = compile([
  "erklär",
  "erkläre",
  "erklären",
  "erklärst",
  "erklärt",
  "warum",
  "wieso",
  "weshalb",
  ...["ist", "sind"].flatMap((verb) => ["ein", "eine", "der", "die", "das"].map((article) => `was ${verb} ${article}`)),
  "was bedeutet",
  "was heißt",
  "was bringt",
  "was passiert",
  "wie funktionier*",
  "wie wirkt",
  "wie berechnet",
  "wie rechnet",
  "unterschied*",
  "lohnt*",
  "sinnvoll*",
  "soll ich",
  "sollte ich",
  "empfiehl*",
  "tipp",
  "tipps",
  "worauf"
]);
/** Wörter, zu denen die Akte selbst etwas sagen kann, zusätzlich zu den Fachbereichen. */
const IN_FILE = compile([
  "*beleg*",
  "*pausch*",
  "*krypto*",
  "*crypto*",
  "cointracking",
  "offen*",
  "aufgabe*",
  "status",
  "abweich*",
  "weicht"
]);
/** @brief Verlangt eine Erklärung, die Nachschlagen nicht liefert? */
export function asksForExplanation(question) {
  return matches(wordsOf(question), EXPLAIN);
}
/** Reine Nachschlagefragen, die die Akte vollständig beantwortet (die Beispielfragen im Chat und ihre Varianten). */
const LOOKUP = compile([
  "wie hoch ist mein depot*",
  "wie hoch ist unser depot*",
  "wie hoch ist der depot*",
  "was ist für dieses steuerjahr noch offen",
  "was ist für dieses jahr noch offen",
  "was ist noch offen",
  "welche verlustvorträge sind belegt",
  // Klärpunkte: die Liste steht in der Akte (tax-issues.mjs). Nur Fragen, kein „Leg einen Klärpunkt an“.
  "welche klärpunkte",
  "offene klärpunkte",
  "offenen klärpunkte",
  "was muss ich mit dem steuerberater klären",
  "was muss ich mit der steuerberatung klären",
  "was muss ich mit der beratung klären",
  "offene fragen an die beratung"
]);
/** @brief Erkennt mögliche Nachschlagefragen. Der Kontoauftrag prüft zusätzlich den vollständigen Wortlaut. */
export function isLookup(question) {
  const words = wordsOf(question);
  return words.length <= 10 && matches(words, LOOKUP) && !matches(words, EXPLAIN);
}
/** @brief Geht es um etwas, das die Akte selbst beantworten kann? */
export function refersToFile(question) {
  return (
    classify(question) !== null || matches(wordsOf(question), IN_FILE) || /\b(?:19|20)\d{2}\b/.test(String(question))
  );
}
