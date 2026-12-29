/** @file target-plan.mjs
 * @brief Zielplan für Beta: Soll gegen Ist je Baustein, eigene Änderungen mit Verlauf. Ohne DOM.
 *
 * Die Arbeitsmappe (work.sheets.Zielplan) bleibt unverändert, wie sie importiert wurde. Eigene Ziele stehen in
 * work.targetPlan und gehen vor. Ein späterer Import aktualisiert den Ist-Stand, nicht die eigenen Ziele.
 * Ziele sind ganze Hundertstel-Prozent (10000 = 100 %), Beträge in Cent. Die Lücken sind reine Rechnung mit dem
 * eigenen Plan, keine Empfehlung.
 */

/** 100 % in Hundertstel-Prozent. */
export const FULL = 10000;
export const MAX_BLOCKS = 30;
const HISTORY = 20,
  MAX_TEXT = 80,
  MAX_REASON = 200;

const text = (value) => (typeof value === "string" ? value.trim() : "");
const fraction = (value) => (Number.isFinite(value) ? value : null);
const cents = (euro) => (Number.isFinite(euro) ? Math.round(euro * 100) : null);

/** @brief Prozentangabe wie „12,5 %“ aus Hundertstel-Prozent. */
export function percentText(bp) {
  return (bp / 100).toLocaleString("de-DE", { maximumFractionDigits: 2 }) + " %";
}

/** @brief Liest „12,5“, „12.5 %“ oder „20“ als Hundertstel-Prozent, höchstens zwei Nachkommastellen. */
export function parsePercent(input) {
  const match = /^\s*(\d{1,3})(?:[.,](\d{1,2}))?\s*%?\s*$/.exec(String(input ?? ""));
  return match ? Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0") || 0) : null;
}

/** Die Zielplan-Zeilen der Arbeitsmappe, Spalten nach Kopfzeile statt nach fester Stelle. */
function sheetPlan(work) {
  const rows = work.sheets?.Zielplan;
  if (!Array.isArray(rows)) return null;
  const head = rows.find((r) => Array.isArray(r?.cells) && r.cells.includes("Baustein") && r.cells.includes("Soll %"));
  if (!head) return null;
  const col = (name) => head.cells.indexOf(name),
    at = (cells, name) => (col(name) >= 0 ? cells[col(name)] : undefined);
  if (col("Ist €") < 0) return null;
  const lines = [],
    seen = new Set();
  for (const { row, cells } of rows.filter((r) => r.row > head.row).sort((a, b) => a.row - b.row)) {
    const name = text(at(cells, "Baustein"));
    if (!name || /^(summe|gesamt)/i.test(name) || lines.length >= MAX_BLOCKS) break;
    let ref = text(at(cells, "ISIN")) || text(at(cells, "WKN")) || name;
    if (seen.has(ref)) ref += "#" + row;
    seen.add(ref);
    lines.push({
      id: "s:" + ref,
      ref,
      name,
      product: text(at(cells, "Produkt")),
      wkn: text(at(cells, "WKN")),
      isin: text(at(cells, "ISIN")),
      klass: text(at(cells, "Klasse")),
      target: Math.round((fraction(at(cells, "Soll %")) ?? 0) * FULL),
      actual: cents(at(cells, "Ist €")) ?? 0,
      ret: fraction(at(cells, "Ø Rendite p.a."))
    });
  }
  const find = (label) => rows.find((r) => typeof r.cells?.[0] === "string" && r.cells[0].startsWith(label));
  return {
    base: cents(find("Beta-Basis")?.cells[1]),
    unmapped: cents(find("Beta-Wertpapiere ohne Zielplan")?.cells[col("Ist €")]) ?? 0,
    lines
  };
}

/** Kurzform der Mappen-Ziele, um später zu merken, dass die Mappe etwas anderes sagt. */
const signature = (lines) => JSON.stringify(lines.map((l) => [l.ref, l.target]));

