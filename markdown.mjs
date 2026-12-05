/** @file markdown.mjs
 * @brief KI-Antworten formatiert anzeigen: ausschließlich DOM-Knoten und textContent, nie HTML.
 *
 * Links und Bilder werden Text. Eine Antwort auf präparierte Belegtexte könnte sonst über eine Adresse
 * Aktendaten nach außen tragen.
 */
const MAX_DEPTH = 4;
const INLINE =
  /`([^`]+)`|\*\*(.+?)\*\*|__(.+?)__|~~(.+?)~~|(?<![\p{L}\p{N}*])\*([^*\s](?:[^*]*[^*\s])?)\*(?![\p{L}\p{N}*])|(?<![\p{L}\p{N}_])_([^_\s](?:[^_]*[^_\s])?)_(?![\p{L}\p{N}_])|!?\[([^\]]+)\]\(([^)\s]+)\)/u;

function tag(name, text) {
  const node = document.createElement(name);
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Euro-Beträge im Fließtext: gleich breite Ziffern und kräftiger; mit Vorzeichen grün (+) oder rot (−),
 * damit Zu- und Abflüsse sofort ins Auge fallen. Nur „1.234,56 €“-Formen, keine Jahreszahlen oder Daten.
 */
const MONEY = /(?<![\p{L}\p{N}.,+−-])([+−-])?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?\s?(?:€|EUR)(?![\p{L}\p{N}])/u;
function text(node, value) {
  let rest = value;
  for (let m = rest.match(MONEY); m; m = rest.match(MONEY)) {
    if (m.index) node.append(document.createTextNode(rest.slice(0, m.index)));
    const amount = tag("span", m[0]);
    amount.className = "md-money" + (m[1] ? (m[1] === "+" ? " md-plus" : " md-minus") : "");
    node.append(amount);
    rest = rest.slice(m.index + m[0].length);
  }
  if (rest) node.append(document.createTextNode(rest));
}

function inline(node, value, depth = 0) {
  let rest = value;
  while (rest) {
    const m = depth < MAX_DEPTH ? rest.match(INLINE) : null;
    if (!m) break;
    if (m.index) text(node, rest.slice(0, m.index));
    const [, code, bold, bold2, strike, italic, italic2, label, address] = m;
    if (code) node.append(tag("code", code));
    else if (label) node.append(document.createTextNode(label === address ? label : `${label} (${address})`));
    else {
      const part = tag(bold || bold2 ? "strong" : strike ? "s" : "em");
      inline(part, bold || bold2 || strike || italic || italic2, depth + 1);
      node.append(part);
    }
    rest = rest.slice(m.index + m[0].length);
  }
  if (rest) text(node, rest);
  return node;
}

/** Hinweisblöcke „> ⚠ …“, „> ✓ …“, „> ℹ …“ (oder **Wichtig:**, **Achtung:**, **Tipp:**, **Erledigt:**) farbig. */
const CALLOUTS = [
  ["warn", /^\s*(?:⚠️?|❗|\*\*(?:Wichtig|Achtung|Warnung|Frist|Risiko)\b)/u],
  ["ok", /^\s*(?:✓|✅|✔️?|\*\*(?:Erledigt|Gut|Passt)\b)/u],
  ["info", /^\s*(?:ℹ️?|💡|\*\*(?:Hinweis|Tipp|Info)\b)/u]
];
const calloutOf = (first = "") => CALLOUTS.find(([, pattern]) => pattern.test(first))?.[0] || "";

const cells = (line) =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));
const isRule = (line) => /-/.test(line) && /\|/.test(line) && cells(line).every((c) => /^:?-+:?$/.test(c));
const listItem = (line) => line.match(/^(\s*)([-*+•]|\d{1,4}[.)])\s+(.*)$/);
const startsBlock = (line, next = "") =>
  /^\s*(```|#{1,6}\s|>)/.test(line) ||
  /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line) ||
  Boolean(listItem(line)) ||
  (line.includes("|") && isRule(next));

// Zahlen, Beträge, Prozente: solche Spalten stehen rechtsbündig, auch ohne Ausrichtung in der Trennzeile.
const NUMBER = /^[−–+-]?\s*(?:[\d.,]+\s*(?:€|%|EUR|USD|Mio\.?|Tsd\.?)?|[€$]\s*[\d.,]+)$/;
const numeric = (rows, i) =>
  rows.some((r) => r[i]) && rows.every((r) => !r[i] || NUMBER.test(r[i].replace(/\*\*/g, "")));

