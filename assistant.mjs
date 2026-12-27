/** @file assistant.mjs
 * @brief Fragen routen, belegte Jahresinformationen bündeln und bestätigtes Wissen verwalten.
 */
import { selectKnowledge } from "./knowledge-select.mjs";
import { classify, isInboxQuestion } from "./routing.mjs";
import { splitValidity } from "./validity.mjs";
// Fachagenten lesen nur den für diese Aufgabe ausgewählten Kontext.
export const agentNames = { tax: "Steuerassistent", depot: "Depotanalyst", evidence: "Belegassistent" };
/** @brief Wählt anhand der Frage oder einer Vorgabe die zuständige Fachrolle. */
export function route(question, preference = "auto") {
  if (Object.hasOwn(agentNames, preference)) return preference;
  // Die Tabelle steht in routing.mjs. Den Haushalt bedient chat.mjs selbst, hier ist er kein Fachagent.
  const area = classify(question);
  return Object.hasOwn(agentNames, area) ? area : "tax";
}
/** @brief Bestimmt den angezeigten Bearbeitungsstand eines Steuerjahres. */
export function yearStatus(work, year) {
  if (work.status[year]) return work.status[year];
  const sources = [...(work.sources || []), ...(work.documents || []).filter((d) => d.area === "Steuer")];
  const notice = sources.some(
    (s) =>
      effectiveYear(s) === year && /(?:einkommensteuer|est)[- _]?bescheid|steuerbescheide[ _-]*\d{4}\.zip/i.test(s.name)
  );
  return notice || work.facts.some((f) => f.year === year && f.kind === "assessment")
    ? "Bescheid vorhanden"
    : "Status prüfen";
}
/** @brief Liefert bestätigte und offene Prüfpunkte im ausgewählten Jahr. */
export function yearTasks(work, year) {
  const labels = work.notes.filter((n) => n.year === year).map((n) => n.text);
  if (!work.facts.some((f) => f.year === year)) labels.push("Jahreswerte anhand der Unterlagen prüfen.");
  if (["Offen", "In Vorbereitung", "Bereit zur Abgabe", "Status prüfen"].includes(yearStatus(work, year))) {
    labels.push("Abgabestatus und Fälligkeit prüfen.", "Fehlende Nachweise zusammentragen.");
  }
  const tasks = [...new Set(labels)].map((text) => {
    const key = JSON.stringify([year, text]),
      due = work.notes.find((n) => n.year === year && n.text === text && n.due)?.due;
    return { text, key, done: Boolean(work.checks[key]), ...(due ? { due } : {}) };
  });
  return [...tasks, ...reviewTasks(work, year)];
}
/** Längster Prüfpunkt in Zeichen: am PC, im Chat (aufgabe_anlegen) und als Merkpunkt vom Handy gleich. */
export const MAX_TASK = 400;
const REDACTED = /\[(?:IBAN|Nr\.|Steuernummer|Steuer-ID|E-Mail|Telefon|Kartennummer)\]/;
/**
 * @brief Prüft Steuerjahr und Text eines neuen Prüfpunkts ohne Akte: Jahr 19xx oder 20xx, 1 bis 400 Zeichen, keine
 * geschwärzte Stelle (etwa „[IBAN]“ aus einer KI-Antwort). Läuft auch auf dem Handy vor dem Senden.
 * @return {year, text} bereinigt; wirft mit einer lesbaren Meldung
 */
export function checkTaskText(year, text) {
  const y = String(year ?? ""),
    value = typeof text === "string" ? text.trim() : "";
  if (!/^(?:19|20)\d\d$/.test(y)) throw new Error("Bitte ein Steuerjahr nennen.");
  if (!value || value.length > MAX_TASK) throw new Error(`Prüfpunkt: bitte 1 bis ${MAX_TASK} Zeichen.`);
  if (REDACTED.test(value)) throw new Error("Der Prüfpunkt enthält eine geschwärzte Stelle. Bitte ohne sie eingeben.");
  return { year: y, text: value };
}
/**
 * @brief Prüft einen neuen Prüfpunkt gegen die Akte (Jahr, Text, keine Doppelten), ohne zu speichern. Dieselbe
 * Prüfung von Hand am PC, im Chat (aufgabe_anlegen) und bei Merkpunkten vom Handy (handy-exchange.mjs).
 * @return {year, text}
 */