const keep = (block) => ({
  id: block.id,
  name: text(block.name),
  product: text(block.product),
  wkn: text(block.wkn),
  isin: text(block.isin),
  klass: text(block.klass),
  target: block.target
});

/** @brief Bereinigte Kopien, doppelte oder fehlende Kennungen werden neu vergeben. */
export function normalizeBlocks(list) {
  const ids = new Set();
  let next = 1;
  return (Array.isArray(list) ? list : []).map((block) => {
    const copy = keep(block ?? {});
    if (!copy.id || ids.has(copy.id)) {
      while (ids.has("n" + next)) next++;
      copy.id = "n" + next;
    }
    ids.add(copy.id);
    return copy;
  });
}

/**
 * @brief Prüft einen Plan. Die Summe ist getrennt, damit die Oberfläche beim Tippen nur diese meldet.
 * @return {sum, problems: [Text], sumProblem: Text, ok}
 */
export function checkPlan(blocks) {
  const problems = [],
    names = new Set();
  if (!blocks.length) problems.push("Der Plan braucht mindestens einen Baustein.");
  if (blocks.length > MAX_BLOCKS) problems.push("Höchstens " + MAX_BLOCKS + " Bausteine.");
  for (const block of blocks) {
    const name = text(block.name);
    if (!name || name.length > MAX_TEXT)
      problems.push("Jeder Baustein braucht einen Namen (1 bis " + MAX_TEXT + " Zeichen).");
    else if (names.has(name.toLowerCase())) problems.push("Der Baustein „" + name + "“ steht doppelt im Plan.");
    names.add(name.toLowerCase());
    if (!Number.isInteger(block.target) || block.target < 0 || block.target > FULL)
      problems.push("Das Ziel von „" + (name || "ohne Namen") + "“ muss zwischen 0 und 100 % liegen.");
    for (const field of ["klass", "product", "wkn", "isin"])
      if (text(block[field]).length > MAX_TEXT) problems.push("Ein Textfeld bei „" + name + "“ ist zu lang.");
  }
  const sum = blocks.reduce((total, b) => total + (Number.isInteger(b.target) ? b.target : 0), 0),
    gap = sum - FULL;
  const sumProblem =
    gap === 0
      ? ""
      : "Die Ziele ergeben " +
        percentText(sum) +
        ". Genau 100 % sind nötig, " +
        (gap < 0 ? "es fehlen " : "es sind ") +
        percentText(Math.abs(gap)) +
        (gap < 0 ? "." : " zu viel.");
  return { sum, problems, sumProblem, ok: !problems.length && !sumProblem };
}

// Je Position höchstens ein Baustein. Namen nur ohne konkurrierende Kennung verwenden.
function currentBeta(work, rows, sheet) {
  const from = work.holdingsFrom?.Beta;
  const positions = (work.positions || []).filter((p) => p.portfolio === "Beta" && !p.whole);
  if (!positions.length || (sheet && (!from?.source || from.source === "Arbeitsmappe"))) return null;
  return { ...matchBeta(positions, rows), date: from?.date || "" };
}

function matchBeta(positions, rows) {
  const ambiguous = [];
  const norm = (v) => text(v).toUpperCase();
  const totals = new Map();
  let unmapped = 0;
  for (const p of positions) {
    const isin = norm(p.isin),
      wkn = norm(p.wkn),
      name = norm(p.name);
    let matches = isin ? rows.filter((b) => norm(b.isin) === isin) : [];
    if (matches.length === 1 && wkn && norm(matches[0].wkn) && norm(matches[0].wkn) !== wkn) {
      ambiguous.push(isin);
      unmapped += p.value;
      continue;
    }
    if (!matches.length && wkn) matches = rows.filter((b) => norm(b.wkn) === wkn && (!isin || !norm(b.isin)));
    if (!matches.length && name)
      matches = rows.filter((b) => !norm(b.isin) && !norm(b.wkn) && [norm(b.name), norm(b.product)].includes(name));
    if (matches.length !== 1) {
      if (
        matches.length > 1 ||
        (isin && wkn && rows.some((b) => norm(b.wkn) === wkn && norm(b.isin) && norm(b.isin) !== isin))
      )
        ambiguous.push(isin || wkn || name);
      unmapped += p.value;
      continue;
    }
    const b = matches[0];
    totals.set(b, (totals.get(b) ?? 0) + p.value);
  }
  return { totals, unmapped, ambiguous };
}

