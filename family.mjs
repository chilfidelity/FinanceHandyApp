/** @file family.mjs
 * @brief Persönliche Steuerfälle, gemeinsame Jahresunterlagen und selektiver Geräteaustausch.
 */
import { Casebook } from "./casebook.mjs";
import { blankWork, effectiveYear, yearSources } from "./assistant.mjs";
export const persons = ["Philipp", "Andrea"];
export const caseScopes = [...persons, "Gemeinsam", "Nachlass"];
const key = (year, id) => JSON.stringify([year, id]);
function model(book) {
  return book.work.family;
}
/** @brief Löst die explizite Zuordnung einer Quelle vor bestehenden Beleglinks auf. */
export function owners(book, year, id) {
  const explicit = model(book).owners?.[key(year, id)];
  if (explicit) return [explicit];
  return [
    ...new Set(
      [...book.links, ...book.work.sources]
        .filter((x) => effectiveYear(x) === year && x.id === id && caseScopes.includes(x.scope))
        .map((x) => x.scope)
    )
  ];
}
/** @brief Gehört ein Beleg in diesen Steuerbereich? Freigaben für den gemeinsamen Fall gelten nur im jeweiligen Jahr. */
export function visibleIn(book, scope, year, id) {
  return (
    owners(book, year, id).includes(scope) ||
    (scope === "Gemeinsam" && Boolean(model(book).joint?.[year]?.includes(id)))
  );
}
/** @brief Liefert genau die Belege eines Falls. Gemeinsame Freigaben gelten nur im gewählten Jahr. */
export function scopedBook(book, scope) {
  if (scope === "Gesamtakte") return book;
  if (!caseScopes.includes(scope)) throw Error("Ungültiger Steuerbereich.");
  const family = model(book);
  family.cases ??= {};
  const state = (family.cases[scope] ??= { status: {}, deadlines: {}, checks: {}, allowances: {}, notes: [] });
  const visible = (year, id) => visibleIn(book, scope, year, id);
  const work = { ...blankWork(), ...state };
  work.sources = book.work.sources.filter((x) => visible(effectiveYear(x), x.id));
  work.facts = book.work.facts.filter((x) => visible(x.year, x.id));
  work.documents = book.work.documents.filter((x) => x.area === "Steuer" && visible(x.year, x.id));
  work.taxPages = book.work.taxPages;
  // Abgleiche liegen in der Gesamtakte; die Ansicht filtert nur deren Prüfpunkte (yearTasks).
  work.taxReviews = book.work.taxReviews;
  // Klärpunkte und die Krypto-Rechnung ebenso; gefiltert wird beim Lesen (tax-issues.mjs, Person des Punkts).
  work.taxIssues = book.work.taxIssues;
  work.cryptoLots = book.work.cryptoLots;
  work.reviewScope = scope;
  const links = book.links.filter((x) => visible(x.year, x.id));
  return { work, links, originals: book.originals };
}
/** @brief Erstellt ein eigenständiges Paket mit den ausgewählten Originalen genau eines Jahres. */
export async function contribution(book, year, ids, scope) {
  if (!caseScopes.includes(scope) || !/^\d{4}$/.test(year) || !ids.length)
    throw Error("Jahr, Ziel und mindestens einen Beleg wählen.");
  const shortlist = new Map(yearSources(book, year).map((s) => [s.id, s]));
  const packet = new Casebook();
  packet.work.family.contribution = { version: 1, year, scope };
  for (const id of new Set(ids)) {
    const source = shortlist.get(id),
      bytes = book.originals.get(id);
    if (!source || !bytes) throw Error("Original fehlt im gewählten Jahr.");
    await packet.attach(source.name, bytes, scope, year);
  }
  return packet;
}
/** @brief Übernimmt ausschließlich geprüfte Beleglinks und Originalbytes aus einem Beitrag. */
export function mergeContribution(book, packet) {
  const spec = packet.work.family?.contribution;
  if (
    spec?.version !== 1 ||
    !caseScopes.includes(spec.scope) ||
    !/^\d{4}$/.test(spec.year) ||
    !packet.links.length ||
    packet.links.some((l) => l.year !== spec.year || l.scope !== spec.scope || !packet.originals.has(l.id))
  )
    throw Error("Kein gültiges Jahresbelegpaket.");
  for (const l of packet.links) {
    const existing = book.work.family.owners?.[key(l.year, l.id)];
    if (existing && existing !== l.scope)
      throw Error("Zuordnungskonflikt bei " + l.name + ". Vor der Übernahme die Zuordnung in der Gesamtakte prüfen.");
  }
  let added = 0;
  for (const l of packet.links) {
    if (book.links.some((x) => x.id === l.id && x.year === l.year && x.scope === l.scope)) continue;
    book.originals.set(l.id, packet.originals.get(l.id));
    // Nur diese Felder: Ein fremdes Paket darf keine weiteren mitbringen (etwa ein anderes zugeordnetes Jahr).
    book.links.push({ id: l.id, name: l.name, scope: l.scope, year: l.year });
    added++;
  }
  return added;
}
/** @brief Schreibt alleinstehende Personenkürzel von Haushaltspositionen für die Anzeige aus. */
export function fullLabel(label) {
  return String(label).replace(/\b[PA]\b/g, (s) => (s === "P" ? "Philipp" : "Andrea"));
}

/** Posten, die es je Haushalt einmal gibt. Ganze Wörter: „Autor“ ist kein Auto, „Stromberg“ kein Strom. */
const HOUSEHOLD_WORDS = new Set(
  [
    "miete kaltmiete warmmiete hausgeld nebenkosten strom stromabschlag gas heizung wasser müll",
    "internet rundfunk rundfunkbeitrag gez hausrat hausratversicherung haftpflicht privathaftpflicht",
    "auto autoversicherung kfz kraftstoff tanken lebensmittel supermarkt solawi kita kindergarten kindergeld"
  ]
    .join(" ")
    .split(" ")
);

/**
 * @brief Person eines Planpostens: erst die eigene Einstellung, dann eindeutige Namen, dann typische Haushaltsposten.
 * Schreibt nichts. Was danach unklar ist, bleibt „Ungeklärt“ und wird nicht geraten.
 */
export function budgetOwner(row) {
  if (row.owner) return row.owner;
  const label = fullLabel(row.label),
    named = persons.filter((p) => new RegExp("\\b" + p + "\\b").test(label));
  if (named.length === persons.length) return "Gemeinsam";
  if (label.includes("&")) return "Ungeklärt"; // eine zweite Person, aber welche?
  if (named.length) return named[0];
  const words = label.toLowerCase().match(/\p{L}+/gu) || [];
  return words.some((word) => HOUSEHOLD_WORDS.has(word)) ? "Gemeinsam" : "Ungeklärt";
}