export function checkTask(work, year, text) {
  const task = checkTaskText(year, text);
  if (yearTasks(work, task.year).some((t) => t.text === task.text)) throw new Error("Diesen Prüfpunkt gibt es schon.");
  return task;
}
/** @brief Legt einen Prüfpunkt nach checkTask an, auf Wunsch mit Termin. @return {year, text, due?} */
export function addTask(work, year, text, due = "") {
  const task = checkTask(work, year, text),
    day = checkDue(task.year, due);
  if (day) task.due = day;
  work.notes.push(task);
  return task;
}
const MONTHS = "januar februar märz april mai juni juli august september oktober november dezember".split(" ");
/**
 * @brief Prüft den Termin eines Prüfpunkts. Ein vergangener Tag ist erlaubt (er steht dann als überfällig da).
 * @return JJJJ-MM-TT oder "" ohne Termin; wirft mit einer lesbaren Meldung
 */
export function checkDue(year, due) {
  if (due === undefined || due === null || due === "") return "";
  const day = String(due),
    time = /^\d{4}-\d\d-\d\d$/.test(day) ? Date.parse(day) : NaN;
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== day)
    throw new Error("Bitte den Termin prüfen.");
  if (day.slice(0, 4) < String(year)) throw new Error(`Der Termin liegt vor dem Steuerjahr ${year}.`);
  return day;
}
/**
 * @brief Termin aus einem Text wie „… bis zum 15.01.2027 nach“, nur als Vorschlag. Ein Zeitraum („vom … bis …“) ist
 * kein Termin, bei zwei verschiedenen Terminen rät die App nicht.
 * @return JJJJ-MM-TT oder ""
 */
export function dueIn(text, year) {
  const found = new Set(),
    line = String(text || "").normalize("NFC");
  for (const m of line.matchAll(
    /\b(?:bis|spätestens)\s+(?:(?:spätestens|zum|am|bis)\s+){0,2}(\d{1,2})\.\s?(?:(\d{1,2})\.|([a-zä]+))\s?(\d{4})(?!\d)/gi
  )) {
    if (/\b(?:vom|von|ab)\s+\d.{0,22}$/i.test(line.slice(0, m.index))) continue;
    const month = m[2] || String(MONTHS.indexOf(m[3].toLowerCase()) + 1);
    try {
      found.add(checkDue(year, `${m[4]}-${month.padStart(2, "0")}-${m[1].padStart(2, "0")}`));
    } catch {
      // kein echter Tag oder vor dem Steuerjahr
    }
  }
  return found.size === 1 ? [...found][0] : "";
}
/** @brief „bis 15.01.2027“, mit Stichtag auch der Abstand: „bis 15.01.2027 (noch 5 Tage)“. */
export function dueText(due, today = "") {
  const text = "bis " + due.split("-").reverse().join(".");
  if (!today) return text;
  const days = Math.round((Date.parse(due) - Date.parse(today)) / 864e5),
    count = Math.abs(days) === 1 ? "1 Tag" : Math.abs(days) + " Tage";
  return `${text} (${days < 0 ? count.replace("Tage", "Tagen").replace(/^/, "seit ") + " überfällig" : days ? "noch " + count : "heute"})`;
}
/** @brief Prüfpunkt in einer Zeile, der Termin in Klammern dahinter. */
export const taskText = (task) => task.text + (task.due ? ` (${dueText(task.due)})` : "");
/** @brief Setzt oder entfernt (leer) den Termin eines eigenen Prüfpunkts. @return der Termin oder "" */
export function setTaskDue(work, year, text, due) {
  const index = ownNote(work, year, text),
    day = checkDue(year, due);
  const { due: _old, ...note } = work.notes[index];
  work.notes[index] = day ? { ...note, due: day } : note;
  return day;
}
/**
 * @brief Offene Prüfpunkte mit Termin aus allen Jahren, früheste zuerst. Sie zählen auch in abgeschlossenen Jahren:
 * Aufforderungen des Finanzamts kommen meist erst mit dem Bescheid.
 * @return [{year, text, due, who}]; who = persönliche Steueransicht, in der der Punkt steht, sonst "Gesamtakte"
 */