/** Bausteine ohne Wertpapierkennung, die Bargeld meinen (Reserve, Tagesgeld, Geldmarkt). */
const CASH_WORDS = /tagesgeld|cash|reserve|geldmarkt|liquidit|bargeld/i;
/** Mit Wertpapierkennung zählt nur, was in Name oder Klasse selbst Bargeld heißt; ein Geldmarkt-ETF bleibt Wertpapier. */
const RESERVE_WORDS = /tagesgeld|cash|reserve|bargeld/i;
/** Eine Reserve in fremder Währung (USD-Reserve) ist nie der Platz für ein Euro-Tagesgeld. */
const FOREIGN = /\b(?:usd|us|chf|gbp|jpy|dollar|franken|pfund|yen)\b|[$£¥]/i;

/**
 * Bausteine, die das Tagesgeld aufnehmen können. Zuerst die ohne Wertpapierkennung. Gibt es keinen, dann die
 * Euro-Reserve mit Kennung: In Philipps Mappe steht „Broker-Cash + externes Cash + Anleihen-ETF“ in einer Zeile,
 * die ISIN gehört dort nur dem ETF (27.12.2026: die Reserve stand auf null).
 */
function cashBlocksOf(rows) {
  const words = (b, fields) => fields.map((f) => text(b[f])).join(" "),
    euro = rows.filter((b) => !FOREIGN.test(words(b, ["name", "klass"]))),
    bare = euro.filter((b) => !text(b.isin) && !text(b.wkn) && CASH_WORDS.test(words(b, ["name", "product", "klass"])));
  return bare.length ? bare : euro.filter((b) => RESERVE_WORDS.test(words(b, ["name", "klass"])));
}

/** Depots, denen ein Konto zugewiesen werden kann (Einstellungen › Depot, Philipp 21.12.2026). */
export const ACCOUNT_DEPOTS = ["Alpha", "Beta"];

const labelOf = (work, account) => text((work.accountLabels || {})[account.iban]);
const accountName = (work, account) =>
  (labelOf(work, account) || text(account.bank) || "Konto") + " …" + account.iban.slice(-4);

/**
 * Jüngster von Hand eingetragener oder beim Import gemerkter Kontostand (Bankabruf, Trade Republic, Kopfzeile der
 * CSV; wie im Vermögen, ohne Originale neu zu lesen). Bei gleichem Tag gilt der von Hand eingetragene Stand, deshalb
 * steht er hinten.
 */
function accountBalance(work, iban) {
  const points = [
    ...(work.bankImports || [])
      .map((f) => ({ account: f.account, b: f.balance || f.headBalance }))
      .filter(({ account, b }) => account === iban && b?.date && Number.isSafeInteger(b.cents))
      .map(({ b }) => ({ cents: b.cents, date: b.date })),
    ...(Array.isArray(work.wealth?.items) ? work.wealth.items : [])
      .filter((i) => i.account === iban && Number.isSafeInteger(i.cents))
      .map((i) => ({ cents: i.cents, date: text(i.asOf) }))
  ].sort((a, b) => a.date.localeCompare(b.date));
  const last = points.at(-1);
  return { cents: last?.cents ?? null, date: last?.date ?? "" };
}

/**
 * Vorbelegung, solange nichts zugewiesen wurde: genau ein Konto mit „Tagesgeld“ in eigener Bezeichnung oder Bankname,
 * sonst genau ein DKB-Konto der Art „Sparen“ gehört zu Beta. Mehrere mögliche Konten: nichts raten.
 */
