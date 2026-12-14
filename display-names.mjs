/** @file display-names.mjs
 * @brief Namen für die Anzeige: Kontonummern in Dateinamen nur gekürzt. Gespeichert bleibt das Original.
 */
const IBAN = /(?<![A-Za-z])(?:DE\d{20}|(?:AT|CH|LI|LU|NL|BE|FR|ES|IT|IE|GB|LT|EE)\d{2}[A-Z0-9]{11,23})(?![A-Za-z0-9])/g;

// Smartbroker-Positionslisten heißen „<Depotnummer>-<Zeitpunkt>.csv“: die Depotnummer nur mit drei Ziffern.
const DEPOT = /(?<![\dA-Za-z])(\d{7,12})(?=[-_]\d{4}-?\d\d-?\d\d)/g;

/** @brief Dateiname ohne vollständige Konto- oder Depotnummer. */
export function displayName(name) {
  return String(name ?? "")
    .replace(IBAN, (iban) => "…" + iban.slice(-4))
    .replace(DEPOT, (depot) => "…" + depot.slice(-3));
}

/**
 * @brief Name für Anzeigen außerhalb des PCs (Handy-Übersicht): IBAN-artige Kennungen, auch mit Leerzeichen, und
 * Ziffernfolgen ab acht Stellen (Konto-, Depot-, Kundennummern) werden durch „…“ ersetzt, gekürzt auf max Zeichen.
 */
export function plainName(name, max = 80, fallback = "Position") {
  return (
    String(name ?? "")
      .replace(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{2,4}){3,}\b/g, "…")
      .replace(/\d(?:\s?\d){7,}/g, "…")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max) || fallback
  );
}

/**
 * @brief Kalendertag in Ortszeit als JJJJ-MM-TT (Review 14.12.2026: ein Abruf um 00:30 zählte als Vortag, weil der Tag
 * aus dem UTC-Text kam). Reine Tage „JJJJ-MM-TT“ bleiben, wie sie sind; Zeitpunkte (Text mit Uhrzeit, ms, Date) zählen
 * in Ortszeit. Heute: dayOf(Date.now()). Leer oder unlesbar "".
 */
export function dayOf(value) {
  const text = value instanceof Date ? "" : String(value ?? "");
  if (/^\d{4}-\d\d-\d\d$/.test(text)) return text;
  const time = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(text);
  if (Number.isFinite(time) && time > 0) {
    const d = new Date(time);
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  }
  return /^\d{4}-\d\d-\d\d/.test(text) ? text.slice(0, 10) : "";
}

/** @brief Tag in deutscher Schreibweise, leer ohne Datum. */
export function shortDate(iso) {
  const found = String(iso ?? "").match(/^(\d{4})-(\d\d)-(\d\d)/);
  return found ? `${found[3]}.${found[2]}.${found[1]}` : "";
}

// Einheitliche Anzeige (Review 14.12.2026): Tage immer TT.MM.JJJJ, Monate „Jan 2026“, Zeitpunkte „TT.MM.JJJJ, HH:MM“.
const DAY_FORMAT = { day: "2-digit", month: "2-digit", year: "numeric" };
const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
const asDate = (value) => (value instanceof Date ? value : new Date(value));

/**
 * @brief Tag als TT.MM.JJJJ aus einem reinen Tag („2026-12-07“) oder einem Zeitpunkt (ISO-Text, Zahl, Date).
 * Reine Tage werden nicht über die Zeitzone geschoben; anderer Text bleibt unverändert, leer ohne Datum.
 */
export function dayText(value) {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "string") {
    if (/^\d{4}-\d\d-\d\d$/.test(value)) return shortDate(value);
    if (!/^\d{4}-\d\d-\d\dT/.test(value)) return value;
  }
  const date = asDate(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("de-DE", DAY_FORMAT);
}

/** @brief Zeitpunkt als „TT.MM.JJJJ, HH:MM“ (Ortszeit), leer ohne gültige Zeit. */
export function dateTimeText(value) {
  if (value === null || value === undefined || value === "") return "";
  const date = asDate(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString("de-DE", { ...DAY_FORMAT, hour: "2-digit", minute: "2-digit" });
}

/** @brief Monat „2026-01“ (oder Tag/Zeitpunkt) als „Jan 2026“; unbekannte Texte bleiben, wie sie sind. */
export function monthText(value) {
  const found = String(value ?? "").match(/^(\d{4})-(\d\d)/);
  if (found && Number(found[2]) >= 1 && Number(found[2]) <= 12) return MONTHS[Number(found[2]) - 1] + " " + found[1];
  if (typeof value === "number" || value instanceof Date) {
    const date = asDate(value);
    if (!Number.isNaN(date.getTime())) return MONTHS[date.getMonth()] + " " + date.getFullYear();
  }
  return String(value ?? "");
}

/** @brief Datum in einem Fließtext („2026-12-11“) in TT.MM.JJJJ, sonst unverändert. */
export const isoInText = (text) =>
  String(text ?? "").replace(/\b(\d{4})-(\d\d)-(\d\d)(?![\d:T])/g, (_, y, m, d) => `${d}.${m}.${y}`);
