/** @file mobile-overview.mjs
 * @brief Handy-App, Übersicht: Vermögen, Investment je Depot mit Sprung in den Bereich Investment, Haushalt mit Rest
 * und letzten Buchungen. Nur lesen, alle Inhalte als Text. Haushalt mit Monatswechsel und Balken statt Sätzen
 * (Philipp, 05.12.2026).
 *
 * Große Summen (Vermögen, Investment) stehen verdeckt („••••• €“), bis man „Beträge zeigen“ tippt; nach 60 Sekunden
 * und beim Verlassen der App sind sie wieder verdeckt (Philipp, 03.12.2026). Den Bereich Investment (mobile-invest.mjs,
 * Depot, Markt, Watchlist, Zielplan) öffnet man bewusst; dort stehen die Werte offen. Die Daten kommen geprüft aus
 * handy-phone.mjs (investmentOf, householdOf).
 */
import { tag, action } from "./dom.mjs";
import { euros } from "./assistant.mjs";
import { householdOf, investmentOf, monthsOf } from "./handy-phone.mjs";

const HIDDEN = "••••• €",
  SHOW_FOR = 60_000;
/** Datum JJJJ-MM-TT als TT.MM.JJJJ, kurz als TT.MM. */
const dayText = (date, short = false) =>
  /^\d{4}-\d\d-\d\d/.test(date || "")
    ? `${date.slice(8, 10)}.${date.slice(5, 7)}.` + (short ? "" : date.slice(0, 4))
    : "";
const monthText = (value) => {
  const [y, m] = String(value).split("-").map(Number);
  return y ? new Date(y, m - 1, 1).toLocaleDateString("de-DE", { month: "long", year: "numeric" }) : "";
};

/**
 * @brief Verdrahtet die Übersicht.
 * @param openInvest(segment, depot) öffnet den Bereich Investment mit Reiter ("depot", "market", "watch", "plan")
 *   und bei „depot“ wahlweise einem Depot (Anzeigename)
 * @return {draw(overview), hide(), wipe()}: hide verdeckt die Beträge wieder, wipe leert alles (Sperre)
 */