function guessedCash(work, accounts) {
  let found = accounts.filter((a) => /tagesgeld/i.test(labelOf(work, a) + " " + text(a.bank)));
  if (!found.length) found = accounts.filter((a) => /\bdkb\b/i.test(text(a.bank)) && a.role === "Sparen");
  return found.length === 1 ? found[0] : null;
}

/**
 * @brief Alle Konten mit ihrem Depot. Gespeichert in work.depotAccounts ({IBAN: Depot}); ohne Zuweisung gilt die
 * Vorbelegung (guessed: true), bis in den Einstellungen einmal etwas geändert wird.
 * @return [{iban, name, depot: ""|Depot, guessed, cents, date}]
 */
export function depotAccounts(work) {
  const byId = new Map();
  for (const a of work.bankAccounts || [])
    if (typeof a?.iban === "string" && a.iban && !byId.has(a.iban)) byId.set(a.iban, a);
  const accounts = [...byId.values()];
  const saved = work.depotAccounts && typeof work.depotAccounts === "object" ? work.depotAccounts : null,
    guess = saved ? null : guessedCash(work, accounts);
  return accounts.map((a) => {
    const depot = saved ? (ACCOUNT_DEPOTS.includes(saved[a.iban]) ? saved[a.iban] : "") : a === guess ? "Beta" : "";
    return { iban: a.iban, name: accountName(work, a), depot, guessed: a === guess, ...accountBalance(work, a.iban) };
  });
}

/**
 * @brief Weist ein Konto einem Depot zu oder nimmt es heraus (depot ""). Die Vorbelegung wird dabei übernommen.
 * @throws bei unbekanntem Konto oder Depot
 */
export function setDepotAccount(work, iban, depot) {
  const list = depotAccounts(work);
  if (!list.some((a) => a.iban === iban)) throw new Error("Dieses Konto gibt es in der Akte nicht.");
  if (depot && !ACCOUNT_DEPOTS.includes(depot))
    throw new Error("Konten lassen sich nur " + ACCOUNT_DEPOTS.join(" oder ") + " zuweisen.");
  const next = Object.fromEntries(list.filter((a) => a.depot).map((a) => [a.iban, a.depot]));
  if (depot) next[iban] = depot;
  else delete next[iban];
  work.depotAccounts = next;
  return true;
}

/**
 * @brief Bargeld eines Depots aus den zugewiesenen Konten (Philipp, 21.12.2026: das DKB-Tagesgeld gehört zu Beta).
 * @return {name, cents, date, missing: [Kontoname], guessed} oder null ohne zugewiesenes Konto; cents ist die Summe
 *   der bekannten Stände (null, wenn keiner bekannt ist), date der älteste davon
 */
export function depotCash(work, depot) {
  const list = depotAccounts(work).filter((a) => a.depot === depot);
  if (!list.length) return null;
  const known = list.filter((a) => a.cents !== null);
  return {
    name: list.map((a) => a.name).join(", "),
    cents: known.length ? known.reduce((sum, a) => sum + a.cents, 0) : null,
    date: known.map((a) => a.date).sort()[0] || "",
    missing: list.filter((a) => a.cents === null).map((a) => a.name),
    guessed: list.every((a) => a.guessed)
  };
}

/**
 * @brief Der geltende Plan mit allen Rechenwerten: eigener Plan, sonst der aus der Mappe.
 * @param draft ungespeicherte Bausteine, für die Vorschau beim Bearbeiten
 * @return {source: "eigen"|"mappe"|"leer", base, baseFrom: "aktuell"|"mappe"|"", cash, blocks, total, classes,
 *   unmapped, expected, sheetDiffers, differences, history}; base ist mit neuerem Bestand dessen Gesamtwert samt
 *   Tagesgeld (Soll = Ziel × base), sonst die Beta-Basis der Mappe
 */
