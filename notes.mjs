/** @file notes.mjs
 * @brief Meldungen, Hinweise und laufende Arbeit überall gleich: farbiger Kasten mit Symbol statt loser Sätze.
 *
 * Philipp, 30.12.2026: „anstatt fortschrittsbalken … steht da nur ein satz“, „Ich will nicht da überall so komischer
 * text in der gegend rumsteht … Infos eher in kästen die farblich gehighlighted sind“.
 * Arten: busy (läuft, bewegter Balken), ok (erledigt), info (Hinweis), warn (Achtung), bad (Fehler).
 */
import { tag } from "./dom.mjs";

const DONE =
  /^(automatisch verschlüsselt gespeichert|keine offenen änderungen|gespeichert|geprüft|übernommen|erledigt|fertig|verbunden|angemeldet|kopiert|gelöscht|entfernt|geschlossen|wiederhergestellt|zurückgenommen|bestanden)\b/i;
const CARE = /^(achtung|es gibt ungesicherte)\b/i;
// Meldung → Text, für den die Art ausdrücklich genannt wurde. Eine spätere Meldung ohne Angabe erbt sie nicht.
const given = new WeakMap();
// Meldung → letztes Ergebnis, auch wenn dazwischen „läuft …“ stand.
const last = new WeakMap();

/** @brief Art einer Meldung ohne Angabe: „…“ am Ende heißt, es läuft noch etwas. */
export function toneOf(text, bad = false) {
  const line = String(text || "").trim();
  if (!line) return "";
  if (bad) return "bad";
  if (line.endsWith("…")) return "busy";
  return DONE.test(line) ? "ok" : CARE.test(line) ? "warn" : "info";
}

function paint(node, tone) {
  if (!node.dataset) return; // Testattrappen ohne DOM
  if (tone) node.dataset.tone = tone;
  else delete node.dataset.tone;
}

/** Dieselbe Meldung noch einmal: kurz aufleuchten, sonst sähe der Klick wirkungslos aus. */
function flash(node) {
  if (!node.classList?.add) return;
  node.classList.remove("again");
  void node.offsetWidth; // startet die Bewegung neu
  node.classList.add("again");
  setTimeout(() => node.classList.remove("again"), 900)?.unref?.();
}

/**
 * @brief Schreibt eine Meldung und legt ihre Art fest; leerer Text blendet den Kasten aus.
 * @param extra weitere Elemente dahinter, etwa ein Knopf „Rückgängig“
 */
export function tell(node, text, tone = toneOf(text), ...extra) {
  if (text && tone !== "busy") {
    if (last.get(node) === text) flash(node);
    last.set(node, text);
  }
  node.replaceChildren?.();
  node.textContent = text;
  if (extra.length) node.append(...extra);
  given.set(node, node.textContent);
  paint(node, text ? tone : "");
}

/** @brief Zeigt bei laufender Arbeit den echten Anteil (erledigt von gesamt) statt des nur bewegten Balkens. */
export function showShare(node, done, total) {
  if (!node.style?.setProperty || !node.dataset) return;
  if (total > 0 && node.dataset.tone === "busy") {
    node.style.setProperty("--share", Math.round((done / total) * 100) + "%");
    node.dataset.share = "1";
  } else delete node.dataset.share;
}

/**
 * @brief Neue Zeile in einem Ablaufprotokoll (Bankabruf). Nur die letzte Zeile kann noch laufen, die davor ist erledigt.
 * @param tone "bad" oder "warn", ohne Angabe nach dem Text
 */
export function logLine(list, text, tone = toneOf(text)) {
  const line = tag("li"),
    before = list.lastElementChild;
  if (before?.dataset?.tone === "busy") before.dataset.tone = "ok";
  tell(line, text, tone);
  list.append(line);
  line.scrollIntoView?.({ block: "nearest" });
  return line;
}

/** @brief Hinweiskasten; Teile sind Texte (eigener Absatz) oder fertige Elemente. */
export function noteBox(tone, ...parts) {
  const box = tag("div", null, "note");
  paint(box, tone);
  box.append(...parts.filter(Boolean).map((part) => (typeof part === "string" ? tag("p", part) : part)));
  return box;
}

/** @brief Kurze Angaben als Reihe von Marken statt als Satz; items sind [Text, Art] mit Art wie bei tell oder leer. */
export function factList(...items) {
  const list = tag("ul", null, "facts");
  for (const [text, tone] of items.filter(Boolean)) {
    const fact = tag("li", text, "fact");
    paint(fact, tone);
    list.append(fact);
  }
  return list;
}

/** Laufzeit als m:ss. */
const clockText = (since) => {
  const seconds = Math.max(0, Math.round((Date.now() - since) / 1000));
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
};

/**
 * @brief Große Anzeige für Arbeit, die länger dauert: Sanduhr, bewegter Balken, Uhr und auf Wunsch die Schritte.
 * Der Balken bewegt sich nur, er behauptet keinen Fortschritt: Wie weit die KI ist, weiß die App nicht.
 * @param since Beginn in ms; bleibt gleich, wenn die Ansicht neu gezeichnet wird
 * @param steps Schritte in Worten, step ist der laufende (ab 0)
 */
export function workBox({ title, detail = "", steps = [], step = 0, since = Date.now() }) {
  const box = tag("div", null, "work-box"),
    head = tag("div", null, "work-head"),
    time = tag("span", clockText(since), "work-time"),
    sand = tag("span", null, "hourglass"),
    bar = tag("div", null, "work-bar");
  box.setAttribute("role", "status");
  for (const quiet of [time, sand, bar]) quiet.setAttribute("aria-hidden", "true"); // sonst liest es jede Sekunde vor
  bar.append(tag("i"));
  head.append(sand, tag("b", title), time);
  box.append(head, bar);
  if (steps.length) {
    const list = tag("ol", null, "work-steps");
    list.append(
      ...steps.map((text, i) => {
        const item = tag("li", text, i < step ? "done" : i === step ? "now" : "");
        if (i === step) item.setAttribute("aria-current", "step");
        return item;
      })
    );
    box.append(list);
  }
  if (detail) box.append(tag("p", detail));
  let shown = false;
  const clock = setInterval(() => {
    if (box.isConnected) shown = true;
    else if (shown) return clearInterval(clock); // entfernt: Uhr anhalten
    time.textContent = clockText(since);
  }, 1000);
  clock.unref?.();
  return box;
}

/** @brief Feste Meldezeilen der Seite (p mit role="status") bekommen ihre Art, sobald sich der Text ändert. */
export function wireNotes(root = globalThis.document) {
  const lines = [...(root?.querySelectorAll?.('p[role="status"]:not([data-plain])') || [])];
  const check = (node) => {
    if (given.get(node) === node.textContent && node.textContent) return;
    given.delete(node);
    paint(node, toneOf(node.textContent, node.classList.contains("bad")));
  };
  lines.forEach(check);
  if (!globalThis.MutationObserver || !lines.length) return;
  const watch = new MutationObserver((changes) => {
    for (const node of new Set(changes.map((c) => lines.find((line) => line.contains(c.target)))))
      if (node) check(node);
  });
  for (const line of lines)
    watch.observe(line, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class"]
    });
}