export function datedTasks(work) {
  const open = (notes, checks, who) =>
    (notes || [])
      .filter((n) => n.due && !checks?.[JSON.stringify([n.year, n.text])])
      .map((n) => ({ year: n.year, text: n.text, due: n.due, who }));
  return [
    ...open(work.notes, work.checks, work.reviewScope || "Gesamtakte"),
    // Eine Personenansicht enthält ihre Punkte schon, die der anderen gehören nicht hinein.
    ...(work.reviewScope
      ? []
      : Object.entries(work.family?.cases || {}).flatMap(([who, c]) => open(c.notes, c.checks, who)))
  ].sort((a, b) => a.due.localeCompare(b.due));
}
/** Eigener Prüfpunkt (work.notes) eines Jahres; die festen Punkte der App lassen sich nur abhaken. */
function ownNote(work, year, text) {
  const index = work.notes.findIndex((n) => n.year === String(year) && n.text === text);
  if (index < 0)
    throw new Error(
      yearTasks(work, String(year)).some((t) => t.text === text)
        ? "Diesen Punkt setzt die App selbst. Er lässt sich nur abhaken."
        : "Diesen Prüfpunkt gibt es nicht mehr."
    );
  return index;
}
/**
 * @brief Entfernt einen eigenen Prüfpunkt samt Haken. Dieselbe Regel am PC und für Änderungen vom Handy
 * (Philipp, 14.12.2026: „nicht nur hinzufügen sondern auch entfernen oder abhaken“).
 */
