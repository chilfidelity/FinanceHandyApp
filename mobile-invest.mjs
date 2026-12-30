/** @file mobile-invest.mjs
 * @brief Handy-App, Investment: vier Unterreiter statt einer langen Seite (Philipp, 08.12.2026: „smartes Menü, nicht
 * überladen, nicht so viel runterscrollen“). Depot mit Wertverlauf, Markt (Marktlage und Markt-Agent), Watchlist mit
 * eigenem Score und Zielplan gegen Ist mit „Ziele ändern“. Je Reiter kurze Karten, Erklärungen hinter „i“, Details
 * zum Aufklappen. Alle Inhalte als Text; Grafiken sind versteckt, weil die Werte daneben als Text stehen.
 *
 * Die Daten kommen geprüft aus handy-phone.mjs (investmentOf) und handy-invest-view.mjs (investViewsOf). Geändert wird
 * nur der Zielplan, mit derselben Prüfung wie am PC; die Änderung geht über den Abgleich an den PC (engine.changePlan).
 * Ohne PC (22.12.2026, handy-market.mjs): Markt-Agent und Score laufen mit Philipps eigenem API-Schlüssel, nur auf Klick
 * nach der Kostenobergrenze; der Bericht geht an den PC (engine.addMarket). Krypto-Kurse sind nur Anzeige.
 * Keine Anlageberatung: Score und Zielplan sind Philipps eigene Einordnung und Planung, der Markt-Agent beschreibt nur.
 */
import { tag, action } from "./dom.mjs";
import { noteBox, workBox } from "./notes.mjs";
import { euros } from "./assistant.mjs";
import { investmentOf, wealthOf } from "./handy-phone.mjs";
import { KINDS } from "./security-names.mjs";

/** Anlageform und Währung als kleine farbige Marken hinter dem Namen (Farbe je Art fest, nicht nach Rang). */
function securityTags(p) {
  if (!p.kind && !p.currency) return [];
  const box = tag("span", null, "sec-tags");
  if (p.kind) box.append(tag("span", p.kind, "sec-tag kind-" + KINDS.indexOf(p.kind)));
  if (p.currency) box.append(tag("span", p.currency, "sec-tag cur-" + (p.currency === "EUR" ? "eur" : "other")));
  return [box];
}
import {
  LEVELS,
  MAX_REASON,
  PARTS,
  STATUS,
  investViewsOf,
  percentInput,
  planChange,
  scoreFits,
  seriesChange
} from "./handy-invest-view.mjs";
import {
  coinPrices,
  dollars,
  liveCrypto,
  marketCeiling,
  marketRequest,
  newestAgent,
  newestScore,
  runMarket
} from "./handy-market.mjs";
import { FULL, percentText } from "./target-plan.mjs";
import { dateTimeText, monthText as sharedMonth, isoInText } from "./display-names.mjs";

/** Unterreiter: Kennung und Beschriftung. */
export const SEGMENTS = { depot: "Depot", market: "Markt", watch: "Watchlist", plan: "Zielplan" };
const TOP = 5, // so viele Positionen stehen offen da, der Rest hinter „Alle … Positionen“
  SVG = "http://www.w3.org/2000/svg";
const INFO = {
  depot:
    "Wert je Depot mit Verlauf aus den Depotständen am PC (Krypto aus CoinTracking). Die Linie zeigt die Entwicklung " +
    "vom ersten bis zum letzten Stand; Einzahlungen zählen darin mit. Nur lesen.",
  market:
    "Marktlage: Markt-Ampel aus der Arbeitsmappe und der Trend der Liquidität, nur eine Beschreibung der Linien. " +
    "Markt-Agent: Meldungen und Risiken zu deinen Positionen mit Quellen. Er ist kein Anlageberater und sagt nicht " +
    "kaufen, behalten oder verkaufen. Vom Handy läuft er mit deinem API-Schlüssel und sucht im Web. Hinaus gehen nur " +
    "die Namen der Positionen, keine Beträge. Der Bericht geht beim nächsten Abgleich an den PC.",
  watch:
    "Dein eigener Score 0 bis 10: Gewinnstetigkeit bis 4, Wachstum bis 3, KGV bis 3. Höchster Score zuerst. Er ordnet " +
    "nur nach deinen Kriterien und ist keine Kauf- oder Verkaufsempfehlung. Er gilt nur für Aktien, nicht für ETF, " +
    "Anleihe & Co. „Score berechnen“ lässt deine KI Zahlen mit Quelle suchen; übernehmen kannst du den Vorschlag am PC.",
  plan:
    "Dein Zielplan für Beta gegen den Ist-Stand. Der Balken ist der Ist-Anteil, der Strich dein Ziel. „fehlt“ und " +
    "„über Ziel“ sind reine Rechnung mit deinem Plan, keine Empfehlung. Neue Ziele gehen beim nächsten Abgleich an " +
    "den PC und werden dort wie von Hand geprüft (Summe genau 100 %)."
};

const percent = (share, digits = 1) =>
  share.toLocaleString("de-DE", { style: "percent", maximumFractionDigits: digits });
