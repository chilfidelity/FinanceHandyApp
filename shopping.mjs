/** @file shopping.mjs
 * @brief Gemeinsame Einkaufsliste: Einträge, Zusammenführen ohne Konflikte und Vorschläge beim Tippen. Ohne DOM.
 *
 * Jede Änderung ist eine neue Fassung des ganzen Eintrags mit Zeit und Gerät. Beim Zusammenführen gewinnt je
 * Eintrag die jüngste Fassung (bei gleicher Zeit entscheidet die Gerätekennung). So ist die Reihenfolge, in der
 * PC und Handys die Änderungen lesen, egal. Entfernte Einträge bleiben als Fassung erhalten: Sie zählen für die
 * Vorschläge und verhindern, dass ein älterer Stand sie zurückbringt.
 */

export const MAX_TEXT = 80;
const MAX_ID = 40;

/** @brief Bereinigt den Text eines Eintrags. Wirft bei leerem oder zu langem Text. */
export function cleanText(text) {
  const value = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!value || value.length > MAX_TEXT) throw new Error(`Bitte 1 bis ${MAX_TEXT} Zeichen eingeben.`);
  return value;
}

/** Vergleichsform eines Textes: Groß- und Kleinschreibung zählen nicht. */
const keyOf = (text) => String(text).toLocaleLowerCase("de-DE").replace(/\s+/g, " ").trim();

/** @brief Prüft eine Fassung, die von einem anderen Gerät kommt. Liefert eine bereinigte Kopie. */
export function checkItem(item) {
  const time = (value) => typeof value === "string" && !Number.isNaN(Date.parse(value));
  if (
    !item ||
    typeof item !== "object" ||
    typeof item.id !== "string" ||
    !item.id ||
    item.id.length > MAX_ID ||
    typeof item.device !== "string" ||
    !item.device ||
    item.device.length > MAX_ID ||
    !time(item.at) ||
    !time(item.addedAt)
  )
    throw new Error("Unlesbarer Eintrag der Einkaufsliste.");
  return {
    id: item.id,
    text: cleanText(item.text),
    by: String(item.by || "").slice(0, 40),
    addedAt: item.addedAt,
    checked: item.checked === true,
    removed: item.removed === true,
    at: item.at,
    device: item.device
  };
}

/** @brief Neue Fassung: ein neuer Eintrag. */
export function newItem(text, { by = "", device, at, id }) {
  return { id, text: cleanText(text), by, addedAt: at, checked: false, removed: false, at, device };
}

/** @brief Neue Fassung eines vorhandenen Eintrags, etwa abgehakt oder entfernt. */
export function changeItem(item, change, { device, at }) {
  const next = { ...item, at, device };
  if (change.checked !== undefined) next.checked = change.checked === true;
  if (change.removed !== undefined) next.removed = change.removed === true;
  if (change.text !== undefined) next.text = cleanText(change.text);
  return next;
}

/** @brief Zeitstempel, die auf diesem Gerät nie gleich sind: Schnell nacheinander Hinzugefügtes behält seine Reihenfolge. */
export function monotonicClock(now = () => Date.now()) {
  let last = 0;
  return () => {
    last = Math.max(now(), last + 1);
    return new Date(last).toISOString();
  };
}

/** @brief Ist Fassung a jünger als b? Zeit zuerst, bei Gleichstand die Gerätekennung. */
export function isNewer(a, b) {
  if (a.at !== b.at) return a.at > b.at;
  return a.device > b.device;
}

/** @brief Führt beliebig viele Listen von Fassungen zusammen: je Eintrag die jüngste. */
export function mergeItems(...lists) {
  const latest = new Map();
  for (const list of lists)
    for (const item of list || []) {
      const known = latest.get(item.id);
      if (!known || isNewer(item, known)) latest.set(item.id, item);
    }
  return [...latest.values()].sort((a, b) => a.addedAt.localeCompare(b.addedAt) || a.id.localeCompare(b.id));
}

/** @brief Was die Liste zeigt: offene Einträge in der Reihenfolge des Hinzufügens, darunter die abgehakten. */
export function shownItems(items) {
  const visible = items.filter((item) => !item.removed);
  return [
    ...visible.filter((item) => !item.checked),
    ...visible.filter((item) => item.checked).sort((a, b) => b.at.localeCompare(a.at))
  ];
}

/**
 * @brief Fassung zum Hinzufügen eines Textes. Steht er schon offen auf der Liste, kommt null.
 * Ein abgehakter Eintrag gleichen Namens wird wieder offen, statt doppelt zu erscheinen.
 * @return {item, reopened} oder null
 */
export function addText(items, text, context) {
  const value = cleanText(text),
    key = keyOf(value);
  const same = items.filter((item) => !item.removed && keyOf(item.text) === key);
  if (same.some((item) => !item.checked)) return null;
  if (same.length) return { item: changeItem(same[0], { checked: false }, context), reopened: true };
  return { item: newItem(value, context), reopened: false };
}

const CHANGES = { check: { checked: true }, uncheck: { checked: false }, remove: { removed: true } };

/** @brief Sichtbarer Eintrag nach Kennung oder Text (ohne Groß- und Kleinschreibung). */
export function findItem(items, value) {
  const shown = shownItems(items);
  return shown.find((item) => item.id === value) || shown.find((item) => keyOf(item.text) === keyOf(value));
}

/**
 * @brief Ändert eine Liste von Fassungen, wie von Hand am PC und im Chat.
 * @param action add (value = Text), check, uncheck, remove (value = Kennung oder Text)
 * @return die neue Liste; wirft, wenn sich nichts ändern lässt
 */
export function editList(list, action, value, context) {
  const items = mergeItems(list || []);
  if (action === "add") {
    const found = addText(items, value, context);
    if (!found) throw new Error("Steht schon auf der Liste.");
    return mergeItems(items, [found.item]);
  }
  if (!Object.hasOwn(CHANGES, action)) throw new Error("Unbekannte Aktion.");
  const item = findItem(items, value);
  if (!item) throw new Error("Diesen Eintrag gibt es auf der Liste nicht.");
  return mergeItems(items, [changeItem(item, CHANGES[action], context)]);
}

/**
 * @brief Vorschläge beim Tippen: oft Gekauftes zuerst, auch Entferntes und Abgehaktes zählt.
 * Treffer am Wortanfang vor Treffern mitten im Wort. Was schon offen auf der Liste steht, fehlt.
 * Ohne Eingabe kommen die häufigsten Einträge.
 */
export function suggestions(items, input, limit = 6) {
  const typed = keyOf(input ?? ""),
    open = new Set(items.filter((item) => !item.removed && !item.checked).map((item) => keyOf(item.text))),
    counts = new Map();
  for (const item of items) {
    const key = keyOf(item.text);
    const entry = counts.get(key) || { text: item.text, count: 0, last: "" };
    entry.count++;
    // Die jüngste Schreibweise wird gezeigt.
    if (item.addedAt >= entry.last) {
      entry.text = item.text;
      entry.last = item.addedAt;
    }
    counts.set(key, entry);
  }
  const rank = (key) =>
    !typed ? 0 : key.startsWith(typed) || key.includes(" " + typed) ? 0 : key.includes(typed) ? 1 : 2;
  return [...counts]
    .filter(([key]) => !open.has(key) && key !== typed && rank(key) < 2)
    .sort(
      ([a, x], [b, y]) =>
        rank(a) - rank(b) || y.count - x.count || x.text.localeCompare(y.text, "de", { sensitivity: "base" })
    )
    .slice(0, limit)
    .map(([, entry]) => entry.text);
}