export function effectivePlan(work, draft = null) {
  const sheet = sheetPlan(work),
    own = work.targetPlan,
    stored = draft ?? (Array.isArray(own?.blocks) ? own.blocks : null),
    source = stored ? "eigen" : sheet ? "mappe" : "leer",
    byRef = new Map((sheet?.lines || []).map((l) => [l.ref, l])),
    rows = stored ?? sheet?.lines ?? [],
    current = currentBeta(work, rows, sheet),
    cash = depotCash(work, "Beta"),
    cashKnown = cash !== null && cash.cents !== null,
    cashRows = cashBlocksOf(rows),
    reserveRows = cashRows.filter((b) => /cash|reserve/i.test(text(b.name))),
    // Mehrere Bargeld-Bausteine: die „Cash-Reserve“ geht vor (Philipp: das Tagesgeld bildet die Euro-Cash-Reserve).
    cashRow = cashRows.length === 1 ? cashRows[0] : reserveRows.length === 1 ? reserveRows[0] : null;
  const matching =
    current ??
    matchBeta(
      (work.positions || []).filter((p) => p.portfolio === "Beta" && !p.whole),
      rows
    );
  const heldIn = (raw) => (text(raw.isin) || text(raw.wkn) ? (matching.totals.get(raw) ?? 0) : 0);
  const used = new Set();
  let sheetCash = null, // Wert der Mappe für den Bargeld-Baustein, wenn das Tagesgeld ihn ersetzt
    security = 0; // Wertpapier im Bargeld-Baustein (Anleihen-ETF der Euro-Reserve), zählt zum Tagesgeld dazu
  // Ohne aktuelle Position gilt der Mappenwert nur, wo es keine geben kann: ohne Kennung oder in der Reserve.
  const sheetOnly = (b) => (!text(b.isin) && !text(b.wkn)) || b === cashRow;
  const blocks = rows.map((raw) => {
    const block = keep(raw),
      line = raw.id?.startsWith("s:") ? byRef.get(raw.id.slice(2)) : null;
    if (line) used.add(line.ref);
    let actual = current
      ? (current.totals.get(raw) ?? (sheetOnly(raw) ? (line?.actual ?? 0) : 0))
      : line
        ? line.actual
        : heldIn(raw);
    if (raw === cashRow && cashKnown) {
      sheetCash = line ? line.actual : null;
      security = heldIn(raw);
      actual = cash.cents + security;
    }
    return { ...block, linked: Boolean(line), actual, ret: line?.ret ?? null };
  });
  // Das Soll folgt dem aktuellen Gesamtwert von Beta mit Tagesgeld (Philipp, 21.12.2026), nicht der alten Mappe.
  // Ohne neueren Bestand ist die Mappe selbst der aktuelle Stand; ein bekanntes Tagesgeld ersetzt dort ihren Wert.
  const looseCash = cashKnown && !cashRow ? cash.cents : 0;
  let base = sheet?.base ?? null;
  if (current) base = blocks.reduce((sum, b) => sum + b.actual, current.unmapped + looseCash);
  else if (base !== null && sheetCash !== null) base += cash.cents + security - sheetCash;
  const actualBase = base;
  for (const b of blocks) {
    b.soll = base === null ? null : Math.round((b.target * base) / FULL);
    b.share = base > 0 ? b.actual / base : null;
    b.gap = b.soll === null ? null : Math.max(0, b.soll - b.actual);
    b.over = b.soll === null ? null : Math.max(0, b.actual - b.soll);
  }
  const total = blocks.reduce((s, b) => s + b.target, 0),
    classes = [];
  for (const b of blocks) {
    const name = b.klass || "Ohne Klasse";
    let entry = classes.find((c) => c.name === name);
    if (!entry) classes.push((entry = { name, target: 0, actual: 0, soll: 0, targetReturn: 0, actualReturn: 0 }));
    entry.target += b.target;
    entry.actual += b.actual;
    entry.soll += b.soll ?? 0;
    entry.targetReturn += (b.target / FULL) * (b.ret ?? 0);
    entry.actualReturn += (b.share ?? 0) * (b.ret ?? 0);
  }
  let unmapped = current?.unmapped ?? null;
  if (sheet && !current) {
    const orphaned = sheet.lines.filter((l) => !used.has(l.ref)).reduce((s, l) => s + l.actual, 0),
      claimed = blocks.filter((b) => !b.linked).reduce((s, b) => s + b.actual, 0);
    unmapped = Math.max(0, sheet.unmapped + orphaned - claimed);
  }
  const conflicts = matching.ambiguous.map((id) => "Zuordnung prüfen, Kennung nicht eindeutig: " + id);
  const differences = [];
  if (!draft && stored && own.sheetSig && sheet && signature(sheet.lines) !== own.sheetSig) {
    const mine = new Map(stored.filter((b) => b.id?.startsWith("s:")).map((b) => [b.id.slice(2), b]));
    for (const line of sheet.lines) {
      const block = mine.get(line.ref);
      if (!block)
        differences.push(
          line.name + ": Die Mappe nennt " + percentText(line.target) + ", dein Plan hat den Baustein nicht."
        );
      else if (block.target !== line.target)
        differences.push(
          line.name + ": Die Mappe nennt " + percentText(line.target) + ", dein Plan " + percentText(block.target) + "."
        );
    }
  }
  return {
    source,
    base,
    actualBase,
    actualDate: current?.date || "",
    baseFrom: base === null ? "" : current ? "aktuell" : "mappe",
    // Tagesgeld für die Anzeige: Konto, Stand und Baustein (leer: ohne Baustein, zählt nur zur Basis), dazu der Wert
    // des Wertpapiers im selben Baustein (security).
    // Mehrere Bargeld-Bausteine: welcher gemeint ist, bleibt offen (cashBlocks für den Hinweis).
    cash: cash && {
      name: cash.name,
      cents: cash.cents,
      date: cash.date,
      block: cashKnown ? cashRow?.name || "" : "",
      security,
      missing: cash.missing,
      guessed: cash.guessed
    },
    cashBlocks: cashRows.map((b) => text(b.name)),
    sheetRemainder: Boolean(
      current &&
      rows.some(
        (b) =>
          sheetOnly(b) && !(b === cashRow && cashKnown) && !current.totals.has(b) && byRef.get(b.id?.slice(2))?.actual
      )
    ),
    blocks,
    total,
    classes,
    unmapped,
    expected: {
      target: classes.reduce((s, c) => s + c.targetReturn, 0),
      actual: classes.reduce((s, c) => s + c.actualReturn, 0),
      complete: blocks.length > 0 && blocks.every((b) => b.ret !== null)
    },
    conflicts,
    sheetDiffers: differences.length > 0,
    differences,
    hasSheet: Boolean(sheet),
    changedAt: !draft && stored ? own.changedAt || "" : "",
    history: (own?.history || []).map((h) => ({ at: h.at, reason: h.reason || "", blocks: h.blocks }))
  };
}

