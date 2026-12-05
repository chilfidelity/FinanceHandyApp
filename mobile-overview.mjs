/** @file mobile-overview.mjs
 * @brief Handy-App, Übersicht: Vermögen, Investment mit Depotansicht, Haushalt mit Rest und letzten Buchungen.
 * Nur lesen, alle Inhalte als Text. Haushalt mit Monatswechsel und Balken statt Sätzen (Philipp, 05.12.2026).
 *
 * Große Summen (Vermögen, Investment) stehen verdeckt („••••• €“), bis man „Beträge zeigen“ tippt; nach 60 Sekunden
 * und beim Verlassen der App sind sie wieder verdeckt (Philipp, 03.12.2026). Die Depotansicht öffnet man bewusst je
 * Depot; dort stehen die Werte offen. Die Daten kommen geprüft aus handy-phone.mjs (investmentOf, householdOf).
 */
import { tag, action } from "./dom.mjs";
import { euros } from "./assistant.mjs";
import { householdOf, investmentOf, monthsOf } from "./handy-phone.mjs";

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
    depot = "",
    month = ""; // im Haushalt gezeigter Monat, leer = laufender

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
  // Monat wechseln: ‹ älter, › neuer; die Monate kommen vom PC (Übersicht ab Fassung 5).
  const step = (by) => {
    const months = monthsOf(overview),
      at = months.indexOf(month || overview?.month);
    if (at < 0 || !months[at + by]) return;
    month = months[at + by];
    drawHousehold(overview);
  };
  el("house-prev").onclick = () => step(-1);
  el("house-next").onclick = () => step(1);
  el("house-info").onclick = () => {
    const open = el("house-info-text").hidden;
    el("house-info-text").hidden = !open;
    el("house-info").setAttribute("aria-expanded", String(open));
  };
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

  /**
   * Ein Balken: Ist gegen Plan auf einen Blick (Philipp, 05.12.2026: Grafik statt Satz, Zahlen dürfen dabeistehen).
   * today: Anteil des Monats, der schon vorbei ist (senkrechter Strich), nur im laufenden Monat.
   */
  function meter({ name, actual, plan, income = false, today = null, big = false }) {
    const row = tag("li", null, "bar-row" + (big ? " meter" : "")),
      head = tag("div"),
      track = tag("div", null, "track"),
      fill = tag("i"),
      over = !income && plan > 0 && (actual || 0) > plan;
    head.append(
      tag("span", name),
      tag("b", (actual === null ? "–" : euros(actual)) + (plan ? " / " + euros(plan) : ""))
    );
    fill.style.width = Math.min(100, plan ? (100 * (actual || 0)) / plan : actual ? 100 : 0) + "%";
    fill.className = over ? "over" : income ? "in" : "";
    track.append(fill);
    if (today !== null && plan) {
      const mark = tag("span", null, "today");
      mark.style.left = Math.round(today * 100) + "%";
      mark.title = "heute";
      track.append(mark);
    }
    row.append(head, track);
    // Der große Ausgaben-Balken braucht keinen kleinen Rest: der steht schon groß darüber.
    if (big && !income) return row;
    const rest = plan ? plan - (actual || 0) : null;
    if (income) {
      if (rest !== null && rest > 0) row.append(tag("small", "noch " + euros(rest) + " erwartet"));
      else if (rest !== null && rest < 0) row.append(tag("small", "+" + euros(-rest) + " über Plan", "plus"));
    } else
      row.append(
        rest === null
          ? tag("small", "ohne Plan")
          : rest < 0
            ? tag("small", "überzogen um " + euros(-rest), "minus")
            : tag("small", "Rest " + euros(rest))
      );
    return row;
  }

  /** Haushalt eines Monats (‹ › blättert): Rest groß, Ausgaben und Einnahmen als Balken, je Gruppe ein Balken. */
  function drawHousehold(o) {
    const months = monthsOf(o);
    if (!months.includes(month)) month = o.month;
    const house = householdOf(o, month),
      spend = house.rows.filter((r) => r.kind === "Ausgabe"),
      at = months.indexOf(house.month);
    el("house-title").textContent = monthText(house.month);
    el("house-prev").disabled = at <= 0;
    el("house-next").disabled = at < 0 || at >= months.length - 1;
    // Anteil des Monats, der schon vorbei ist: nur im laufenden Monat.
    const now = new Date(),
      running = house.current && house.month === now.toISOString().slice(0, 7),
      today = running ? now.getDate() / new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() : null;
    const rest = el("house-rest");
    rest.textContent =
      house.spend.rest < 0
        ? "Überzogen um " + euros(-house.spend.rest)
        : (running ? "Rest im Monat " : "Übrig ") + euros(house.spend.rest);
    rest.className = "house-rest" + (house.spend.rest < 0 ? " minus" : "");
    el("house-meters").replaceChildren(
      meter({ name: "Ausgaben", actual: house.spend.actual, plan: house.spend.plan, today, big: true }),
      ...(house.income.plan || house.income.actual
        ? [
            meter({
              name: "Einnahmen",
              actual: house.income.actual,
              plan: house.income.plan,
              income: true,
              today,
              big: true
            })
          ]
        : [])
    );
    el("house-rows").replaceChildren(...spend.map((r) => meter({ ...r, today })));
    el("house-bookings-box").hidden = !house.current || !house.bookings?.length;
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
      month = "";
      revealed = false;
      clearTimeout(timer);
      el("reveal").setAttribute("aria-pressed", "false");
      for (const id of ["wealth-kinds", "invest-rows", "house-meters", "house-rows", "house-bookings", "depot-rows"])
        el(id).replaceChildren();
      for (const id of [
        "wealth-net",
        "wealth-note",
        "invest-total",
        "invest-sum",
        "invest-note",
        "house-title",
        "house-rest",
        "depot-title",
        "depot-meta",
        "depot-total"
      ])
        el(id).textContent = "";
    }
  };
}