export function removeYearTask(work, year, text) {
  const index = ownNote(work, year, text);
  work.notes.splice(index, 1);
  delete work.checks[JSON.stringify([String(year), text])];
}
/** @brief Ändert den Text eines eigenen Prüfpunkts; geprüft wie ein neuer, der Haken bleibt. @return {year, text} */
export function editYearTask(work, year, text, to) {
  const index = ownNote(work, year, text),
    task = checkTaskText(year, to);
  if (task.text === text) return task;
  if (yearTasks(work, task.year).some((t) => t.text === task.text)) throw new Error("Diesen Prüfpunkt gibt es schon.");
  const oldKey = JSON.stringify([task.year, text]),
    done = work.checks[oldKey];
  work.notes[index] = { ...work.notes[index], text: task.text };
  delete work.checks[oldKey];
  if (done) work.checks[JSON.stringify([task.year, task.text])] = done;
  return task;
}
/** Abweichungen aus dem Abgleich (abgeleitet von tax-compare.mjs), gefiltert auf die Steueransicht. */
function reviewTasks(work, year) {
  const review = work.taxReviews?.[year],
    view = work.reviewScope;
  return (review?.points || [])
    .filter((p) => !view || (view === "Gemeinsam" ? p.joint : p.persons.includes(view)))
    .map((p) => ({ text: p.text, key: p.key, review: true, done: Boolean(review.resolved[p.key]) }));
}
/** @brief Hakt einen Prüfpunkt ab. Abgleichpunkte gelten über alle Steueransichten hinweg. */
export function setTaskDone(work, year, task, done) {
  if (!task.review) {
    work.checks[task.key] = done;
    return;
  }
  const resolved = work.taxReviews[year].resolved;
  if (done) resolved[task.key] = new Date().toISOString();
  else delete resolved[task.key];
}
/** @brief Berechnet den Restbetrag nur bei vollständiger Datengrundlage. */
export function remaining(limit, used, complete) {
  return complete &&
    Number.isSafeInteger(limit) &&
    Number.isSafeInteger(used) &&
    limit >= 0 &&
    used >= 0 &&
    used <= limit
    ? limit - used
    : null;
}
/** Fundstelle einer Position in der Arbeitsmappe; Positionen aus CSV, Screenshot oder Abruf haben keine. */
const sheetCell = (p) => (p.sheet && p.row ? [p.sheet + "!" + p.row] : []);
/** Einmal angelegt: toLocaleString baut das Format bei jedem Betrag neu, das kostet bei vielen Zeilen spürbar Zeit. */
const EURO = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
/** @brief Cent als Eurobetrag zum Anzeigen: 123456 → „1.234,56 €“. */
export const euros = (cents) => EURO.format(cents / 100);
/** @brief Steuerjahr einer Quelle: das von Hand zugeordnete, sonst das erkannte. */
export const effectiveYear = (source) => source.assignedYear || source.year;
/** @brief Extrahiert ein mögliches Steuerjahr aus einem Dateinamen. */
export function suggestedYear(name) {
  const years = new Set(String(name).match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g) || []);
  return years.size === 1 ? [...years][0] : "";
}
/** @brief Ordnet einen Beleg nach Prüfung einer Jahresakte zu. */
export function assignSourceYear(book, source, year) {
  if (!book.work.sources.includes(source) || source.year || !book.originals.has(source.id))
    throw new Error("Diese Quelle lässt sich im Belegeingang nicht zuordnen.");
  if (year === "") {
    delete source.assignedYear;
    return;
  }
  if (!/^[1-9]\d{3}$/.test(year) || Number(year) < 1900)
    throw new Error("Ein vierstelliges Steuerjahr ab 1900 eingeben.");
  source.assignedYear = year;
}
/** @brief Sammelt Quellen für das gewählte Jahr und berücksichtigt Korrekturen. */
export function yearSources(book, year) {
  const listed = book.work.sources.filter((s) => effectiveYear(s) === year);
  const matched = new Set(listed.map((s) => s.id));
  const rows = [...listed];
  for (const link of book.links) {
    if (link.year === year && !matched.has(link.id)) {
      matched.add(link.id);
      rows.push({ ...link, folder: "Belegakte · " + link.scope });
    }
  }
  return rows;
}
const OTHER_AREAS = ["Depot", "Haushalt", "Sonstiges"],
  TAX_SCOPES = ["Philipp", "Andrea", "Gemeinsam"];
/**
 * @brief Belege unter Depot, Haushalt oder Sonstiges mit Original in der Akte, jede Datei einmal, neueste zuerst.
 * Nur in der Gesamtakte vollständig; die Personenansicht zeigt nur Steuerbelege.
 */
export function otherDocuments(book) {
  const seen = new Set();
  return (book.work.documents || [])
    .filter((d) => OTHER_AREAS.includes(d.area) && book.originals.has(d.id))
    .sort((a, b) => String(b.addedAt || "").localeCompare(String(a.addedAt || "")))
    .filter((d) => !seen.has(d.id) && seen.add(d.id));
}
/**
 * @brief Legt einen Beleg aus Depot, Haushalt oder Sonstiges zusätzlich unter Steuer <year> ab.
 * Er bleibt auch dort, wo er lag; das Original wird nicht kopiert. Wie von Hand im Abschnitt „Steuer machen“.
 * @return Name und Bereich, false, wenn er im Jahr schon liegt
 */
