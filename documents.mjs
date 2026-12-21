/** @file documents.mjs
 * @brief Dokumente einordnen und ablegen: eine Prüfung für Formular, Stapel und Fachbereiche. Ohne DOM.
 */
import { digest, scopes } from "./casebook.mjs";

/** @brief Leitet aus Dateiname und lokalem Text einen korrigierbaren Zuordnungsvorschlag ab. */
export function propose(name, text) {
  const content = name + "\n" + text;
  const tax = /steuerbescheid|lohnsteuer|steuererklärung|jahressteuerbescheinigung|verlustfeststellung|finanzamt/i.test(
    content
  );
  const depot = /depot|wertpapier|orderabrechnung|tabellenblätter:.*(?:alpha|beta)/i.test(content);
  const household = /rechnung|quittung|miete|strom|versicherungsbeitrag|gehalt|einkauf|kassenbon/i.test(content);
  const area = tax ? "Steuer" : depot ? "Depot" : household ? "Haushalt" : "Sonstiges";
  const explicit = [
    ...content.matchAll(
      /(?:steuerjahr|veranlagungszeitraum|einkommensteuer(?:bescheid)?(?:\s+für)?)\s*[: -]?\s*((?:19|20)\d{2})/gi
    )
  ].map((m) => m[1]);
  const years = [...new Set(explicit.length ? explicit : content.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g) || [])];
  const dates = [...text.matchAll(/\b(\d{1,2})\.(\d{1,2})\.((?:19|20)\d{2})\b/g)].map(
    (m) => m[3] + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0")
  );
  const sums = [
    ...text.matchAll(
      /(?:gesamtbetrag|rechnungsbetrag|endsumme|gesamt)\s*[: ]*\s*(?:EUR|€)?\s*(\d+(?:\.\d{3})*,\d{2})/gi
    )
  ].map((m) => m[1].replaceAll(".", "").replace(",", "."));
  return {
    area,
    year: years.length === 1 ? years[0] : "",
    date: new Set(dates).size === 1 ? dates[0] : "",
    amount: new Set(sums).size === 1 ? sums[0] : "",
    kind: /gehalt|erstattung/i.test(content) ? "Einnahme" : "Ausgabe",
    category: /strom|energie/i.test(content)
      ? "Energie"
      : /miete/i.test(content)
        ? "Wohnen"
        : /versicherung/i.test(content)
          ? "Versicherung"
          : /gehalt/i.test(content)
            ? "Gehalt"
            : "Sonstiges"
  };
}
/** @brief Dasselbe Jahr im Eingang und bei der endgültigen Übernahme zulassen. */
export const validTaxYear = (year) => /^\d{4}$/.test(year) && Number(year) >= 1900;

/** @brief Prüft eine Zuordnung, ohne etwas zu schreiben. Liefert den Buchungsbetrag in Cent. */
export function checkDocument(d, scope) {
  if (!scopes.includes(scope)) throw new Error("Akte wählen.");
  if (!["Steuer", "Depot", "Haushalt", "Sonstiges"].includes(d.area)) throw new Error("Ziel wählen.");
  if (d.area === "Steuer" && !validTaxYear(d.year)) throw new Error("Steuerjahr prüfen.");
  if (d.area !== "Haushalt") return 0;
  const cents = Math.round(Number(String(d.amount).replace(",", ".")) * 100);
  if (
    !/^\d{4}-\d\d-\d\d$/.test(d.date) ||
    !/^\d+(?:[.,]\d{1,2})?$/.test(d.amount) ||
    !Number.isSafeInteger(cents) ||
    cents <= 0
  )
    throw new Error("Datum und positiven Betrag für die Buchung prüfen.");
  if (
    !["Einnahme", "Ausgabe"].includes(d.kind) ||
    !d.category.trim() ||
    new Date(d.date + "T12:00:00Z").toISOString().slice(0, 10) !== d.date
  )
    throw new Error("Datum, Kategorie und Buchungsart prüfen.");
  return cents;
}
/** @brief Übernimmt die bestätigte Zuordnung sowie das unveränderte Original in die Akte. */
export async function acceptDocument(book, item, scope) {
  const d = item.proposal,
    cents = checkDocument(d, scope);
  const data = new Uint8Array(await item.file.arrayBuffer()),
    id = await digest(data);
  if (
    book.work.documents.some(
      (x) => x.id === id && x.area === d.area && x.scope === scope && (d.area !== "Steuer" || x.year === d.year)
    )
  )
    return false;
  if (d.area === "Steuer") await book.attach(item.file.name, data, scope, d.year);
  else if (!book.originals.has(id)) book.originals.set(id, data);
  book.work.documents.push({
    id,
    name: item.file.name,
    area: d.area,
    scope,
    year: d.area === "Steuer" ? d.year : "",
    addedAt: new Date().toISOString(),
    // Was beim Einlesen drinstand (ein, zwei Sätze), damit der Assistent später mehr als den Dateinamen kennt.
    ...(typeof item.about === "string" && item.about.trim() ? { about: item.about.trim().slice(0, 400) } : {}),
    ...(d.area === "Haushalt" ? { date: d.date, cents, kind: d.kind, category: d.category } : {})
  });
  return true;
}
