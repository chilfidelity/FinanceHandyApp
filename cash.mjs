/** @file cash.mjs
 * @brief Barzahlungen im Haushalt: eine Prüfung für Handy, Chat und PC. Ohne DOM.
 *
 * Geprüft wird mit derselben Regel wie eine Haushaltsbuchung aus einem Beleg (documents.mjs checkDocument):
 * gültiges Datum, positiver Betrag, Art und Kategorie. Barzahlungen haben kein Original und stehen deshalb in
 * work.cash, nicht bei den Dokumenten.
 */
import { checkDocument } from "./documents.mjs";
import { persons } from "./family.mjs";

/** Für wen eine Barzahlung zählt. */
export const CASH_SCOPES = ["Gemeinsam", ...persons];
const MAX_NOTE = 80;

/**
 * @brief Prüft eine Barzahlung, ohne zu speichern.
 * @param input {id, date (JJJJ-MM-TT), amount ("12,50" oder Cent als Zahl in cents), kind, category, scope, note, by}
 * @return der bereinigte Eintrag mit cents
 */
export function checkCash(input) {
  const amount =
    input.cents !== undefined
      ? Number.isSafeInteger(input.cents) && input.cents > 0
        ? (input.cents / 100).toFixed(2)
        : "x"
      : String(input.amount ?? "").trim();
  const draft = {
    area: "Haushalt",
    date: String(input.date ?? ""),
    amount,
    kind: input.kind ?? "Ausgabe",
    category: String(input.category ?? "")
  };
  if (!CASH_SCOPES.includes(input.scope)) throw new Error("Für wen war die Zahlung? Bitte wählen.");
  // checkDocument stolpert sonst bei einem unmöglichen Monat über eine englische Meldung.
  if (Number.isNaN(Date.parse(draft.date + "T12:00:00Z"))) throw new Error("Datum prüfen (JJJJ-MM-TT).");
  const cents = checkDocument(draft, input.scope);
  const note = String(input.note ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (note.length > MAX_NOTE) throw new Error(`Notiz bitte mit höchstens ${MAX_NOTE} Zeichen.`);
  if (draft.category.length > 60) throw new Error("Kategorie bitte mit höchstens 60 Zeichen.");
  const id = String(input.id ?? "");
  if (!/^[\w-]{6,60}$/.test(id)) throw new Error("Barzahlung ohne gültige Kennung.");
  return {
    id,
    date: draft.date,
    cents,
    kind: draft.kind,
    category: draft.category.trim(),
    scope: input.scope,
    name: note || "Barzahlung",
    by: String(input.by ?? "").slice(0, 40)
  };
}

/**
 * @brief Übernimmt eine geprüfte Barzahlung in den Haushalt. Dieselbe Kennung kommt nur einmal hinein.
 * @param origin woher sie kommt, etwa {source: "handy", device, journal}
 * @return der Eintrag oder null, wenn er schon da ist
 */
export function addCash(work, input, origin = {}) {
  const entry = checkCash(input);
  work.cash ??= [];
  if (work.cash.some((c) => c.id === entry.id)) return null;
  const saved = { ...entry, ...origin, addedAt: new Date().toISOString() };
  work.cash.push(saved);
  return saved;
}

/** @brief Barzahlungen als Buchungen für Monatsansicht und Plan-Ist. */
export function cashBookings(work, owner = "Haushalt") {
  return (work.cash || [])
    .filter((c) => owner === "Haushalt" || c.scope === owner)
    .map((c) => ({
      date: c.date,
      name: c.name,
      purpose: "",
      cents: c.cents,
      kind: c.kind,
      category: c.category,
      cash: c
    }));
}