export function fileForTaxYear(book, id, year) {
  if (!/^\d{4}$/.test(String(year)) || Number(year) < 1900) throw new Error("Ein vierstelliges Steuerjahr nennen.");
  const doc = otherDocuments(book).find((d) => d.id === id);
  if (!doc) throw new Error("Diesen Beleg gibt es unter Depot, Haushalt oder Sonstiges nicht.");
  if (yearSources(book, year).some((s) => s.id === id)) return false;
  const scope = TAX_SCOPES.includes(doc.scope) ? doc.scope : "Gemeinsam";
  book.links.push({ id, name: doc.name, scope, year });
  book.work.documents.push({
    id,
    name: doc.name,
    area: "Steuer",
    scope,
    year,
    addedAt: new Date().toISOString(),
    ...(doc.about ? { about: doc.about } : {})
  });
  return { name: doc.name, area: doc.area };
}
/** @brief Erstellt den aufgabenbezogenen Kontext mit Belegen und bestätigtem Wissen. */
export function plan(book, question, year, preference = "auto", previousQuestion = "") {
  const agent = route(question, preference),
    work = book.work;
  const docs = yearSources(book, year);
  const facts = work.facts.filter((f) => f.year === year);
  let lines = [];
  if (agent === "evidence") {
    if (isInboxQuestion(question)) {
      const pending = work.sources.filter((s) => !effectiveYear(s));
      lines = pending.map((s) => s.name + " · " + (s.folder || "Import"));
      return { agent, supporting: [], year, question, lines, knowledge: [], inboxCount: pending.length };
    }
    lines = docs.map((s) => s.name + " · " + s.folder);
    if (!docs.length) lines.push("Keine importierte Drive-Quelle für dieses Jahr.");
  } else if (agent === "depot") {
    const positions = work.positions.filter(
      (p) => !/alpha|beta/i.test(question) || question.toLowerCase().includes(p.portfolio.toLowerCase())
    );
    for (const p of positions)
      lines.push(
        [p.portfolio, p.name, Number.isFinite(p.value) ? euros(p.value) : "Wert offen", ...sheetCell(p)].join(" · ")
      );
    if (!positions.length) lines.push("Keine importierten Bestandszeilen für diese Auswahl.");
  } else {
    lines.push("Abgabestatus: " + yearStatus(work, year));
    for (const f of facts)
      lines.push(f.label + ": " + euros(f.cents) + " · " + f.source + " · S. " + f.page + " · " + f.quality);
    if (work.deadlines?.[year]) lines.push("Eingetragene Fälligkeit: " + work.deadlines[year]);
    for (const task of yearTasks(work, year)) lines.push((task.done ? "Erledigt: " : "Offen: ") + taskText(task));
    if (!facts.length) lines.push("Steuerwerte aus Bescheid oder Jahresbescheinigung ergänzen.");
    if (!work.allowances[year]?.complete)
      lines.push("Für den ungenutzten Sparer-Pauschbetrag fehlen bestätigte Jahresgrenze oder vollständige Bankwerte.");
  }
  if (agent === "tax") {
    const a = work.allowances[year] || {};
    const rest = remaining(a.limit, a.used, a.complete);
    if (rest !== null) lines.push("Ungenutzter Sparer-Pauschbetrag: " + euros(rest) + " · bestätigte Jahresangaben.");
    const done = work.notes.filter((n) => n.year === year && work.checks[JSON.stringify([year, n.text])]);
    if (done.length) lines.push("Bereits geprüfte Notizen: " + done.map((n) => n.text).join(", "));
  }
  const knowledge = selectKnowledge(work.knowledge, question, agent, previousQuestion);
  const supporting = [];
  if (agent === "tax" && /beleg|quelle|nachweis/i.test(question)) {
    supporting.push("evidence");
    lines.push(...docs.map((s) => "Quellenregister: " + s.name));
  }
  if (agent === "tax" && /depot|position/i.test(question)) {
    supporting.push("depot");
    lines.push(
      ...work.positions.map(
        (p) => "Depotsnapshot (jahrunabhängig): " + [p.portfolio, p.name, ...sheetCell(p)].join(" · ")
      )
    );
  }
  return { agent, supporting, year, question, lines, knowledge };
}
/**
 * @brief Übernimmt bestätigtes Fachwissen als Teil der verschlüsselbaren Akte.
 * @param by Herkunft: hand (Einstellungen) oder ki (Vorschlag bestätigt)
 */