/** Bausteine aus Mappe und eigenem Plan, Quelle für Auswahllisten beim Bearbeiten. */
const knownBlocks = (work) => [
  ...(sheetPlan(work)?.lines || []),
  ...(Array.isArray(work.targetPlan?.blocks) ? work.targetPlan.blocks : [])
];

/**
 * @brief Klassen zur Auswahl beim Bearbeiten: aus der Mappe, dem eigenen Plan und dem Entwurf.
 * Ohne Doppel (Groß-/Kleinschreibung egal, die erste Schreibweise bleibt) und alphabetisch.
 * @param draft ungespeicherte Bausteine, damit eine eben getippte Klasse auch in den anderen Zeilen steht
 */
export function classChoices(work, draft = []) {
  const names = new Map();
  for (const block of [...knownBlocks(work), ...draft]) {
    const name = text(block?.klass).slice(0, MAX_TEXT);
    if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b, "de"));
}

/**
 * @brief Produkte zur Auswahl beim Bearbeiten: die Beta-Positionen der Akte, je WKN einmal.
 * Die ISIN kommt von der Position oder, falls sie keine hat, aus einem Baustein mit derselben WKN.
 * @param positions Positionen wie aus investmentPositions(work, "Beta"): {name, code, isin?}
 * @return [{key, label, product, wkn, isin}]
 */
