/** @file handy-invest-view.mjs
 * @brief Handy: die Investment-Ansichten aus der Übersicht vom PC lesen und prüfen (Wertverlauf, Marktlage mit
 * Markt-Agent, Watchlist, Zielplan gegen Ist) und eine Zielplan-Änderung mit derselben Prüfung wie am PC vorbereiten.
 * Ohne DOM.
 *
 * Die Daten kommen ab Fassung 6 der Übersicht (handy-invest.mjs am PC). Ältere Übersichten ergeben null; unlesbare
 * Teile fallen einzeln weg, statt die Ansicht abstürzen zu lassen, unbekannte neue Felder werden übergangen.
 * Stufen und Status stehen hier noch einmal in Worten, damit das Handy market.mjs und watchlist.mjs (mit ihren
 * PC-Abhängigkeiten) nicht laden muss; tests/handy-invest.test.mjs prüft, dass sie gleich bleiben.
 * Der Watchlist-Score ist Philipps eigene Einordnung, der Zielplan seine eigene Planung: keine Empfehlung.
 */
import { FULL, MAX_BLOCKS, checkPlan, parsePercent, percentText } from "./target-plan.mjs";
import { KINDS } from "./security-names.mjs";

/** @brief Passt der Score zu diesem Kandidaten (wie scoreApplies in watchlist.mjs)? Ohne bekannte Klasse: ja. */
export const scoreFits = (w) => !w.kind || w.kind === "Aktie";

/** Stufen des Markt-Agenten in Worten (wie market.mjs LEVELS). Die Farbe steht nie allein. */
export const LEVELS = {
  erhoeht: "Erhöhtes Risiko",
  beobachten: "Beobachten",
  unklar: "Unklar",
  unauffaellig: "Unauffällig"
};
/** Status der Watchlist in Worten (wie watchlist.mjs STATUS). */
export const STATUS = {
  beobachten: "Beobachten",
  vorauswahl: "Vorauswahl",
  "zu teuer": "Zu teuer",
  gekauft: "Gekauft"
};
/** Teile des eigenen Scores mit Höchstpunktzahl (wie watchlist.mjs PARTS), zusammen 10. */
export const PARTS = {
  gewinn: { label: "Gewinnstetigkeit", max: 4 },
  wachstum: { label: "Wachstum", max: 3 },
  kgv: { label: "KGV", max: 3 }
};
/** Höchstlänge des Grundes zu einer Zielplan-Änderung vom Handy. */
export const MAX_REASON = 160;

const MAX_SERIES = 12,
  MAX_POINTS = 120,
  MAX_ROWS = 80;
const text = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const cents = (v) => (Number.isSafeInteger(v) ? v : null);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const list = (v, max = MAX_ROWS) => (Array.isArray(v) ? v.slice(0, max) : []);
const isDay = (v) => typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v);
const bp = (v) => (Number.isInteger(v) && v >= 0 && v <= FULL ? v : null);

/** Wertverlauf je Depot: {Name: [{date, cents}]}, nur Verläufe mit mindestens zwei lesbaren Punkten. */
function seriesOf(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [name, points] of Object.entries(raw).slice(0, MAX_SERIES)) {
    const clean = list(points, MAX_POINTS).flatMap((p) =>
      Array.isArray(p) && isDay(p[0]) && cents(p[1]) !== null ? [{ date: p[0], cents: p[1] }] : []
    );
    if (text(name, 40) && clean.length >= 2) out[text(name, 40)] = clean;
  }
  return out;
}

const level = (v) => (Object.hasOwn(LEVELS, v) ? v : "unklar");
const line = (l) =>
  l && typeof l === "object" && ["Bullish", "Bearish", "Neutral", ""].includes(l.trend ?? "")
    ? {
        trend: l.trend || "",
        change: num(l.change),
        quarter: num(l.quarter),
        previous: num(l.previous),
        reason: text(l.reason, 40),
        label: text(l.label, 40),
        month: text(l.month, 7)
      }
    : null;