const signedPercent = (share) => (share > 0 ? "+" : share < 0 ? "-" : "") + percent(Math.abs(share));
const signed = (cents) => (cents > 0 ? "+" : cents < 0 ? "-" : "") + euros(Math.abs(cents));
const tone = (value) => (value > 0 ? "plus" : value < 0 ? "minus" : "");
const dayText = (date, short = false) =>
  /^\d{4}-\d\d-\d\d/.test(date || "")
    ? `${date.slice(8, 10)}.${date.slice(5, 7)}.` + (short ? "" : date.slice(0, 4))
    : "";
// Zeitpunkte, Monate und Daten in Quellen wie am PC (display-names.mjs): TT.MM.JJJJ, HH:MM und „Jan 2026“.
const stampText = dateTimeText;
const monthText = (value) => (/^\d{4}-\d\d/.test(String(value || "")) ? sharedMonth(value) : "");

/** Kopfzeile einer Karte mit „i“-Knopf; der Text klappt darunter auf. */
function head(title, info, id) {
  const row = tag("div", null, "card-head"),
    button = tag("button", "i", "info-button"),
    box = tag("div", null, "info-text");
  button.type = "button";
  button.setAttribute("aria-label", "Erklärung: " + title);
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-controls", id);
  box.id = id;
  box.hidden = true;
  box.append(tag("p", info));
  button.onclick = () => {
    box.hidden = !box.hidden;
    button.setAttribute("aria-expanded", String(!box.hidden));
  };
  row.append(tag("h2", title), button);
  return [row, box];
}

