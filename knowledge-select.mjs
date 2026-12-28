/** @file knowledge-select.mjs
 * @brief Wählt lokal bestätigte Merksätze für eine Frage. Keine Originaltexte, Netzaufrufe oder Schreibrechte.
 */
import { isFollowUp } from "./routing.mjs";
import { forPerson, splitNote, NOTE_PEOPLE } from "./note-scope.mjs";
import { overlaps, splitValidity, validityState } from "./validity.mjs";

const MAX_NOTES = 6,
  MAX_CHARS = 3000;
const ignored = new Set(
  [
    "aber aktuell aktuelle aktuellen alle alles auch beachten beim bitte brauche brauchen",
    "dabei dafür damit dann daran davon dazu dein deine deinem deinen denn",
    "diese diesem dieser dieses durch eigentlich eine einem einen einer eines erklär",
    "erkläre erst etwas euro frage gebe geht genau habe haben hast hatte",
    "hoch immer jahr jahre jahres jetzt kann kannst kein keine kommst letzten",
    "mehr meine meinem meinen meiner mich monat monate monaten muss musst nach",
    "noch nochmal oder ohne plan plane planen prüfen rechnest sagen sieht sind",
    "soll sollte unser unsere unseren unter viel wann warum welche welchen welcher",
    "wenn werden weshalb wichtig wieso wird wissen wäre zeige zeigt über"
  ]
    .join(" ")
    .split(" ")
);
// Wortgruppen verbinden typische Fragen mit abweichenden Formulierungen im bestätigten Wissen.
const topics = [
  /elterngeld|elternzeit|progressionsvorbehalt/,
  /kinderbetreuung|kindergarten|kitakosten|^kita$|tagesmutter/,
  /notgroschen|liquidit(?:ät|aet)(?:sreserve|splanung)?|r(?:ü|ue)cklage|cashreserve|tagesgeld|geldreserve/,
  /sparerpauschbetrag|freistellungsauftrag|sparerfreibetrag/,
  /kapitalertragsteuer|abgeltungsteuer|kapitalerträge/,
  /verlustvortrag|verlusttopf|verlustverrechnung/,
  /werbungskosten|arbeitnehmerpauschbetrag/,
  /^btc$|bitcoin/,
  /^eth$|ethereum/,
  /^pkv$|krankenversicherung/,
  /^etf[s]?$|indexfonds/,
  /dividende|aussch(?:ü|ue)ttung/,
  /anschaffungskosten|einstandswert|einstandskurs/,
  /(?:depot|wertpapier)(?:ü|ue)bertrag/,
  /^(?:autos?|wagens?|pkws?|kfz|fahrzeuge?s?)$/,
  /^(?:(?:brutto|netto)?(?:gehalt|lohn|verdienst|einkommen)|geh(?:ä|ae)lter|bezüge)$/,
  /^(?:urlaube?s?|ferien|reisen?|ferienreise|urlaubsreise)$/,
  /^(?:(?:immobilien|bau|auto|haus)?(?:kredite?s?|darlehens?|finanzierung))$/,
  /^(?:(?:kalt|warm)?mieten?|mietkosten|wohnkosten)$/,
  /^(?:arbeitgebers?|arbeitsstelle|jobs?|firma|anstellung)$/,
  /^(?:wohneigentum|eigenheim|hauses|haus|eigentumswohnung|immobilien?)$/
];
/** @brief Themen eines Wortes (kleingeschrieben) als Nummern; gleiche Nummer heißt sinngemäß dasselbe. */
export const topicsOf = (word) => topics.flatMap((pattern, i) => (pattern.test(word) ? [i] : []));
function terms(text) {
  const result = new Set();
  for (const word of text
    .toLowerCase()
    .normalize("NFC")
    .replace(/(\p{L})[-‑‐](?=\p{L})/gu, "$1")
    .match(/[\p{L}\p{N}]+/gu) || []) {
    if (ignored.has(word) || !/\p{L}/u.test(word)) continue;
    if (word.length >= 4) result.add(word);
    for (const i of topicsOf(word)) result.add("#" + i);
  }
  return result;
}
const YEAR = /\b(?:19|20)\d{2}\b(?!\s*(?:[,.]\d{1,2})?\s*(?:€|eur(?:o)?\b))/gi;
const years = (text) => text.match(YEAR) || [];
/** „seit 2023“ oder „ab 2026“ gilt auch für spätere Jahre, „bis 2025“ auch für frühere. */
function validFor(text, requested) {
  const dates = years(text);
  if (!requested.length || !dates.length) return true;
  if (dates.some((y) => requested.includes(y))) return true;
  const open = (pattern) => [...text.matchAll(pattern)].map((m) => Number(m[1]));
  const from = open(/\b(?:seit|ab)\s+(?:dem\s+)?(?:jahr\s+)?((?:19|20)\d{2})\b/gi),
    until = open(/\bbis\s+(?:einschließlich\s+)?(?:zum\s+)?(?:jahr\s+)?((?:19|20)\d{2})\b/gi);
  return requested.some((y) => from.some((start) => Number(y) >= start) || until.some((end) => Number(y) <= end));
}
/**
 * Zeitraum am Ende eines Merksatzes (validity.mjs): Ohne Jahr in der Frage zählt nur, was heute gilt, sonst was in einem
 * der genannten Jahre galt.
 */