export function productChoices(work, positions) {
  const isinOf = new Map();
  for (const block of knownBlocks(work))
    if (text(block.wkn) && text(block.isin) && !isinOf.has(text(block.wkn)))
      isinOf.set(text(block.wkn), text(block.isin));
  const seen = new Set(),
    out = [];
  for (const position of Array.isArray(positions) ? positions : []) {
    const product = text(position?.name).slice(0, MAX_TEXT),
      wkn = text(position?.code ?? position?.wkn).slice(0, MAX_TEXT),
      key = wkn || product.toLowerCase();
    if (!product || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key: "p:" + key,
      label: wkn ? product + " · " + wkn : product,
      product,
      wkn,
      isin: (text(position.isin) || isinOf.get(wkn) || "").slice(0, MAX_TEXT)
    });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label, "de"));
}

const same = (a, b) => JSON.stringify(a.map(keep)) === JSON.stringify(b.map(keep));

/**
 * @brief Kurzer Fingerabdruck eines Plans (Bausteine, Reihenfolge und Ziele), etwa „p3f2a91c0“. Das Handy schickt ihn
 * mit seiner Änderung zurück; passt er nicht mehr, hat sich der Plan am PC inzwischen geändert. Verrät keine Kennungen.
 */
export function planSignature(blocks) {
  const source = JSON.stringify((Array.isArray(blocks) ? blocks : []).map((b) => [b?.id, b?.name, b?.target]));
  let hash = 0x811c9dc5; // FNV-1a, 32 Bit
  for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 0x01000193) >>> 0;
  return "p" + hash.toString(16).padStart(8, "0");
}

/** Der eigene Plan der Akte, bei Bedarf angelegt (work.targetPlan ist leer, solange nichts geändert wurde). */
function ownPlan(work) {
  const own = (work.targetPlan ??= {});
  own.version ??= 1;
  own.blocks ??= null;
  own.history ??= [];
  return own;
}

/** Legt den bisherigen Stand in den Verlauf, die jüngste Änderung zuerst. */
function remember(own, before, reason, now) {
  own.history = [{ at: now, reason, blocks: before.map(keep) }, ...(own.history || [])].slice(0, HISTORY);
}
const cleanReason = (reason) => text(reason).slice(0, MAX_REASON);

/**
 * @brief Übernimmt einen Plan nach derselben Prüfung wie bei der Eingabe von Hand. Wirft bei Fehlern.
 * @param blocks vollständige Bausteinliste
 */
export function savePlan(work, blocks, reason = "", now = new Date().toISOString()) {
  const clean = normalizeBlocks(blocks),
    check = checkPlan(clean);
  if (!check.ok) throw new Error(check.problems[0] || check.sumProblem);
  const before = effectivePlan(work);
  if (same(before.blocks, clean)) throw new Error("Daran ändert sich nichts.");
  const sheet = sheetPlan(work),
    own = ownPlan(work);
  remember(own, before.blocks, cleanReason(reason), now);
  own.blocks = clean;
  own.sheetSig = sheet ? signature(sheet.lines) : "";
  own.changedAt = now;
}

/** @brief Holt einen früheren Stand aus dem Verlauf zurück. Der jetzige geht dabei selbst in den Verlauf. */
export function restoreHistory(work, index, now = new Date().toISOString()) {
  const entry = work.targetPlan?.history?.[index];
  if (!entry) throw new Error("Diesen Stand gibt es nicht mehr.");
  savePlan(
    work,
    entry.blocks,
    "Früheren Stand vom " + new Date(entry.at).toLocaleDateString("de-DE") + " wiederhergestellt",
    now
  );
}