function marketOf(raw) {
  if (!raw || typeof raw !== "object") return null;
  const agent = raw.agent && typeof raw.agent === "object" ? raw.agent : null;
  return {
    ampel:
      raw.ampel && typeof raw.ampel === "object" && text(raw.ampel.mood, 30)
        ? {
            label: text(raw.ampel.label, 40) || "Markt-Ampel",
            value: num(raw.ampel.value),
            mood: text(raw.ampel.mood, 30),
            stamp: text(raw.ampel.stamp, 100),
            counts: text(raw.ampel.counts, 60)
          }
        : null,
    liquidity: {
      word: ["steigt", "sinkt", "uneinheitlich", "neutral"].includes(raw.liquidity?.word) ? raw.liquidity.word : "",
      global: line(raw.liquidity?.global),
      m2: line(raw.liquidity?.m2)
    },
    // Ab Fassung 9: Namen, die der Markt-Agent vom Handy aus prüfen darf.
    job: list(raw.job, 20)
      .map((name) => text(name, 80))
      .filter(Boolean),
    agent: agent
      ? {
          stand: text(agent.stand, 30),
          overview: text(agent.overview, 1500),
          positions: list(agent.positions, 25).flatMap((p) =>
            text(p?.name, 80)
              ? [
                  {
                    name: text(p.name, 80),
                    level: level(p.level),
                    share: num(p.share),
                    important: text(p.important, 400),
                    pro: text(p.pro, 300),
                    risk: text(p.risk, 300),
                    watch: text(p.watch, 300),
                    sources: list(p.sources, 3)
                      .map((s) => text(s, 160))
                      .filter(Boolean)
                  }
                ]
              : []
          )
        }
      : null
  };
}

function watchOf(raw) {
  return list(raw).flatMap((w) => {
    const name = text(w?.name, 80);
    if (!name) return [];
    const parts = Object.fromEntries(
      Object.entries(PARTS).map(([part, { max }]) => {
        const points = w.parts?.[part];
        return [part, Number.isInteger(points) && points >= 0 && points <= max ? points : null];
      })
    );
    const score = Number.isInteger(w.score) && w.score >= 0 && w.score <= 10 ? w.score : null;
    return [
      {
        name,
        job: text(w.job, 80),
        area: text(w.area, 60),
        depot: text(w.depot, 10),
        status: Object.hasOwn(STATUS, w.status) ? w.status : "beobachten",
        // Anlageklasse ab dem 14.12.2026; ältere Übersichten ohne sie zeigen den Score wie bisher.
        kind: KINDS.includes(w.kind) && w.kind !== "Bargeld" ? w.kind : null,
        score,
        parts,
        pe: num(w.pe),
        distance: num(w.distance),
        quoteDate: isDay(w.quoteDate) ? w.quoteDate : "",
        note: text(w.note, 300),
        agent:
          w.agent && typeof w.agent === "object"
            ? { level: level(w.agent.level), text: text(w.agent.text, 300), stand: text(w.agent.stand, 10) }
            : null,
        held: text(w.held, 20)
      }
    ];
  });
}

function planOf(raw) {
  if (!raw || typeof raw !== "object" || typeof raw.sig !== "string" || !/^p[0-9a-f]{8}$/.test(raw.sig)) return null;
  const blocks = list(raw.blocks, MAX_BLOCKS).map((b) => ({
    name: text(b?.name, 80) || "Baustein",
    klass: text(b?.klass, 80),
    target: bp(b?.target),
    actual: cents(b?.actual) ?? 0,
    soll: cents(b?.soll),
    share: num(b?.share)
  }));
  // Ohne lesbares Ziel je Baustein lässt sich der Plan weder zeigen noch ändern.
  if (!blocks.length || blocks.some((b) => b.target === null)) return null;
  return {
    sig: raw.sig,
    source: raw.source === "mappe" ? "mappe" : "eigen",
    base: cents(raw.base),
    actualBase: cents(raw.actualBase) ?? cents(raw.base),
    actualDate: text(raw.actualDate, 10),
    changedAt: text(raw.changedAt, 30),
    sheetDiffers: raw.sheetDiffers === true,
    ...(raw.ambiguous === true ? { ambiguous: true } : {}),
    unmapped: cents(raw.unmapped),
    blocks,
    classes: list(raw.classes, MAX_BLOCKS).flatMap((c) =>
      text(c?.name, 80) && bp(c.target) !== null
        ? [{ name: text(c.name, 80), target: c.target, actual: cents(c.actual) ?? 0, soll: cents(c.soll) }]
        : []
    ),
    rejected: list(raw.rejected, 3).flatMap((r) =>
      text(r?.error, 240) ? [{ at: text(r.at, 30), by: text(r.by, 40), error: text(r.error, 240) }] : []
    )
  };
}

