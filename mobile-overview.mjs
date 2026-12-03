/** @file mobile-overview.mjs
 * @brief Handy-App, Übersicht: Vermögen, Investment mit Depotansicht, Haushalt mit Rest und letzten Buchungen.
 * Nur lesen, alle Inhalte als Text.
 *
 * Große Summen (Vermögen, Investment) stehen verdeckt („••••• €“), bis man „Beträge zeigen“ tippt; nach 60 Sekunden
 * und beim Verlassen der App sind sie wieder verdeckt (Philipp, 03.12.2026). Die Depotansicht öffnet man bewusst je
 * Depot; dort stehen die Werte offen. Die Daten kommen geprüft aus handy-phone.mjs (investmentOf, householdOf).
 */
import { tag, action } from "./dom.mjs";
import { euros } from "./assistant.mjs";
import { householdOf, investmentOf } from "./handy-phone.mjs";

const HIDDEN = "••••• €",
  SHOW_FOR = 60_000;
const percent = (share) => share.toLocaleString("de-DE", { style: "percent", maximumFractionDigits: 1 });
/** Datum JJJJ-MM-TT als TT.MM.JJJJ, kurz als TT.MM. */
const dayText = (date, short = false) =>
  /^\d{4}-\d\d-\d\d/.test(date || "")
    ? `${date.slice(8, 10)}.${date.slice(5, 7)}.` + (short ? "" : date.slice(0, 4))
    : "";
const monthText = (value) => {
  const [y, m] = String(value).split("-").map(Number);
  return y ? new Date(y, m - 1, 1).toLocaleDateString("de-DE", { month: "long", year: "numeric" }) : "";
};
const signed = (cents) => (cents > 0 ? "+" : "") + euros(cents);

/**
 * @brief Verdrahtet die Übersicht.
 * @param show(id) zeigt einen Bereich der App ("overview" oder "depot"); die Leiste unten bleibt bei Übersicht
 * @return {draw(overview), hide(), wipe()}: hide verdeckt die Beträge wieder, wipe leert alles (Sperre)
 */