export function mountOverview(el, { openInvest }) {
  let overview = null,
    revealed = false,
    timer = null,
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
    el("reveal").textContent = on ? "Verbergen" : "Beträge zeigen";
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
  // Abkürzungen in den Bereich Investment: ein Tipp je Ansicht statt einer langen Seite.
  for (const code of ["depot", "market", "watch", "plan"]) el("open-" + code).onclick = () => openInvest(code);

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

  /** Eine Zeile je Depot mit Farbkante wie die Kacheln am PC; „Positionen“ öffnet das Depot im Bereich Investment. */
  function investRow(d, title, note, kind) {
    const row = tag("li", null, "invest-row invest-" + kind),
      head = tag("div", null, "invest-head");
    head.append(tag("span", title), secret(tag("b"), d.value));
    row.append(
      head,
      tag("small", [d.asOf ? "Stand " + dayText(d.asOf) : "ohne Stichtag", note].filter(Boolean).join(" · "))
    );
    if (d.positions.length) {
      const open = action(`Positionen (${d.positions.length})`, () => openInvest("depot", title));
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

  /**
   * Ein Balken: Ist gegen Plan auf einen Blick (Philipp, 05.12.2026: Grafik statt Satz, Zahlen dürfen dabeistehen).
   * today: Anteil des Monats, der schon vorbei ist, nur im laufenden Monat. Gepunkteter Strich (am PC heißt ein
   * durchgezogener Strich „Plan“), an den großen Balken mit dem Wort „heute“ darunter (Review 14.12.2026).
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
    row.append(head, track);
    if (today !== null && plan) {
      const mark = tag("span", null, "today"),
        at = Math.round(today * 100) + "%";
      mark.style.left = at;
      mark.title = "heute";
      track.append(mark);
      if (big) {
        const scale = tag("div", null, "today-scale"),
          label = tag("span", "heute");
        label.style.left = Math.round(Math.min(0.94, Math.max(0.06, today)) * 100) + "%"; // bleibt im Kasten
        scale.setAttribute("aria-hidden", "true"); // nur fürs Auge; Ist und Plan stehen als Zahl darüber
        scale.append(label);
        row.append(scale);
      }
    }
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
      // Sparen & Anlage ist kein Verbrauch: eigener Balken oben statt einer Zeile unter den Ausgaben.
      spend = house.rows.filter((r) => r.kind === "Ausgabe" && r.group !== "sparen"),
      at = months.indexOf(house.month);
    el("house-title").textContent = monthText(house.month);
    el("house-prev").disabled = at <= 0;
    el("house-next").disabled = at < 0 || at >= months.length - 1;
    // Anteil des Monats, der schon vorbei ist: nur im laufenden Monat (nach der Uhr des Handys, nicht UTC).
    const now = new Date(),
      phoneMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`,
      running = house.current && house.month === phoneMonth,
      today = running ? now.getDate() / new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() : null;
    // Die Übersicht schreibt nur der PC: Ist sie aus einem älteren Monat, sagt das Handy es, statt alte Zahlen als
    // „diesen Monat“ zu zeigen.
    const stale = el("house-stale");
    stale.hidden = !o.month || o.month >= phoneMonth;
    stale.textContent = stale.hidden
      ? ""
      : `Stand vom PC aus ${monthText(o.month)}. Für ${monthText(phoneMonth)} die App am PC öffnen, dann gleicht sie ab.`;
    const rest = el("house-rest");
    // Im laufenden Monat ist vieles (Miete, Versicherungen) schon zu Anfang abgebucht: kein Urteil „überzogen“.
    rest.textContent =
      house.spend.rest < 0
        ? (running ? "Bisher über Plan um " : "Überzogen um ") + euros(-house.spend.rest)
        : (running ? "Rest im Monat " : "Übrig ") + euros(house.spend.rest);
    rest.className = "house-rest" + (house.spend.rest < 0 ? " minus" : "");
    // Monatsergebnis: gleicht etwa Weihnachtsgeld höhere Ausgaben aus? Ohne Sparen & Anlage.
    const net = el("house-net");
    net.hidden = house.net === null;
    net.replaceChildren();
    if (house.net !== null)
      net.append(
        running ? "Monatsergebnis bisher " : "Monatsergebnis ",
        tag("b", (house.net < 0 ? "−" : "+") + euros(Math.abs(house.net)), house.net < 0 ? "minus" : "plus"),
        tag("small", " Einnahmen minus Ausgaben, ohne Sparen")
      );
    el("house-meters").replaceChildren(
      meter({ name: "Ausgaben", actual: house.spend.actual, plan: house.spend.plan, today, big: true }),
      ...(house.saved.plan || house.saved.actual
        ? [meter({ name: "Sparen & Anlage", actual: house.saved.actual, plan: house.saved.plan, income: true, today })]
        : []),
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
    el("house-oneoffs-box").hidden = !house.oneOffs.length;
    el("house-oneoffs").replaceChildren(
      ...house.oneOffs.map((b) => {
        const row = tag("li");
        row.append(
          tag("span", dayText(b.date, true) + " · " + b.name),
          tag("b", (b.kind === "Einnahme" ? "+" : "−") + euros(b.cents), b.kind === "Einnahme" ? "plus" : ""),
          tag("small", b.group || "ohne Gruppe")
        );
        return row;
      })
    );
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
    /** Zeichnet die Übersicht (oder leert sie ohne Übersicht vom PC). */
    draw(o) {
      overview = o;
      el("wealth-card").hidden = el("house-card").hidden = el("invest-card").hidden = !o;
      el("reveal").hidden = !o;
      if (!o) return;
      drawStart();
      drawHousehold(o);
    },
    /** Beträge wieder verdecken (beim Verlassen der App). */
    hide() {
      reveal(false);
    },
    /** Alles leeren, etwa beim Sperren: nichts bleibt im Dokument stehen. */
    wipe() {
      overview = null;
      month = "";
      revealed = false;
      clearTimeout(timer);
      el("reveal").setAttribute("aria-pressed", "false");
      el("reveal").textContent = "Beträge zeigen";
      for (const id of ["wealth-kinds", "invest-rows", "house-meters", "house-rows", "house-bookings", "house-oneoffs"])
        el(id).replaceChildren();
      el("house-stale").textContent = "";
      for (const id of [
        "wealth-net",
        "wealth-note",
        "invest-total",
        "invest-sum",
        "invest-note",
        "house-title",
        "house-rest"
      ])
        el(id).textContent = "";
    }
  };
}
