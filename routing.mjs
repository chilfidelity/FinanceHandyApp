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
/** Vierstellige Zahlen, die einen Betrag oder eine Menge nennen: „2000 Euro“, „über 2000“, „€ 1990“. */
const AMOUNT =
  /(?:€\s*|(?<!\p{L})(?:über|unter|mehr als|weniger als|höchstens|mindestens|maximal|rund|etwa|ca\.?)\s+)(?:19|20)\d{2}(?![\d-])(?!\s+(?:bis|und)\s)|(?<![\d.,-])(?:19|20)\d{2}(?=(?:,\d{1,2})?\s*(?:€|eur(?:o)?(?!\p{L})|km(?!\p{L})|kwh|stück|anteile|aktien))/giu;
/** @brief Text ohne Beträge, die wie eine Jahreszahl aussehen. */
export const withoutAmounts = (text) => String(text).replace(AMOUNT, " ");
/** @brief Genannte Jahre einer Frage, jedes einmal; „ein Sofa für 2000 Euro“ nennt keins. */
export const yearsIn = (text) => [...new Set(withoutAmounts(text).match(/\b(?:19|20)\d{2}\b/g) || [])];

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

/** Krypto-Wörter: „ein Jahr alt“ ist nur zusammen mit ihnen eine Frage nach der Haltefrist. */
const COIN_WORDS = compile(["coin*", "krypto*", "bitcoin*", "ethereum*", "btc", "eth", "sol", "lose"]);

/**
 * Von oben nach unten, die erste passende Zeile gewinnt. unless: nicht mit diesen Wörtern, needs: nur mit ihnen,
 * weak: allgemeine Wörter, die bei einer Nachfrage das Thema davor nicht verdrängen („Und bis wann ist die Frist?“).
 */
const AREAS = [
  {
    area: "taxopt",
    needs: COIN_WORDS,
    keys: ["jahr alt", "jahr gehalten", "jahr halten"]
  },
  {
    area: "taxopt", // Steueroptimierer: Haltefristen, Freigrenzen, offene Krypto-Lose (vor „Steuer“, weil „steuerfrei“)
    keys: [
      "steuerfrei*",
      "ohne steuer verkaufen",
      "ohne steuern verkaufen",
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
      "*fahrtkosten*",
      "homeoffice*",
      "entfernungspauschale*",
      "arbeitsmittel*",
      "handwerkerrechnung*",
      "handwerkerleistung*",
      "zusammen veranlag*",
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
      "mutterschaftsgeld*",
      "entbindung*",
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
      "wertpapier*",
      "aktie*",
      "etf",
      "etfs",
      "fonds*",
      "indexfonds*",
      "anleihe*",
      "dividende*",
      "ausschüttung*",
      "rendite*",
      "performance*",
      "börse*",
      "portfolio*",
      "portefeuille*",
      "watchlist*",
      "kandidat*",
      "sparplan*",
      "sparpläne*",
      "kursgewinn*",
      "anteile",
      "msci",
      "nasdaq",
      "dax",
      "cash",
      "tagesgeld*"
    ]
  },
  {
    area: "evidence",
    // bewusst nicht "beleg*": "belegt" ist ein Verb und keine Frage nach Belegen
    keys: ["*beleg", "*belege", "*belegen", "*belegs", "belegakte*", "original*", "*unterlage*", "datei*", "dokument*"]
  },
  {
    area: "tax",
    keys: ["*steuer*", "finanzamt*", "*einkommen*", "*brutto*", "elster", "nachzahlung*", "vorauszahlung*"]
  },
  {
    area: "evidence",
    keys: [
      "rechnung",
      "rechnungen",
      "quittung*",
      "pdf*",
      "nachweis",
      "nachweise",
      "bescheinigung*",
      "vertrag",
      "kaufvertrag*",
      "mietvertrag*"
    ]
  },
  {
    area: "tax",
    weak: true,
    keys: ["*bescheid*", "abweichung*", "*frist*", "fällig*", "abgabe*", "einspruch*", "erstattung*"]
  },
  {
    area: "household", // Alltag: Kosten, Verträge und Zahlungen, auch ohne das Wort „Ausgaben“
    keys: [
      "miete*",
      "strom*",
      "heizkosten*",
      "nebenkosten*",
      "fixkosten*",
      "abo",
      "abos",
      "abonnement*",
      "versicherung*",
      "gehalt*",
      "gehälter*",
      "lohn",
      "verdient",
      "verdiene",
      "verdienen",
      "sparrate*",
      "sparen",
      "gespart",
      "supermarkt*",
      "drogerie*",
      "restaurant*",
      "tanken",
      "getankt",
      "bargeld*",
      "abgehoben",
      "abgebucht",
      "lastschrift*",
      "dauerauftrag*",
      "daueraufträge*"
    ]
  },
  {
    area: "household",
    weak: true, // allgemeine Verben: ein Name aus dem Depot geht vor („Wie teuer habe ich Nvidia gekauft?“)
    keys: [
      "kosten",
      "überwiesen",
      "überweise",
      "verbraucht",
      "geben wir",
      "gebe ich",
      "zahlen wir",
      "zahle ich",
      "bezahlen wir",
      "bezahlt",
      "gezahlt",
      "gekostet",
      "kostet uns",
      "kosten uns",
      "kommen wir hin",
      "monat hin",
      "monatsende",
      "leisten können",
      "können wir uns",
      "kann ich mir",
      "leisten",
      "gelassen",
      "geld hin",
      "teuer"
    ]
  },
  {
    area: "family",
    weak: true,
    keys: ["kind", "kinder", "kindern", "baby*", "wieder arbeiten", "wieder arbeitet", "zu hause"]
  }
].map((row) => ({
  ...row,
  keys: compile(row.keys),
  // Einzelne Wörter ab fünf Buchstaben, an denen ein Tippfehler erkannt wird.
  spelled: row.keys
    .filter((key) => !key.includes(" "))
    .map((key) => normalize(key.replace(/\*/g, "")))
    .filter((core) => core.length >= 5)
}));