export function remember(work, agent, text, by = "hand") {
  const value = text.trim();
  if (!Object.hasOwn(agentNames, agent) || !value || value.length > 1200)
    throw new Error("Fachbereich und einen Merksatz bis 1200 Zeichen wählen.");
  if (splitValidity(value).unclear) throw new Error("Zeitraum nicht verstanden. Beispiel: „(gilt bis 31.12.2026)“.");
  if (!work.knowledge.some((k) => k.agent === agent && k.text === value))
    work.knowledge.push({ id: crypto.randomUUID(), agent, text: value, confirmedAt: new Date().toISOString(), by });
}
/** @brief Erzeugt den konsistenten leeren Arbeitsstand für eine neue Akte. */
export function blankWork() {
  return {
    family: {},
    cryptoSnapshot: {},
    // Offene Lose der externen FIFO-je-Wallet-Rechnung (crypto-lots.mjs), leer bis zum ersten Einlesen
    cryptoLots: {},
    taxPages: {},
    budgetGroups: [],
    budget: [],
    budgetRemoved: [],
    documents: [],
    sources: [],
    facts: [],
    notes: [],
    positions: [],
    sheets: {},
    // Datierte Depotstände (depot-stands.mjs): Arbeitsmappen und bestätigte Screenshots, nie automatisch gelöscht
    depotStands: [],
    // Depotnummer der Smartbroker-CSV → Beta/Alpha, und je Depot die Quelle des aktuellen Bestands (depot-csv.mjs)
    depotNumbers: {},
    holdingsFrom: {},
    // Übernommene Nachträge (Kennung, Titel, Zeitpunkt), damit keiner doppelt kommt
    nachtraege: [],
    knowledge: [],
    memory: {},
    market: {},
    // Watchlist im Investment (watchlist.mjs): {items, removed}, eigener Score 0–10, keine Empfehlung
    watchlist: {},
    targetPlan: {},
    wealth: {},
    factHistory: [],
    transactions: [],
    bankAccounts: [],
    // Eigene Bezeichnungen von Konten und Gegenkonten (bank-import.mjs setAccountLabel), IBAN → Text
    accountLabels: {},
    bankImports: [],
    bankRules: [],
    // Dateieingang: schon gezeigte Drive-Dateien (drive-inbox.mjs) und je Datei Entscheidung und Claudes Empfehlung
    // (intake-memory.mjs), damit nichts zweimal vorgeschlagen oder geprüft wird. Nur Prüfsumme, Name und Tag.
    driveSeen: {},
    intakeMemory: {},
    taxReturns: {},
    taxReviews: {},
    // Klärpunkte mit der Steuerberatung (tax-issues.mjs): von Hand, im Chat oder abgeleitete mit Status
    taxIssues: [],
    // Handy: Barzahlungen, gemeinsame Einkaufsliste, Schlüssel und Stand des Abgleichs (handy-exchange.mjs)
    cash: [],
    shopping: [],
    handy: {},
    // Fallakte Nachlass (estate.mjs): Erbfälle mit Eckdaten, Posten und Aufgaben; zählt nie im Vermögen
    estates: [],
    // Familienplaner (family-plan.mjs): Phasen je Person und Monat, Gehalt, Erhöhungen, Szenario weiteres Kind und
    // bestätigte Regeländerungen. Getrennt von family (Steuerfälle, Kinder).
    familyPlan: {},
    status: {},
    deadlines: {},
    allowances: {},
    checks: {}
  };
}