function table(lines) {
  const heads = cells(lines[0]),
    body = lines.slice(2).map(cells),
    align = cells(lines[1]).map((c, i) =>
      c.endsWith(":")
        ? c.startsWith(":")
          ? "center"
          : "right"
        : c.startsWith(":")
          ? ""
          : numeric(body, i)
            ? "right"
            : ""
    );
  const row = (values, name) => {
    const tr = tag("tr");
    heads.forEach((_, i) => {
      const cell = inline(tag(name), values[i] ?? "");
      if (align[i]) cell.className = "md-" + align[i];
      tr.append(cell);
    });
    return tr;
  };
  const t = tag("table"),
    wrap = tag("div");
  t.append(row(heads, "th"), ...body.map((values) => row(values, "td")));
  wrap.className = "md-table"; // breite Tabellen rollen für sich, nicht der ganze Chat
  wrap.append(t);
  return wrap;
}

function list(items, depth) {
  const ordered = /\d/.test(items[0].mark),
    node = tag(ordered ? "ol" : "ul"),
    base = items[0].indent;
  if (ordered && parseInt(items[0].mark, 10) !== 1) node.start = parseInt(items[0].mark, 10);
  let li,
    i = 0;
  while (i < items.length) {
    if (li && items[i].indent > base && depth < MAX_DEPTH) {
      const from = i;
      while (i < items.length && items[i].indent > base) i++;
      li.append(list(items.slice(from, i), depth + 1));
    } else {
      // Aufgabenliste „- [ ]“ / „- [x]“: als Kästchen-Zeichen, nicht als Eingabefeld.
      const task = items[i].text.match(/^\[([ xX])\]\s+(.*)$/);
      li = inline(tag("li"), task ? (task[1] === " " ? "☐ " : "☑ ") + task[2] : items[i].text);
      node.append(li);
      i++;
    }
  }
  return node;
}

function blocks(lines, depth) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = line.match(/^\s*```/),
      heading = line.match(/^\s*(#{1,6})\s+(.*)$/),
      // „**Fazit:**“ allein in einer Zeile meint eine Zwischenüberschrift.
      boldTitle = line.match(/^\s*\*\*([^*]{1,80}?):?\*\*:?\s*$/);
    if (fence) {
      const from = ++i;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) i++;
      const pre = tag("pre");
      pre.append(tag("code", lines.slice(from, i).join("\n")));
      out.push(pre);
      i++;
    } else if (heading) {
      out.push(inline(tag(heading[1].length < 3 ? "h3" : "h4"), heading[2].replace(/\s+#+\s*$/, "")));
      i++;
    } else if (boldTitle && depth === 0 && i + 1 < lines.length && !/[.!?]$/.test(boldTitle[1].trim())) {
      out.push(tag("h4", boldTitle[1].trim()));
      i++;
    } else if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push(tag("hr"));
      i++;
    } else if (line.includes("|") && isRule(lines[i + 1] || "")) {
      const from = i;
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) i++;
      out.push(table(lines.slice(from, i)));
    } else if (/^\s*>/.test(line) && depth < MAX_DEPTH) {
      const inner = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) inner.push(lines[i++].replace(/^\s*>\s?/, ""));
      const quote = tag("blockquote"),
        kind = calloutOf(inner.find((part) => part.trim()));
      if (kind) quote.className = "md-callout md-" + kind;
      quote.append(...blocks(inner, depth + 1));
      out.push(quote);
    } else if (listItem(line)) {
      const first = listItem(line),
        items = [];
      while (i < lines.length) {
        const m = listItem(lines[i]);
        if (m) {
          // Wechsel von Punkten zu Nummern auf oberster Ebene beginnt eine neue Liste.
          if (m[1].length <= first[1].length && /\d/.test(m[2]) !== /\d/.test(first[2])) break;
          items.push({ indent: m[1].length, mark: m[2], text: m[3] });
        } else if (items.length && /^\s+\S/.test(lines[i]) && !startsBlock(lines[i], lines[i + 1])) {
          items.at(-1).text += " " + lines[i].trim();
        } else if (!lines[i].trim() && listItem(lines[i + 1] || "")) {
          // Leerzeile zwischen zwei Punkten derselben Liste.
        } else break;
        i++;
      }
      out.push(list(items, depth));
    } else {
      const paragraph = [line.trim()];
      i++;
      while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1]))
        paragraph.push(lines[i++].trim());
      const p = tag("p");
      paragraph.forEach((part, n) => {
        if (n) p.append(tag("br"));
        inline(p, part);
      });
      out.push(p);
    }
  }
  return out;
}

/** @brief Liefert ein Element mit der formatierten Antwort. Bei längeren Antworten ist der erste Absatz die Kernaussage. */
export function renderMarkdown(text) {
  const root = tag("div"),
    parts = blocks(String(text).replace(/\r\n?/g, "\n").split("\n"), 0);
  root.className = "md";
  if (parts.length > 1 && parts[0].tagName?.toLowerCase() === "p") parts[0].className = "md-lead";
  root.append(...parts);
  return root;
}
