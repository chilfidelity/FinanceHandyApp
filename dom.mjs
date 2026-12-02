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

/** @brief Kennzahl mit Beschriftung und Erläuterung. */
export function card(label, value, detail) {
  const node = tag("article");
  node.append(tag("small", label), tag("strong", value), tag("small", detail));
  return node;
}

/** @brief Zeile mit Balken. Wert und Anteil stehen immer auch als Text da. */
export function chartRow(name, value, ratio, detail, accent = 0) {
  const row = tag("div", null, "allocation-row tone-" + (accent % 6)),
    title = tag("div");
  title.append(tag("b", name), tag("strong", value));
  const track = tag("div", null, "allocation-track"),
    bar = tag("i");
  bar.style.width = Math.min(100, Math.max(0, 100 * (ratio || 0))) + "%";
  track.append(bar);
  row.append(title, track, tag("small", detail));
  return row;
}