function inTime(line, requested, today) {
  if (!requested.length) return validityState(line, today) === "gilt";
  const period = splitValidity(line);
  return requested.some((y) => overlaps(period, { from: y + "-01-01", to: y + "-12-31" }));
}
/** Aktuelle Frage vor kurzem Bezug und Rolle gewichten. Der letzte Bezug stammt nur vom Nutzer. */
export function selectKnowledge(entries, question, agent = "", previous = "", today = undefined) {
  if (!entries?.length) return [];
  const query = String(question || "");
  const current = terms(query);
  // Ein eigenes Thema wie „Und meine Miete?“ darf keine alten Treffer mitnehmen.
  const people = new RegExp("(?<!\\p{L})(?:" + NOTE_PEOPLE.join("|") + ")s?(?!\\p{L})", "giu");
  const topic = query.replace(people, " ");
  const changedPerson = topic !== query;
  const follow =
    (isFollowUp(query) || changedPerson) && terms(topic).size === 0
      ? changedPerson
        ? String(previous || "").replace(people, " ")
        : previous || ""
      : "";
  const earlier = terms(follow);
  const askedYears = years(query),
    requested = askedYears.length ? askedYears : years(follow);
  const ranked = [];
  for (const entry of entries) {
    const raw = typeof entry === "string" ? entry : entry?.text;
    const full = typeof raw === "string" ? raw.trim() : "";
    if (!full || full.length > 1200) continue;
    const { text } = splitNote(full);
    if (!inTime(full, requested, today) || !validFor(text, requested)) continue;
    if (!forPerson(full, query + " " + follow)) continue;
    const dates = years(text);
    const role = entry.agent;
    const local = Boolean(role && (role === agent || (agent === "taxopt" && role === "tax")));
    let score = 0;
    for (const term of terms(text)) {
      const weight = term.startsWith("#") ? 2 : 3;
      if (current.has(term)) score += weight * 3;
      else if (earlier.has(term)) score += weight;
    }
    const rule = local && !dates.length && /\b(?:immer|grundsätzlich|niemals|stets|einzeln)\b|regel[n]?:?$/i.test(text);
    if (score || rule) ranked.push({ text: full, score: score * 2 + Number(local), matched: score > 0 });
  }
  ranked.sort((a, b) => b.score - a.score);
  const selected = [],
    seen = new Set();
  let size = 0;
  for (const { text, matched } of ranked) {
    // Nur bei fehlendem Themenbezug bleiben bis zu zwei Grundregeln der gewählten Rolle.
    if (!matched && (ranked[0].matched || selected.length >= 2)) break;
    const key = text.toLowerCase().replace(/\s+/g, " ");
    if (seen.has(key) || size + text.length > MAX_CHARS) continue;
    seen.add(key);
    selected.push(text);
    size += text.length;
    if (selected.length === MAX_NOTES) break;
  }
  return selected;
}
