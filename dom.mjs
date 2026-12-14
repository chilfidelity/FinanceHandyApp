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

/** @brief Farbe einer Reihe: Krypto immer in der Bereichsfarbe (tone-crypto), sonst Farbe Nummer i. */
export const toneOf = (name, i) => (/^krypto/i.test(String(name ?? "")) ? "crypto" : i % 6);

/** @brief Zeile mit Balken. Wert und Anteil stehen immer auch als Text da. accent: Nummer oder "crypto". */
export function chartRow(name, value, ratio, detail, accent = 0) {
  const row = tag("div", null, "allocation-row tone-" + (typeof accent === "number" ? accent % 6 : accent)),
    title = tag("div");
  title.append(tag("b", name), tag("strong", value));
  const track = tag("div", null, "allocation-track"),
    bar = tag("i");
  bar.style.width = Math.min(100, Math.max(0, 100 * (ratio || 0))) + "%";
  track.append(bar);
  row.append(title, track, tag("small", detail));
  return row;
}