/** @brief Wirft die eigenen Änderungen ab: es gilt wieder der Plan der Mappe. Der eigene Stand bleibt im Verlauf. */
export function resetToSheet(work, now = new Date().toISOString()) {
  const before = effectivePlan(work);
  if (!before.hasSheet) throw new Error("In dieser Akte gibt es keinen Plan aus der Mappe.");
  if (before.source !== "eigen") throw new Error("Der Plan entspricht schon der Mappe.");
  const own = ownPlan(work);
  remember(own, before.blocks, "Werte aus der Mappe wiederhergestellt", now);
  own.blocks = null;
  own.sheetSig = "";
}

/**
 * @brief Baut aus einem Chat-Vorschlag den neuen Plan, ohne etwas zu speichern.
 * @param spec {rows: [{id?, name?, target?, klass?, product?, wkn?, isin?}], complete, remove: [Kennung]}
 *  Mit complete ist die Liste der ganze Plan, sonst ändern die Zeilen nur die genannten Bausteine.
 */
export function proposePlan(current, spec) {
  const known = new Map(current.map((b) => [b.id, b]));
  const pick = (row) => {
    const base = row.id ? known.get(row.id) : null;
    if (row.id && !base) throw new Error("Baustein nicht gefunden.");
    return { ...(base ?? { id: "", name: "", product: "", wkn: "", isin: "", klass: "", target: 0 }), ...row };
  };
  const touched = spec.rows.map((row) => {
    const defined = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== undefined));
    return pick(defined);
  });
  if (spec.complete) {
    const ids = new Set(touched.map((b) => b.id).filter(Boolean));
    if (spec.remove.length) throw new Error("Bei der vollständigen Liste entfällt, was nicht genannt ist.");
    return { blocks: touched, dropped: current.filter((b) => !ids.has(b.id)) };
  }
  const changed = new Map(touched.filter((b) => b.id).map((b) => [b.id, b])),
    gone = new Set(spec.remove);
  for (const id of gone) if (!known.has(id)) throw new Error("Baustein nicht gefunden.");
  return {
    blocks: [
      ...current.filter((b) => !gone.has(b.id)).map((b) => changed.get(b.id) ?? b),
      ...touched.filter((b) => !b.id)
    ],
    dropped: current.filter((b) => gone.has(b.id))
  };
}

/** @brief Beschreibt die Änderung alt → neu in Worten, aus der Akte formuliert und nicht vom Modell. */
export function describeChange(before, after) {
  const old = new Map(before.map((b) => [b.id, b])),
    now = new Set(after.map((b) => b.id));
  const lines = [];
  for (const b of after) {
    const was = old.get(b.id);
    if (!was) {
      const what = [b.product, b.isin && "ISIN " + b.isin, b.wkn && "WKN " + b.wkn].filter(Boolean).join(", ");
      lines.push("neu „" + b.name + "“ " + percentText(b.target) + (what ? " (" + what + ")" : ""));
    } else {
      const parts = [];
      if (was.name !== b.name) parts.push("heißt künftig „" + b.name + "“");
      if (was.target !== b.target) parts.push(percentText(was.target) + " → " + percentText(b.target));
      if ((was.product || "") !== (b.product || ""))
        parts.push("Produkt „" + (was.product || "leer") + "“ → „" + (b.product || "leer") + "“");
      for (const [key, label] of [
        ["isin", "ISIN"],
        ["wkn", "WKN"]
      ])
        if ((was[key] || "") !== (b[key] || ""))
          parts.push(label + " " + (was[key] || "leer") + " → " + (b[key] || "leer"));
      if (was.klass !== b.klass) parts.push("Klasse „" + was.klass + "“ → „" + b.klass + "“");
      if (parts.length) lines.push("„" + was.name + "“ " + parts.join(", "));
    }
  }
  for (const b of before) if (!now.has(b.id)) lines.push("„" + b.name + "“ (" + percentText(b.target) + ") entfällt");
  return lines;
}