export function mountOverview(el, { show }) {
  let overview = null,
    revealed = false,
    timer = null,
    depot = "";

  /** Betrag auf der Startseite: verdeckt, bis „Beträge zeigen“ gedrückt ist. */
  function secret(node, cents) {
    node.textContent = revealed ? euros(cents) : HIDDEN;
    if (revealed) node.removeAttribute("aria-label");
    else node.setAttribute("aria-label", "Betrag verdeckt");
    node.classList.toggle("minus", revealed && cents < 0);
    return node;
  }
  function reveal(on) {
    revealed = on;
    clearTimeout(timer);
    if (on) timer = setTimeout(() => reveal(false), SHOW_FOR);
    el("reveal").setAttribute("aria-pressed", String(on));
    if (overview) drawStart();
  }
  el("reveal").onclick = () => reveal(!revealed);
  el("depot-back").onclick = () => {
    depot = "";
    show("overview");
  };

  function drawWealth(o) {
    secret(el("wealth-net"), o.wealth.net);
    el("wealth-kinds").replaceChildren(
      ...o.wealth.kinds.map((k) => {
        const row = tag("li");
        row.append(tag("span", k.name), secret(tag("b"), k.cents));
        return row;
      })
    );
    el("wealth-note").textContent = o.wealth.missing
      ? `Für ${o.wealth.missing} ${o.wealth.missing === 1 ? "Konto fehlt" : "Konten fehlt"} noch ein Stand.`
      : "";
  }

  /** Eine Zeile je Depot mit Farbkante wie die Kacheln am PC; „Positionen“ öffnet die Depotansicht. */
  function investRow(d, title, note, kind) {
    const row = tag("li", null, "invest-row invest-" + kind),
      head = tag("div", null, "invest-head");
    head.append(tag("span", title), secret(tag("b"), d.value));
    row.append(
      head,
      tag("small", [d.asOf ? "Stand " + dayText(d.asOf) : "ohne Stichtag", note].filter(Boolean).join(" · "))
    );
    if (d.positions.length) {
      const open = action(`Positionen (${d.positions.length})`, () => openDepot(title));
      open.className = "link";
      open.setAttribute("aria-label", `${title}: ${d.positions.length} Positionen ansehen`);
      row.append(open);
    }
    return row;
  }
  /** Alle Depots der Übersicht mit Anzeigenamen; Kinderdepots als „Depot Name“. */
  function depotsOf(invest) {
    if (!invest) return [];
    return [
      ...invest.depots.map((d) => ({ d, title: d.name, note: "", kind: d.name.toLowerCase() })),
      ...(invest.crypto ? [{ d: invest.crypto, title: "Krypto", note: "", kind: "krypto" }] : []),
      ...invest.children.map((c) => ({
        d: c,
        title: "Depot " + c.name,
        note: c.counted ? "zählt mit" : "zählt nicht mit",
        kind: "child"
      }))
    ];
  }
  function drawInvestment(o) {
    const invest = investmentOf(o),
      all = depotsOf(invest),
      empty = !all.length;
    if (empty || invest.total === null) el("invest-total").textContent = "";
    else secret(el("invest-total"), invest.total);
    el("invest-sum").textContent = empty
      ? ""
      : "Gesamt aus " +
        all
          .filter(({ d, kind }) => kind !== "child" || d.counted)
          .map(({ title }) => title)
          .join(", ");
    el("invest-rows").replaceChildren(...all.map(({ d, title, note, kind }) => investRow(d, title, note, kind)));
    el("invest-note").textContent = !invest
      ? "Investment kommt mit der nächsten Übersicht vom PC (am PC unter Einstellungen › Handy-App „Mit Handys abgleichen“)."
      : empty
        ? "Am PC ist noch kein Depotstand und kein Krypto-Stand eingelesen."
        : invest.otherCurrency
          ? `Krypto fehlt in der Summe: CoinTracking rechnet in ${invest.otherCurrency}.`
          : "";
  }

  /** Depotansicht (nur lesen): alle Positionen mit Wert, Anteil und Gewinn/Verlust, falls vom PC bekannt. */
  function drawDepot() {
    const found = depotsOf(investmentOf(overview)).find((x) => x.title === depot);
    if (!found) {
      depot = "";
      show("overview");
      return;
    }
    const { d, title, note } = found;
    el("depot-title").textContent = title;
    el("depot-meta").textContent = [
      d.asOf ? "Stand " + dayText(d.asOf) : "ohne Stichtag",
      d.positions.length === 1 ? "1 Position" : d.positions.length + " Positionen",
      note
    ]
      .filter(Boolean)
      .join(" · ");
    el("depot-total").textContent = euros(d.value);
    el("depot-rows").replaceChildren(
      ...d.positions.map((p) => {
        const row = tag("li"),
          info = tag("small");
        row.append(tag("span", p.name), tag("b", euros(p.value)));
        if (p.share !== null) info.append(percent(p.share) + " von " + title);
        if (p.gain !== null) {
          if (p.share !== null) info.append(" · ");
          info.append(tag("span", "G/V " + signed(p.gain), p.gain < 0 ? "minus" : p.gain > 0 ? "plus" : ""));
        }
        if (info.childNodes.length) row.append(info);
        return row;
      })
    );
  }
  function openDepot(title) {
    depot = title;
    drawDepot();
    show("depot");
    globalThis.scrollTo?.(0, 0);
  }

  /** Haushalt: je Gruppe Ist, Plan und Rest (rot, wenn überzogen), Rest des Monats, letzte Buchungen. */
  function drawHousehold(o) {
    const house = householdOf(o),
      spend = house.rows.filter((r) => r.kind === "Ausgabe");
    el("house-title").textContent = "Haushalt im " + monthText(house.month);
    const rest = el("house-rest");
    rest.textContent =
      house.spend.rest < 0 ? "Überzogen um " + euros(-house.spend.rest) : "Rest im Monat " + euros(house.spend.rest);
    rest.className = "house-rest" + (house.spend.rest < 0 ? " minus" : "");
    el("house-total").textContent =
      `Ausgaben bisher ${euros(house.spend.actual)} von geplant ${euros(house.spend.plan)}` +
      (house.income.plan
        ? ` · Einnahmen ${euros(house.income.actual)} von geplant ${euros(house.income.plan)}`
        : house.income.actual
          ? ` · Einnahmen ${euros(house.income.actual)}`
          : "");
    el("house-rows").replaceChildren(
      ...spend.map((r) => {
        const row = tag("li", null, "bar-row"),
          head = tag("div"),
          track = tag("div", null, "track"),
          fill = tag("i");
        head.append(
          tag("span", r.name),
          tag("b", (r.actual === null ? "–" : euros(r.actual)) + (r.plan ? " / " + euros(r.plan) : ""))
        );
        fill.style.width = Math.min(100, r.plan ? (100 * (r.actual || 0)) / r.plan : r.actual ? 100 : 0) + "%";
        if (r.rest !== null && r.rest < 0) fill.className = "over";
        track.append(fill);
        row.append(head, track);
        row.append(
          r.rest === null
            ? tag("small", "ohne Plan")
            : r.rest < 0
              ? tag("small", "überzogen um " + euros(-r.rest), "minus")
              : tag("small", "Rest " + euros(r.rest))
        );
        return row;
      })
    );
    el("house-bookings-box").hidden = !house.bookings?.length;
    el("house-bookings").replaceChildren(
      ...(house.bookings || []).map((b) => {
        const row = tag("li");
        row.append(
          tag("span", dayText(b.date, true) + " · " + b.name),
          tag("b", (b.kind === "Einnahme" ? "+" : "−") + euros(b.cents), b.kind === "Einnahme" ? "plus" : ""),
          tag("small", b.group || "ohne Gruppe")
        );
        return row;
      })
    );
  }

  function drawStart() {
    drawWealth(overview);
    drawInvestment(overview);
  }
  return {
    /** Zeichnet die Übersicht (oder leert sie ohne Übersicht vom PC); eine offene Depotansicht wird aufgefrischt. */
    draw(o) {
      overview = o;
      el("wealth-card").hidden = el("house-card").hidden = el("invest-card").hidden = !o;
      el("reveal").hidden = !o;
      if (!o) return;
      drawStart();
      drawHousehold(o);
      if (depot) drawDepot();
    },
    /** Beträge wieder verdecken (beim Verlassen der App). */
    hide() {
      reveal(false);
    },
    /** Alles leeren, etwa beim Sperren: nichts bleibt im Dokument stehen. */
    wipe() {
      overview = null;
      depot = "";
      revealed = false;
      clearTimeout(timer);
      el("reveal").setAttribute("aria-pressed", "false");
      for (const id of ["wealth-kinds", "invest-rows", "house-rows", "house-bookings", "depot-rows"])
        el(id).replaceChildren();
      for (const id of [
        "wealth-net",
        "wealth-note",
        "invest-total",
        "invest-sum",
        "invest-note",
        "house-title",
        "house-rest",
        "house-total",
        "depot-title",
        "depot-meta",
        "depot-total"
      ])
        el(id).textContent = "";
    }
  };
}