/** Kleine Linie über den Wertverlauf, versteckt: die Veränderung steht daneben als Text. */
function sparkline(points) {
  const svg = document.createElementNS(SVG, "svg"),
    width = 300,
    height = 64,
    values = points.map((p) => p.cents),
    min = Math.min(...values),
    max = Math.max(...values),
    span = max - min || 1,
    first = points[0].date,
    days = Math.max(1, (Date.parse(points.at(-1).date) - Date.parse(first)) / 864e5);
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.classList.add("spark");
  const xy = points.map((p) => {
    const x = ((Date.parse(p.date) - Date.parse(first)) / 864e5 / days) * width,
      y = height - 4 - ((p.cents - min) / span) * (height - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const area = document.createElementNS(SVG, "polygon"),
    stroke = document.createElementNS(SVG, "polyline");
  area.setAttribute("points", `0,${height} ${xy.join(" ")} ${width},${height}`);
  area.classList.add("spark-area");
  stroke.setAttribute("points", xy.join(" "));
  stroke.classList.add("spark-line");
  svg.append(area, stroke);
  return svg;
}

/** Ein Balken mit Strich: Ist-Anteil gegen Ziel (beide als Anteil 0–1), gemeinsamer Maßstab scale. */
function targetTrack(actual, target, scale) {
  const track = tag("div", null, "track goal"),
    fill = tag("i"),
    mark = tag("span", null, "target-mark");
  fill.style.width = Math.min(100, (100 * actual) / scale) + "%";
  mark.style.left = Math.min(100, (100 * target) / scale) + "%";
  track.setAttribute("aria-hidden", "true");
  track.append(fill, mark);
  return track;
}

/** Zeile Soll gegen Ist: Name, „Ist x % · Ziel y %“, Balken und was fehlt oder darüber ist. */
function goalRow(name, actualShare, target, actual, soll, scale, note = "") {
  const row = tag("li", null, "bar-row goal-row"),
    top = tag("div");
  top.append(
    tag("span", name),
    tag("b", (actualShare === null ? "Ist –" : "Ist " + percent(actualShare)) + " · Ziel " + percentText(target))
  );
  row.append(top, targetTrack(actualShare ?? 0, target / FULL, scale));
  if (soll !== null) {
    const gap = soll - actual;
    row.append(
      tag(
        "small",
        (Math.abs(gap) < 100 ? "im Ziel" : gap > 0 ? "fehlt " + euros(gap) : "über Ziel " + euros(-gap)) +
          (note ? " · " + note : ""),
        Math.abs(gap) < 100 ? "" : gap > 0 ? "warn" : ""
      )
    );
  } else if (note) row.append(tag("small", note));
  return row;
}

/**
 * @brief Verdrahtet den Bereich Investment (tab-invest).
 * @param engine Abgleich des Handys (changePlan)
 * @param changed() nach einer Änderung: neu zeichnen und bald senden
 * @param ai KI am Handy: {key() → Promise Schlüssel oder "", model(), price(), cost(usage), problem(status, body)};
 *   ohne ai bietet die Ansicht keinen Lauf an
 * @return {draw(view), wipe()}
 */
export function mountInvest(el, { engine, changed, ai = null }) {
  let view = null,
    segment = "depot",
    depot = "",
    filter = "Alle",
    kindFilter = "Alle", // Anlageklasse in der Watchlist
    editing = null, // {inputs, reason, error} während „Ziele ändern“
    hasKey = false,
    // Lauf der KI: target "" für die Positionen, sonst der Name des Kandidaten; phase ask, run, done oder error
    run = null,
    prices = { data: null, busy: false, error: "" },
    shown = {}; // je Reiter der zuletzt gezeichnete Stand: nur bei Änderung neu zeichnen (Aufgeklapptes bleibt offen)

  for (const code of Object.keys(SEGMENTS))
    el("seg-" + code).onclick = () => {
      segment = code;
      drawSegments();
      globalThis.scrollTo?.(0, 0);
    };

  function drawSegments() {
    for (const code of Object.keys(SEGMENTS)) {
      el("seg-" + code).setAttribute("aria-pressed", String(code === segment));
      el("invest-" + code).hidden = code !== segment;
    }
  }

  /** Zeichnet einen Reiter nur neu, wenn sich seine Daten geändert haben. */
  function paint(code, data, build) {
    const key = JSON.stringify(data);
    if (shown[code] === key) return;
    shown[code] = key;
    el("invest-" + code).replaceChildren(...build());
  }

  // --- Lauf der KI: erst Umfang und Kostenobergrenze, dann der Klick, der sendet
  function ask(target, names) {
    try {
      const job = marketRequest(names);
      run = { target, phase: "ask", job, names, model: ai.model(), budget: marketCeiling(job, ai.price()) };
    } catch (error) {
      run = { target, phase: "error", text: error.message };
    }
    drawAll();
  }
  async function start() {
    const mine = run,
      controller = new AbortController();
    // Seit der Rückfrage in den Einstellungen ein anderes Modell gewählt: neuer Preis, also neu fragen.
    if (mine.model !== ai.model()) return ask(mine.target, mine.names);
    Object.assign(mine, { phase: "run", text: "Noch keine Suche", since: Date.now(), controller });
    drawAll();
    // Geht der Bildschirm aus, trennt das Handy die Verbindung: solange der Lauf dauert, bleibt er an, wenn es geht.
    const awake = await globalThis.navigator?.wakeLock?.request("screen").catch(() => null);
    try {
      const { report, usd } = await runMarket({
        job: mine.job,
        budget: mine.budget,
        model: mine.model,
        key: await ai.key(),
        costOf: ai.cost,
        problemOf: ai.problem,
        signal: controller.signal,
        onSearch(n) {
          mine.text = `${n} ${n === 1 ? "Suche" : "Suchen"} bisher`;
          const line = el("tab-invest").querySelector("[data-run]");
          if (line) line.textContent = mine.text;
        }
      });
      await engine.addMarket(report);
      Object.assign(mine, {
        phase: "done",
        text: `Fertig, Kosten etwa ${dollars(usd)}. Der PC bekommt es beim nächsten Abgleich.`
      });
    } catch (error) {
      Object.assign(mine, { phase: "error", text: error.message });
    } finally {
      awake?.release().catch(() => {});
      mine.controller = null;
    }
    await changed();
  }
  /** Knopf, Rückfrage oder Stand des Laufs für ein Ziel. */
  function agentBox(target, label, names) {
    const box = tag("div", null, "agent-run"),
      mine = run?.target === target ? run : null;
    if (!hasKey) {
      box.append(noteBox("info", "Mit deinem API-Schlüssel (Einstellungen › Assistent) geht das auch hier, ohne PC."));
      return box;
    }
    if (mine?.phase === "ask") {
      const sent = [...mine.job.positionen, ...mine.job.watchlist].map((item) => item.name),
        buttons = tag("div", null, "row-actions"),
        go = action("Jetzt starten", start);
      go.className = "primary";
      buttons.append(
        go,
        action("Abbrechen", () => {
          run = null;
          drawAll();
        })
      );
      box.append(
        noteBox(
          "warn",
          `Kostet geschätzt höchstens ${dollars(mine.budget)}, meist deutlich weniger. Phinance dabei offen lassen.`,
          (sent.length === 1 ? "An deine KI geht nur der Name: " : "An deine KI gehen nur diese Namen: ") +
            sent.join(", ")
        ),
        buttons
      );
      return box;
    }
    if (mine?.phase === "run") {
      const work = workBox({ title: "Die KI sucht im Web", detail: mine.text, since: mine.since });
      work.lastElementChild.dataset.run = "";
      box.append(
        work,
        action("Abbrechen", () => mine.controller?.abort())
      );
      return box;
    }
    if (mine) {
      const line = noteBox(mine.phase === "error" ? "bad" : "ok", mine.text);
      line.setAttribute("role", "status");
      box.append(line);
    }
    const button = action(label, () => ask(target, names));
    button.disabled = run?.phase === "run"; // ein Lauf nach dem anderen
    box.append(button);
    return box;
  }
  /** Was in den Zeichen-Schlüssel eines Reiters gehört, damit er bei jedem Schritt des Laufs neu entsteht. */
  const runKey = () => [hasKey, run?.target, run?.phase, run?.budget, run?.phase === "run" ? "" : run?.text];

  async function loadPrices() {
    prices = { ...prices, busy: true, error: "" };
    drawAll();
    try {
      prices = { data: await coinPrices(), busy: false, error: "" };
    } catch (error) {
      prices = { ...prices, busy: false, error: error.message };
    }
    if (view) drawAll();
  }

  // --- Depot: Wahl je Depot, Wert, Verlauf, größte Positionen
  function depotsOf(invest) {
    if (!invest) return [];
    return [
      ...invest.depots.map((d) => ({ d, title: d.name, key: d.name, kind: d.name.toLowerCase(), note: "" })),
      ...(invest.crypto ? [{ d: invest.crypto, title: "Krypto", key: "Krypto", kind: "krypto", note: "" }] : []),
      ...invest.children.map((c) => ({
        d: c,
        title: "Depot " + c.name,
        key: c.name,
        kind: "child",
        note: c.counted ? "zählt mit" : "zählt nicht mit"
      }))
    ];
  }
  function drawDepot(invest, views) {
    const all = depotsOf(invest);
    if (!all.some((x) => x.title === depot)) depot = all[0]?.title || "";
    // Selbst eingetragene Anlagen zählen im Vermögen, aber in keinem Depot: Dann steht auch diese Summe hier.
    const inWealth = wealthOf(view?.overview).invest;
    paint("depot", [invest, views?.series, depot, inWealth, prices.data?.at, prices.busy, prices.error], () => {
      if (!invest)
        return [
          tag(
            "p",
            "Investment kommt mit der nächsten Übersicht vom PC (am PC unter Einstellungen › Handy-App „Mit Handys abgleichen“).",
            "muted"
          )
        ];
      if (!all.length) return [tag("p", "Am PC ist noch kein Depotstand und kein Krypto-Stand eingelesen.", "muted")];
      const out = [],
        summary = tag("article", null, "card invest-sum");
      summary.append(...head("Alle Depots", INFO.depot, "info-depot"));
      if (invest.total !== null) summary.append(tag("p", euros(invest.total), "big"));
      if (invest.otherCurrency)
        summary.append(
          tag("p", `Krypto fehlt in der Summe: CoinTracking rechnet in ${invest.otherCurrency}.`, "muted")
        );
      if (inWealth !== null && inWealth !== invest.total)
        summary.append(tag("p", `Im Vermögen zählen Depot, Krypto und Anlagen mit ${euros(inWealth)}.`, "muted"));
      // Aufteilung als ein Balken, darunter dieselben Anteile als Text.
      const counted = all.filter((x) => x.kind !== "child" || x.d.counted),
        sum = counted.reduce((s, x) => s + Math.max(0, x.d.value), 0);
      if (sum > 0 && counted.length > 1) {
        const bar = tag("div", null, "stack");
        bar.setAttribute("aria-hidden", "true");
        for (const x of counted) {
          const part = tag("i", null, "stack-" + x.kind);
          part.style.width = (100 * Math.max(0, x.d.value)) / sum + "%";
          bar.append(part);
        }
        summary.append(
          bar,
          tag("p", counted.map((x) => x.title + " " + percent(Math.max(0, x.d.value) / sum, 0)).join(" · "), "muted")
        );
      }
      // Depot wählen: Schalter statt langer Liste.
      if (all.length > 1) {
        const chips = tag("div", null, "chips depot-chips");
        chips.setAttribute("role", "group");
        chips.setAttribute("aria-label", "Depot wählen");
        for (const x of all) {
          const chip = action(x.title, () => {
            depot = x.title;
            drawDepot(invest, views);
          });
          chip.className = "chip";
          chip.setAttribute("aria-pressed", String(x.title === depot));
          chips.append(chip);
        }
        summary.append(chips);
      }
      out.push(summary);
      const found = all.find((x) => x.title === depot),
        { d, note } = found,
        card = tag("article", null, "card depot-card invest-" + found.kind);
      card.append(tag("h2", found.title));
      card.append(
        tag(
          "p",
          [
            d.asOf ? "Stand " + dayText(d.asOf) : "ohne Stichtag",
            d.positions.length === 1 ? "1 Position" : d.positions.length + " Positionen",
            note
          ]
            .filter(Boolean)
            .join(" · "),
          "muted"
        ),
        tag("p", euros(d.value), "big")
      );
      const live = found.kind === "krypto" && prices.data ? liveCrypto(d, prices.data) : null;
      if (found.kind === "krypto" && d.positions.some((p) => p.amount)) card.append(priceBox(d, live));
      const points = views?.series?.[found.key];
      if (points) {
        const change = seriesChange(points);
        card.append(sparkline(points));
        const line = tag("p", null, "spark-text");
        line.append(
          "Seit " + dayText(change.from) + ": ",
          tag(
            "b",
            (change.share === null ? "" : signedPercent(change.share) + " · ") + signed(change.cents),
            tone(change.cents)
          ),
          ` (${points.length} Stände)`
        );
        card.append(line);
      } else card.append(tag("p", "Für einen Verlauf braucht es mindestens zwei Depotstände.", "muted"));
      const row = (p) => {
        const li = tag("li"),
          info = tag("small");
        const head = tag("span", null, "pos-name");
        head.append(p.name, ...securityTags(p));
        li.append(head, tag("b", euros(p.value)));
        if (p.share !== null) info.append(percent(p.share) + " von " + found.title);
        if (p.gain !== null) {
          if (p.share !== null) info.append(" · ");
          info.append(tag("span", "G/V " + signed(p.gain), tone(p.gain)));
        }
        const now = live?.rows.get(p.name);
        if (now) {
          if (info.childNodes.length) info.append(" · ");
          info.append("jetzt " + euros(now.cents));
          if (now.day !== null) info.append(" · 24 Std. ", tag("span", signedPercent(now.day), tone(now.day)));
        }
        if (info.childNodes.length) li.append(info);
        return li;
      };
      const top = tag("ul", null, "rows");
      top.append(...d.positions.slice(0, TOP).map(row));
      card.append(top);
      if (d.positions.length > TOP) {
        const more = tag("details", null, "positions"),
          rest = tag("ul", null, "rows");
        more.append(tag("summary", `Alle ${d.positions.length} Positionen`));
        rest.append(...d.positions.slice(TOP).map(row));
        more.append(rest);
        card.append(more);
      }
      out.push(card);
      return out;
    });
  }

  /** Krypto zu aktuellen Kursen: Knopf, darunter der neue Wert. Gespeichert wird nichts. */
  function priceBox(d, live) {
    const box = tag("div", null, "agent-run");
    if (live) {
      const line = tag("p", null, "spark-text");
      line.append(
        "Jetzt etwa ",
        tag("b", euros(live.cents)),
        " (",
        tag("span", signed(live.change), tone(live.change)),
        " seit dem Stand)"
      );
      box.append(
        line,
        tag(
          "p",
          `Kurse von CoinGecko, ${stampText(prices.data.at)}, für ${live.priced} von ${live.count} Werten. Stückzahlen ` +
            (d.asOf ? "vom " + dayText(d.asOf) : "vom letzten Stand") +
            ". Nur Anzeige.",
          "muted"
        )
      );
    } else if (prices.data) box.append(tag("p", "Für diese Werte gibt es dort keinen passenden Kurs.", "muted"));
    if (prices.error) {
      const line = tag("p", prices.error, "error");
      line.setAttribute("role", "status");
      box.append(line);
    }
    const button = action(prices.busy ? "Kurse kommen …" : "Kurse aktualisieren", loadPrices);
    button.disabled = prices.busy;
    box.append(button);
    return box;
  }

  // --- Markt: Marktlage und Markt-Agent
  function trendTile(name, l) {
    const tile = tag("div", null, "trend-tile" + (l?.trend ? " trend-" + l.trend.toLowerCase() : ""));
    tile.append(tag("small", name));
    if (!l) tile.append(tag("b", "noch keine Daten"));
    else {
      tile.append(
        tag(
          "b",
          l.reason ||
            l.label ||
            { Bullish: "Steigend ▲", Bearish: "Fallend ▼", Neutral: "Keine klare Richtung" }[l.trend] ||
            "Trend offen"
        )
      );
      if (l.quarter != null) tile.append(tag("span", "3 Monate " + signedPercent(l.quarter)));
      if (l.previous != null) tile.append(tag("span", "Davor " + signedPercent(l.previous)));
      if (l.change !== null)
        tile.append(
          tag("span", signedPercent(l.change) + " zum Vormonat" + (l.month ? " (" + monthText(l.month) + ")" : ""))
        );
    }
    return tile;
  }
  function drawMarket(views) {
    const agent = views?.market ? newestAgent(view?.reports, views.market.agent) : null;
    paint("market", [views?.market ?? null, agent, runKey()], () => {
      const market = views?.market;
      if (!market) return [tag("p", "Die Marktlage kommt mit der nächsten Übersicht vom PC.", "muted")];
      const lage = tag("article", null, "card market-card");
      lage.append(...head("Marktlage", INFO.market, "info-market"));
      const words = {
        neutral: "Liquidität ohne klare Richtung",
        steigt: "Liquidität steigt",
        sinkt: "Liquidität sinkt",
        uneinheitlich: "Liquidität uneinheitlich"
      };
      const mood = market.ampel
        ? `${market.ampel.label}: ${market.ampel.mood}` + (market.ampel.counts ? ` (${market.ampel.counts})` : "")
        : "";
      lage.append(
        tag(
          "p",
          [mood, words[market.liquidity.word] || ""].filter(Boolean).join(" · ") ||
            "Noch keine Lage: Markt-Ampel und Marktdaten fehlen am PC.",
          "lead"
        )
      );
      if (market.ampel) lage.append(tag("p", market.ampel.stamp || "Mappe · Stand unbekannt", "muted"));
      const tiles = tag("div", null, "trend-tiles");
      tiles.append(
        trendTile("Globale Liquidität", market.liquidity.global),
        trendTile("M2-Index", market.liquidity.m2)
      );
      lage.append(tiles);
      const out = [lage],
        box = tag("article", null, "card agent-card");
      box.append(tag("h2", "Markt-Agent"));
      if (agent)
        box.append(
          tag(
            "p",
            "Stand " + (stampText(agent.stand) || "unbekannt") + (agent.state ? " · vom Handy, noch nicht am PC" : ""),
            "muted"
          )
        );
      else box.append(tag("p", "Noch kein Bericht.", "muted"));
      if (ai && market.job.length) box.append(agentBox("", "Positionen prüfen lassen", { positions: market.job }));
      if (!agent) {
        out.push(box);
        return out;
      }
      // Stufen auf einen Blick: Anzahl je Stufe, die Farbe steht nie allein.
      const counts = tag("ul", null, "level-counts");
      counts.setAttribute("aria-label", "Stufen");
      for (const key of Object.keys(LEVELS)) {
        const n = agent.positions.filter((p) => p.level === key).length;
        if (!n) continue;
        const item = tag("li");
        item.append(tag("span", n + " " + LEVELS[key], "market-level level-" + key));
        counts.append(item);
      }
      if (counts.children.length) box.append(counts);
      if (agent.overview) {
        const more = tag("details", null, "positions");
        more.append(tag("summary", "Überblick lesen"), tag("p", agent.overview));
        box.append(more);
      }
      const rows = tag("ul", null, "rows agent-rows");
      for (const p of agent.positions) {
        const li = tag("li", null, "agent-row"),
          details = tag("details"),
          summary = tag("summary");
        summary.append(
          tag("span", p.name, "agent-name"),
          tag("span", LEVELS[p.level], "market-level level-" + p.level)
        );
        details.append(summary);
        details.append(tag("p", p.important || "Nichts Belastbares gefunden."));
        for (const [field, title] of [
          ["pro", "Dafür spricht"],
          ["risk", "Risiko"],
          ["watch", "Als Nächstes achten auf"]
        ])
          if (p[field]) {
            const line = tag("p");
            line.append(tag("b", title + ": "), p[field]);
            details.append(line);
          }
        if (Number.isFinite(p.share)) details.append(tag("p", percent(p.share) + " deiner Positionen", "muted"));
        else if (p.share === null) details.append(tag("p", "nicht mehr im Bestand", "muted"));
        if (p.sources.length) {
          const sources = tag("ul", null, "sources");
          sources.append(...p.sources.map((s) => tag("li", isoInText(s))));
          details.append(tag("p", p.sources.length === 1 ? "Quelle:" : "Quellen:", "muted"), sources);
        }
        li.append(details);
        rows.append(li);
      }
      box.append(rows);
      out.push(box);
      return out;
    });
  }

  // --- Watchlist: Filter nach Status, je Kandidat eine Zeile, Details aufklappbar
  function scoreBar(score) {
    const bar = tag("span", null, "score-bar");
    bar.setAttribute("aria-hidden", "true");
    for (let i = 0; i < 10; i++) bar.append(tag("i", null, score !== null && i < score ? "on" : ""));
    return bar;
  }
  function drawWatch(views) {
    const items = views?.watchlist || [];
    const statuses = Object.keys(STATUS).filter((s) => items.some((w) => w.status === s));
    if (filter !== "Alle" && !statuses.includes(filter)) filter = "Alle";
    const kinds = KINDS.filter((k) => items.some((w) => w.kind === k));
    if (kindFilter !== "Alle" && !kinds.includes(kindFilter)) kindFilter = "Alle";
    const own = items.map((w) => newestScore(view?.reports, w.job)?.stand);
    paint("watch", [items, filter, kindFilter, own, runKey()], () => {
      const box = tag("article", null, "card watch-card");
      box.append(...head("Watchlist", INFO.watch, "info-watch"));
      if (!views) return [tag("p", "Die Watchlist kommt mit der nächsten Übersicht vom PC.", "muted")];
      if (!items.length) {
        box.append(
          tag("p", "Noch keine Kandidaten. Die Watchlist pflegst du am PC unter Investment › Watchlist.", "muted")
        );
        return [box];
      }
      const shownItems = items.filter(
        (x) => (filter === "Alle" || x.status === filter) && (kindFilter === "Alle" || x.kind === kindFilter)
      );
      // Eine Filterleiste statt zwei Reihen mit je „Alle“ (Philipp, 17.12.2026): ein „Alle“ setzt beides zurück,
      // darunter „Klasse“ (wie am PC, 14.12.2026) und „Status“; ein aktiver Chip lässt sich erneut antippen zum Lösen.
      if (statuses.length > 1 || kinds.length > 1) {
        const bar = tag("div", null, "chips watch-filter");
        bar.setAttribute("role", "group");
        bar.setAttribute("aria-label", "Watchlist filtern");
        const chipFor = (text, pressed, run) => {
          const chip = action(text, run);
          chip.className = "chip";
          chip.setAttribute("aria-pressed", String(pressed));
          return chip;
        };
        bar.append(
          chipFor(`Alle (${items.length})`, filter === "Alle" && kindFilter === "Alle", () => {
            filter = "Alle";
            kindFilter = "Alle";
            drawWatch(views);
          })
        );
        const section = (label, codes, current, textOf, countOf, set) => {
          if (codes.length < 2) return;
          bar.append(tag("span", label, "chip-label muted"));
          for (const code of codes)
            bar.append(
              chipFor(`${textOf(code)} (${countOf(code)})`, code === current, () => {
                set(code === current ? "Alle" : code);
                drawWatch(views);
              })
            );
        };
        section(
          "Klasse",
          kinds,
          kindFilter,
          (k) => k,
          (k) => items.filter((w) => w.kind === k).length,
          (v) => (kindFilter = v)
        );
        section(
          "Status",
          statuses,
          filter,
          (s) => STATUS[s],
          (s) => items.filter((w) => w.status === s).length,
          (v) => (filter = v)
        );
        box.append(bar);
        const count = tag("p", `${shownItems.length} von ${items.length}`, "muted watch-count");
        count.setAttribute("role", "status");
        box.append(count);
      }
      const rows = tag("ul", null, "rows watch-rows");
      for (const w of shownItems) {
        const li = tag("li", null, "watch-row"),
          details = tag("details"),
          summary = tag("summary"),
          title = tag("span", null, "watch-title"),
          fits = scoreFits(w);
        title.append(
          tag("b", w.name),
          ...securityTags({ kind: w.kind }), // dieselbe Marke wie bei den Positionen
          tag(
            "small",
            [STATUS[w.status], w.held ? "im Depot " + w.held : w.depot && "für Depot " + w.depot, w.area]
              .filter(Boolean)
              .join(" · ")
          )
        );
        // Bei ETF, Anleihe & Co. passt der Score nicht: kurzer, gedämpfter Satz statt Balken und Teilen.
        const score = fits
          ? tag("span", null, "watch-score")
          : tag("span", `Score passt nicht für ${w.kind}`, "watch-noscore muted");
        if (fits) {
          score.append(tag("b", w.score === null ? "–/10" : w.score + "/10"), scoreBar(w.score));
          score.setAttribute("aria-label", w.score === null ? "Score offen" : `Score ${w.score} von 10`);
        }
        summary.append(title, score);
        details.append(summary);
        if (fits) {
          const parts = tag("ul", null, "score-parts");
          for (const [part, { label, max }] of Object.entries(PARTS))
            parts.append(tag("li", `${label} ${w.parts[part] === null ? "–" : w.parts[part]}/${max}`)); // wie am PC
          details.append(parts);
        }
        const figures = [
          w.pe !== null && "KGV " + w.pe.toLocaleString("de-DE", { maximumFractionDigits: 1 }),
          w.distance !== null && "52-Wochen-Hoch " + signedPercent(w.distance),
          w.quoteDate && "Stand " + dayText(w.quoteDate)
        ].filter(Boolean);
        if (figures.length) details.append(tag("p", figures.join(" · "), "muted"));
        const own = newestScore(view?.reports, w.job),
          news = own ? { level: own.stufe, text: own.wichtig } : w.agent;
        if (news) {
          const line = tag("p");
          line.append(
            tag("span", LEVELS[news.level], "market-level level-" + news.level),
            " " + (news.text || "Markt-Agent ohne Meldung.")
          );
          details.append(line);
        }
        if (own) details.append(...proposals(own));
        if (ai && w.job) details.append(agentBox(w.job, "Score berechnen", { watch: [w.job] }));
        // Nach einem Schritt des Laufs entsteht die Liste neu: Der betroffene Kandidat bleibt offen.
        if (run && run.target === w.job && w.job) details.open = true;
        if (w.note) details.append(tag("p", w.note));
        li.append(details);
        rows.append(li);
      }
      box.append(rows);
      return [box];
    });
  }

  /** Vorgeschlagene Score-Teile vom Handy: mit Grund und Quelle, übernommen wird am PC. */
  function proposals(own) {
    const list = tag("ul", null, "sources");
    for (const [part, { label, max }] of Object.entries(PARTS)) {
      const p = own.vorschlag[part];
      if (p)
        list.append(
          tag(
            "li",
            `${label} ${p.punkte}/${max}: ${p.grund} (${new URL(p.url).hostname.replace(/^www\./, "")}, ${dayText(p.datum)})`
          )
        );
      else list.append(tag("li", `${label} offen: ${own.offen[part] || "keine belastbare Zahl gefunden"}`));
    }
    const sum = Object.values(own.vorschlag).reduce((s, p) => s + p.punkte, 0),
      complete = Object.keys(own.vorschlag).length === Object.keys(PARTS).length;
    return [
      tag(
        "p",
        (complete ? `Vorschlag vom Handy: ${sum}/10.` : "Vorschlag vom Handy, unvollständig.") +
          " Übernehmen kannst du ihn am PC."
      ),
      list
    ];
  }

  // --- Zielplan: Soll gegen Ist, „Ziele ändern“ mit Prüfung wie am PC
  function drawPlan(views) {
    const plan = views?.plan,
      pending = view?.plans || [];
    // Während der Eingabe nicht neu zeichnen: sonst verlöre ein Feld beim Abgleich jede Minute den Fokus.
    if (editing && plan) return;
    if (editing && !plan) editing = null;
    paint("plan", [plan, pending], () => {
      if (!views) return [tag("p", "Der Zielplan kommt mit der nächsten Übersicht vom PC.", "muted")];
      const box = tag("article", null, "card plan-card");
      box.append(...head("Zielplan gegen Ist", INFO.plan, "info-plan"));
      if (!plan) {
        box.append(tag("p", "Noch kein Zielplan. Am PC unter Investment › Zielplan anlegen.", "muted"));
        return [box];
      }
      box.append(
        tag(
          "p",
          [
            plan.base !== null && "Soll-Basis " + euros(plan.base),
            plan.actualDate && "Ist vom " + dayText(plan.actualDate),
            plan.source === "mappe"
              ? "aus der Arbeitsmappe"
              : "eigener Plan" + (plan.changedAt ? ", geändert " + dayText(plan.changedAt.slice(0, 10)) : "")
          ]
            .filter(Boolean)
            .join(" · "),
          "muted"
        )
      );
      for (const p of pending) {
        const note = tag("div", null, "hint");
        note.setAttribute("role", "status");
        note.append(
          tag(
            "b",
            p.state === "wartet"
              ? "Deine Änderung wartet aufs Senden."
              : "Deine Änderung ist gesendet. Der PC übernimmt sie beim nächsten Abgleich."
          )
        );
        if (p.changes.length) {
          const changes = tag("ul");
          changes.append(...p.changes.map((c) => tag("li", c)));
          note.append(changes);
        }
        box.append(note);
      }
      for (const r of plan.rejected) {
        const note = tag("p", r.error + (r.at ? " (" + dayText(r.at.slice(0, 10)) + ")" : ""), "error");
        box.append(note);
      }
      if (plan.ambiguous) box.append(tag("p", "Kennungen nicht eindeutig. Bitte die Zuordnung am PC prüfen.", "error"));
      if (plan.sheetDiffers)
        box.append(
          tag("p", "Die Arbeitsmappe nennt inzwischen andere Ziele. Abgleichen kannst du das am PC.", "muted")
        );
      const scale = Math.max(0.05, ...plan.blocks.map((b) => Math.max(b.share ?? 0, b.target / FULL))) * 1.08;
      const rows = tag("ul", null, "rows goal-rows");
      rows.append(...plan.blocks.map((b) => goalRow(b.name, b.share, b.target, b.actual, b.soll, scale, b.klass)));
      box.append(rows);
      if (plan.classes.length > 1 && plan.actualBase) {
        const more = tag("details", null, "positions"),
          classRows = tag("ul", null, "rows goal-rows"),
          classScale =
            Math.max(0.05, ...plan.classes.map((c) => Math.max(c.actual / plan.actualBase, c.target / FULL))) * 1.08;
        more.append(tag("summary", "Nach Klasse"));
        classRows.append(
          ...plan.classes.map((c) =>
            goalRow(c.name, c.actual / plan.actualBase, c.target, c.actual, c.soll, classScale)
          )
        );
        more.append(classRows);
        box.append(more);
      }
      if (plan.unmapped) box.append(tag("p", "Ohne Baustein im Plan: " + euros(plan.unmapped), "muted"));
      const edit = action("Ziele ändern", () => {
        editing = { inputs: plan.blocks.map((b) => percentInput(b.target)), reason: "", error: "" };
        drawEdit(plan);
      });
      edit.className = "wide";
      if (pending.length) {
        edit.disabled = true;
        box.append(edit, tag("p", "Ändern geht wieder, sobald der PC deine letzte Änderung übernommen hat.", "muted"));
      } else box.append(edit);
      return [box];
    });
  }

  /** Formular „Ziele ändern“: je Baustein ein Feld, Summe sofort geprüft, Senden erst, wenn alles stimmt. */
  function drawEdit(plan) {
    shown.plan = "";
    const form = tag("form", null, "card plan-card plan-edit"),
      sum = tag("p", null, "plan-sum"),
      error = tag("p", editing.error, "error");
    sum.setAttribute("role", "status");
    error.setAttribute("role", "alert");
    form.append(tag("h2", "Ziele ändern"));
    form.append(tag("p", "Ziele in Prozent, zusammen genau 100 %. Der PC prüft beim Übernehmen noch einmal.", "muted"));
    const update = () => {
      const check = planChange(plan, editing.inputs);
      sum.textContent = check.sumProblem || "Summe " + percentText(check.sum) + " ✓";
      sum.className = "plan-sum " + (check.sumProblem ? "minus" : "plus");
      send.disabled = !check.ok;
    };
    plan.blocks.forEach((b, i) => {
      const label = tag("label", null, "plan-field"),
        input = tag("input");
      input.inputMode = "decimal";
      input.autocomplete = "off";
      input.value = editing.inputs[i];
      input.oninput = () => {
        editing.inputs[i] = input.value;
        update();
      };
      const name = tag("span", b.name);
      label.append(name);
      label.append(
        tag("small", "jetzt " + percentText(b.target) + (b.share !== null ? " · Ist " + percent(b.share) : ""))
      );
      const unit = tag("span", null, "unit-field");
      unit.append(input, tag("span", "%", "unit"));
      label.append(unit);
      form.append(label);
    });
    const reason = tag("label"),
      reasonInput = tag("input");
    reasonInput.maxLength = MAX_REASON;
    reasonInput.autocomplete = "off";
    reasonInput.placeholder = "z. B. mehr Anleihen";
    reasonInput.value = editing.reason;
    reasonInput.oninput = () => (editing.reason = reasonInput.value);
    reason.append("Warum? (optional)", reasonInput);
    const send = tag("button", "An den PC senden", "primary"),
      cancel = action("Abbrechen", () => {
        editing = null;
        drawPlan(views());
      });
    send.type = "submit";
    cancel.className = "wide";
    form.append(sum, reason, send, cancel, error);
    form.onsubmit = async (event) => {
      event.preventDefault();
      try {
        await engine.changePlan({ inputs: editing.inputs, reason: editing.reason });
        editing = null;
        await changed();
      } catch (problem) {
        editing.error = problem.message;
        error.textContent = problem.message;
      }
    };
    el("invest-plan").replaceChildren(form);
    update();
    form.querySelector("input")?.focus();
  }

  const views = () => investViewsOf(view?.overview);
  function drawAll() {
    const invest = investmentOf(view?.overview),
      more = views();
    drawSegments();
    drawDepot(invest, more);
    drawMarket(more);
    drawWatch(more);
    drawPlan(more);
  }

  return {
    /** Zeichnet alle Reiter neu, aber nur, was sich geändert hat. view: engine.view() (Übersicht, wartende Änderungen). */
    async draw(next) {
      view = next;
      hasKey = Boolean(ai && (await ai.key()));
      if (view && view === next) drawAll(); // auch ohne Übersicht: Jeder Reiter sagt dann, woher seine Daten kommen
    },
    /** Alles leeren, etwa beim Sperren: nichts bleibt im Dokument stehen. */
    wipe() {
      view = null;
      editing = null;
      if (run?.phase !== "run") run = null; // ein laufender Auftrag endet normal, sein Bericht liegt verschlüsselt bereit
      prices = { data: null, busy: false, error: "" };
      depot = "";
      filter = "Alle";
      kindFilter = "Alle";
      shown = {};
      for (const code of Object.keys(SEGMENTS)) el("invest-" + code).replaceChildren();
    }
  };
}
