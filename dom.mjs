/** @file dom.mjs
 * @brief Kleine gemeinsame Bausteine der Fachansichten. Inhalte ausschließlich als Text.
 */

/** @brief Element mit Text (nie HTML) und optionaler Klasse. */
export function tag(name, text, cls) {
  const node = document.createElement(name);
  if (text !== undefined && text !== null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

/**
 * @brief „i“ mit Erklärung in der Zeile (field-info-line). Der Name des Themas steht nur für Vorleseprogramme dran,
 * weil der Knopf neben der Überschrift sitzt, die ihn schon nennt.
 */
export function infoMark(label, ...texts) {
  const box = tag("details", null, "field-info field-info-line info-mark"),
    summary = tag("summary"),
    mark = tag("span", "i");
  summary.setAttribute("aria-label", "Hilfe zu " + label);
  mark.setAttribute("aria-hidden", "true");
  summary.append(mark);
  box.append(summary, ...texts.map((text) => (typeof text === "string" ? tag("p", text) : text)));
  return box;
}

/** @brief Überschrift mit „i“ daneben; die Texte (oder fertige Elemente) klappen darunter auf. */
export function headInfo(heading, ...texts) {
  const box = tag("div", null, "head-info");
  box.append(heading, infoMark(heading.textContent.trim(), ...texts));
  return box;
}

/** @brief Knopf mit Beschriftung und Aktion. */
export function action(text, onclick) {
  const button = tag("button", text);
  button.type = "button";
  button.onclick = onclick;
  return button;
}

/**
 * @brief Knöpfe mit data-copy="#ziel" kopieren Wert oder Text des Ziels in die Zwischenablage (Anleitungen:
 * Adressen, Befehle). Einmal für die Seite verdrahten.
 */
export function wireCopyButtons(root = globalThis.document) {
  root?.addEventListener?.("click", async (event) => {
    const button = event.target.closest?.("button[data-copy]");
    if (!button) return;
    const target = root.querySelector(button.dataset.copy),
      text = String(target?.value ?? target?.textContent ?? "").trim();
    if (!text) return;
    const label = (button.dataset.label ||= button.textContent);
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = "Kopiert ✓";
    } catch {
      button.textContent = "Bitte markieren und kopieren";
    }
    setTimeout(() => (button.textContent = label), 2000);
  });
}

/** @brief Kennzahl mit Beschriftung und Erläuterung. */
export function card(label, value, detail) {
  const node = tag("article");
  node.append(tag("small", label), tag("strong", value), tag("small", detail));
  return node;
}

// Depots mit fester Farbe wie im Vermögensverlauf (wealth-chart.mjs, Klassen wh-* in style.css).
const FIXED_TONES = { Beta: "wh-beta", Alpha: "wh-alpha", IB: "wh-ib" };

/** @brief „smooth“, außer das Gerät wünscht weniger Bewegung (prefers-reduced-motion). */
export const scrollBehavior = () =>
  globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth";

/**
 * @brief Macht eine ganze Kachel zum Knopf: Maus, Enter und Leertaste (Philipp, 16.12.2026: „wenn ich hier auf ne
 * kachel klicke will ich runter zu den buchungen springen“). Kein button-Element, weil die Kachel Blöcke enthält.
 */
export function jumpTile(tile, label, go) {
  tile.className = (tile.className ? tile.className + " " : "") + "jump-tile";
  tile.tabIndex = 0;
  tile.setAttribute("role", "button");
  tile.setAttribute("aria-label", "Buchungen zu " + label + " anzeigen");
  tile.title = "Zu den Buchungen von " + label + " springen";
  tile.onclick = go;
  tile.onkeydown = (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault(); // Leertaste soll nicht die Seite blättern
    go();
  };
  return tile;
}

/**
 * @brief Springt zu einem Element: klappt es auf (details), blättert hin, hebt es 1,5 s hervor und setzt den Fokus.
 * @param focus Element, das den Fokus bekommt (z. B. Überschrift einer Gruppe), sonst das Ziel selbst
 */
export function revealTarget(target, focus = target, { block = "start", wait = setTimeout } = {}) {
  if (target.tagName === "DETAILS") target.open = true;
  target.scrollIntoView?.({ behavior: scrollBehavior(), block });
  const base = String(target.className || "")
    .replace(/\s*\bjump-flash\b/g, "")
    .trim();
  target.className = (base ? base + " " : "") + "jump-flash";
  clearTimeout(target.jumpTimer);
  target.jumpTimer = wait(() => {
    target.className = base;
  }, 1500);
  focus?.focus?.({ preventScroll: true });
}

/**
 * @brief Aufklappbare Datumsfelder „Gilt ab“ und „Gilt bis“ (leer = ohne Grenze) mit eigenem Speichern-Knopf.
 * @param save ({from, to}) → void, Tage als JJJJ-MM-TT
 */
export function periodBox(title, { from = "", to = "" }, about, save) {
  const box = tag("details", null, "note-period"),
    [fromLabel, fromInput, toLabel, toInput] = [
      ["Gilt ab", from],
      ["Gilt bis", to]
    ].flatMap(([name, value]) => {
      const label = tag("label", name),
        input = tag("input");
      input.type = "date";
      input.value = value;
      label.append(input);
      return [label, input];
    }),
    keep = action("Zeitraum speichern", () => save({ from: fromInput.value, to: toInput.value }));
  keep.className = "secondary";
  keep.setAttribute("aria-label", "Zeitraum speichern: " + about);
  box.append(tag("summary", title), fromLabel, toLabel, keep);
  return box;
}

/**
 * @brief Auswahlfelder zeigen beim Darüberfahren den ganzen gewählten Text (etwa einen langen Dateinamen), solange sie
 * keinen eigenen Hinweis haben.
 */
export function titleCutSelects(doc) {
  doc.addEventListener?.("pointerover", (event) => {
    const field = event.target;
    if (field?.tagName !== "SELECT" || (field.title && field.dataset.cutTitle !== field.title)) return;
    field.title = field.dataset.cutTitle = field.selectedOptions[0]?.textContent.trim() || "";
  });
}

/**
 * @brief Farbe einer Reihe: Krypto immer in der Bereichsfarbe (tone-crypto), die Depots Beta, Alpha und IB in ihrer
 * festen Farbe, sonst Farbe Nummer i.
 */
export const toneOf = (name, i) =>
  /^krypto/i.test(String(name ?? "")) ? "crypto" : FIXED_TONES[String(name ?? "")] || i % 6;

/** @brief CSS-Klasse zu einer Farbe aus toneOf: Nummer, "crypto" oder eine feste Klasse wh-*. */
export const toneClass = (accent) =>
  typeof accent === "number" ? "tone-" + (accent % 6) : /^wh-/.test(accent) ? accent : "tone-" + accent;

/** @brief Zeile mit Balken. Wert und Anteil stehen immer auch als Text da. accent: wie toneOf. */
export function chartRow(name, value, ratio, detail, accent = 0) {
  const row = tag("div", null, "allocation-row " + toneClass(accent)),
    title = tag("div");
  title.append(tag("b", name), tag("strong", value));
  const track = tag("div", null, "allocation-track"),
    bar = tag("i");
  bar.style.width = Math.min(100, Math.max(0, 100 * (ratio || 0))) + "%";
  track.append(bar);
  row.append(title, track, tag("small", detail));
  return row;
}