/** Richtig geschriebene Wörter, die nur einen Buchstaben neben einem Schlüssel liegen. */
const NO_TYPO = new Set(
  (
    "aufgabe aufgaben angabe angaben daten dabei gewählt kasten kästen erster absatz geholt trage mitte bewegen beilegen umsetzen vortrag überwiegen späten dated " +
    "belegt belegte belegten aktiv aktive aktiven aktion aktionen gehabt gestalt konnten könnten kisten posten küsten bezahle"
  )
    .split(" ")
    .map(normalize)
);
/** Genau ein Buchstabe zu viel, zu wenig, falsch oder zwei vertauscht; der erste Buchstabe muss stimmen. */
function oneSlip(word, core) {
  if (word[0] !== core[0] || Math.abs(word.length - core.length) > 1 || word === core) return false;
  let i = 0;
  while (i < word.length && word[i] === core[i]) i++;
  const a = word.slice(i),
    b = core.slice(i);
  return (
    a.slice(1) === b.slice(1) ||
    a.slice(1) === b ||
    a === b.slice(1) ||
    (a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2))
  );
}
/** Vertauschte Buchstaben am Wortanfang gelten auch bei längeren Wörtern: „Dokumnete“, „Aktein“. */
function swapped(word, core) {
  const start = word.slice(0, core.length);
  return start.length === core.length && [...start].sort().join() === [...core].sort().join() && oneSlip(start, core);
}
/** Ersetzt Tippfehler durch den gemeinten Schlüssel. Nur gefragt, wenn die Frage so, wie sie dasteht, nichts trifft. */
const corrected = (words) =>
  words.map((word) => {
    if (word.length < 5 || NO_TYPO.has(word)) return word;
    for (const row of AREAS) {
      const core = row.spelled.find((c) => oneSlip(word, c) || swapped(word, c));
      if (core) return core;
    }
    return word;
  });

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
const rowFor = (words) =>
  AREAS.find(
    (row) =>
      matches(words, row.keys) &&
      !(row.unless && matches(words, row.unless)) &&
      !(row.needs && !matches(words, row.needs))
  );
/**
 * @brief Fachbereich (taxopt, tax, family, depot, evidence, household) oder null, wenn die Frage keinen nennt.
 * Trifft kein Wort, wird ein einzelner Tippfehler je Wort verziehen („Elterngelt“, „Deopt“).
 * @param firm nur eindeutige Wörter zählen: So erkennt eine Nachfrage, ob sie selbst ein neues Thema nennt
 */
export function classify(question, firm = false) {
  const words = wordsOf(question);
  if (matches(words, INBOX)) return "evidence";
  const row = rowFor(words) || rowFor(corrected(words));
  return row && !(firm && row.weak) ? row.area : null;
}