/**
 * @brief Die Investment-Ansichten aus der Übersicht vom PC, geprüft für die Anzeige.
 * @return null bei einer Übersicht vor Fassung 6, sonst {series, market, watchlist, plan}; market und plan können
 *   null sein (kein Bericht, kein Zielplan)
 */
export function investViewsOf(overview) {
  const raw = overview?.invest;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return {
    series: seriesOf(raw.series),
    market: marketOf(raw.market),
    watchlist: watchOf(raw.watchlist),
    plan: planOf(raw.plan)
  };
}

/**
 * @brief Veränderung über einen Wertverlauf, vom ersten zum letzten Punkt.
 * @return null bei weniger als zwei Punkten, sonst {from (Datum), to, cents (Differenz), share (Anteil oder null)}
 */
export function seriesChange(points) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const first = points[0],
    last = points.at(-1);
  return {
    from: first.date,
    to: last.date,
    cents: last.cents - first.cents,
    share: first.cents > 0 ? last.cents / first.cents - 1 : null
  };
}

/** @brief Prozentwert für ein Eingabefeld (Hundertstel-Prozent → „12,5“). */
export function percentInput(target) {
  return (target / 100).toLocaleString("de-DE", { maximumFractionDigits: 2, useGrouping: false });
}

/**
 * @brief Prüft neue Ziele vom Handy mit derselben Prüfung wie am PC (target-plan.mjs checkPlan: Summe genau 100 %,
 * je Ziel 0 bis 100 %, höchstens zwei Nachkommastellen). Der PC prüft beim Übernehmen noch einmal.
 * @param inputs Eingaben je Baustein in der Reihenfolge des Plans, etwa „12,5“
 * @return {targets, sum, problems, sumProblem, changes: [Text], ok}; ok nur, wenn alles stimmt und sich etwas ändert
 */
export function planChange(plan, inputs) {
  const problems = [],
    blocks = plan.blocks.map((block, i) => {
      const target = parsePercent(inputs?.[i]);
      if (target === null) problems.push(`„${block.name}“: bitte eine Zahl wie 12,5 eingeben.`);
      return { ...block, target: target ?? 0 };
    });
  const check = checkPlan(blocks);
  problems.push(...check.problems);
  const changes = blocks.flatMap((b, i) =>
    b.target === plan.blocks[i].target
      ? []
      : [`„${b.name}“ ${percentText(plan.blocks[i].target)} → ${percentText(b.target)}`]
  );
  return {
    targets: blocks.map((b) => b.target),
    sum: check.sum,
    problems,
    sumProblem: check.sumProblem,
    changes,
    ok: !problems.length && !check.sumProblem && changes.length > 0
  };
}

/** @brief Grund einer Änderung: eine Zeile, ohne Steuerzeichen, höchstens MAX_REASON Zeichen. Wirft sonst. */
export function checkReason(reason) {
  const out = String(reason ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (out.length > MAX_REASON) throw new Error(`Der Grund ist zu lang (höchstens ${MAX_REASON} Zeichen).`);
  if (/[\p{Cc}]/u.test(out)) throw new Error("Der Grund enthält Steuerzeichen.");
  return out;
}