/** Diese Anfänge machen jede Frage zur Nachfrage. */
const FOLLOW_UP = compile([
  "und",
  "warum",
  "wieso",
  "was davon",
  "wie kommst",
  "welche davon",
  "erklär mir das",
  "erkläre mir das",
  "dasselbe",
  "das gleiche",
  "gleiches",
  "nein ich mein*",
  "ich meinte",
  "nicht das"
]);
/** Antworten auf eine Rückfrage oder einen Vorschlag: nur in kurzen Sätzen, die selbst kein Thema nennen. */
const REPLIES = compile([
  "ja",
  "nein",
  "doch",
  "ok",
  "okay",
  "passt",
  "genau",
  "richtig",
  "lieber",
  "beide",
  "beides",
  "alle",
  "keins",
  "keine",
  "ohne",
  "nur",
  "mehr dazu",
  "genauer",
  "etwas genauer",
  "noch genauer",
  "ausführlicher",
  "etwas ausführlicher",
  "kürzer",
  "einfacher",
  "sicher",
  "bist du sicher",
  "stimmt das",
  "zeig mir alle",
  "woher",
  "das erste*",
  "das zweite*",
  "das dritte*",
  "das letzte*",
  "das andere*",
  "die erste*",
  "die zweite*",
  "der erste*",
  "der zweite*"
]);
/** Verweise auf das eben Gesagte, irgendwo in einem kurzen Satz. */
const BACK = compile("davon dazu daran darauf dabei davor dasselbe dafür damit darin darüber dagegen dann".split(" "));
/** Auftrag mit Fürwort statt Hauptwort: „Setz das auf 150 Euro“, „Vergiss es wieder“, „Lösch die bitte“. */
const POINTED_ORDER =
  /^(?:bitte\s+)?(?:setz|änder|lösch|trag|streich|kündig|verschieb|buch|leg|erhöh|senk|vergiss|merk|speicher|notier|zeig|vergleich|prüf|mach|nimm|verkauf)\p{L}*\s+(?:mir\s+|dir\s+)?(?:das|es|ihn|sie|die|den|beides?|alles)(?=\s+(?:auf|um|ab|an|aus|bitte|wieder|mal|noch|doch|jetzt|zurück|so|nicht|ein|weg|raus|rein|genauer|mit|für|im|in|bis|zu)(?!\p{L})|\s*[.!?]*$)/iu;
/**
 * Besteht ein kurzer Satz nur aus Füllwörtern und mindestens einem Zeitraum oder einer Person, nennt er kein eigenes
 * Thema: „Im Oktober?“, „Wie war das letztes Jahr?“, „Für Andrea auch?“, „Nur 2024“.
 */
const FILLER = new Set(
  (
    "für im in am ab seit bis von vom auch nur mal noch bitte dann denn jetzt und oder das es da dort mit bei uns mich " +
    "welches welchem welchen welche welcher wie was ist war waren sah aus viel hoch wäre wars sieht viele"
  )
    .split(" ")
    .map(normalize)
);
const WHEN_OR_WHO = new Set(
  (
    "letzte letzten letztes letzter vorige vorigen voriges diese diesen dieses diesem laufende laufenden halbes halben " +
    "monat monate monaten monats jahr jahre jahren jahres quartal woche davor danach vormonat vorjahr gestern heute " +
    "januar februar märz april mai juni juli august september oktober november dezember " +
    "frühling frühjahr sommer herbst winter philipp andrea beiden zusammen gemeinsam"
  )
    .split(" ")
    .map(normalize)
);
/** „das“ als Verweis statt als Artikel: am Satzende oder vor einem Wort, vor dem kein Hauptwort stehen kann. */
const POINTS_BACK =
  /(?:^|[^\p{L}])(?:das|es)(?:\s+(?:zu\s+viel|zu\s+wenig|so|genau|viel|wenig|alles|auch|noch|jetzt|denn|eigentlich|wirklich|bitte|nach|für|im|in|mit|ist|war|sind|\p{Ll}+(?:en|ern|eln)))?\s*[?!.]*$/u;

/**
 * @brief Nachfrage zur vorigen Antwort: durch ihren Anfang, als kurze Antwort, durch einen Verweis („davon“) oder weil
 * sie nur einen anderen Zeitraum oder eine andere Person nennt.
 */
export function isFollowUp(question) {
  const words = wordsOf(question),
    starts = (list) => list.some((parts) => parts.length <= words.length && parts.every((test, i) => test(words[i])));
  if (!words.length) return false;
  if (starts(FOLLOW_UP)) return true;
  if (words.length > 8) return false;
  const about = words.filter((word) => !FILLER.has(word));
  if (about.length && about.every((word) => WHEN_OR_WHO.has(word) || /^\d{4}$/.test(word))) return true;
  if (matches(words, BACK) || POINTED_ORDER.test(String(question).trim())) return true;
  // „Verkaufen?“, „Sicher?“: ein einzelnes Wort als Rückfrage nennt kein eigenes Thema.
  if (
    words.length === 1 &&
    /\?\s*$/.test(question) &&
    !classify(question) &&
    !/^(?:hallo|hi|hey|hilfe)$/.test(words[0])
  )
    return true;
  if (classify(question)) return words.length <= 3 && starts(REPLIES);
  return (words.length <= 5 && starts(REPLIES)) || POINTS_BACK.test(String(question).trim());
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
  return classify(question) !== null || matches(wordsOf(question), IN_FILE) || yearsIn(question).length > 0;
}
