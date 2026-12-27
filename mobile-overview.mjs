/** @file mobile-overview.mjs
 * @brief Handy-App, Übersicht (Gesamtvermögen als eine Zahl) und Bereich Haushalt (Rest, Balken, letzte Buchungen,
 * Konten und weitere Werte). Nur lesen, alle Inhalte als Text. Depot, Krypto und Anlagen stehen nur im Bereich
 * Investment (mobile-invest.mjs), Haushaltszahlen nur hier (Philipp, 14.12.2026: „sauber getrennt“). Haushalt mit
 * Monatswechsel und Balken statt Sätzen (Philipp, 05.12.2026).
 *
 * Große Summen (Vermögen, Konten und weitere Werte) stehen verdeckt („••••• €“), bis man „Beträge zeigen“ tippt; nach
 * 60 Sekunden und beim Verlassen der App sind sie wieder verdeckt (Philipp, 03.12.2026). Die Daten kommen geprüft aus
 * handy-phone.mjs (householdOf, wealthOf).
 */
import { tag } from "./dom.mjs";
import { euros } from "./assistant.mjs";
import { householdOf, monthsOf, toolsOf, wealthOf } from "./handy-phone.mjs";

const HIDDEN = "••••• €",
  SHOW_FOR = 60_000,
  REVEALS = ["reveal", "assets-reveal"]; // je Bereich ein Knopf, beide schalten dasselbe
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
 * @brief Verdrahtet Übersicht und Haushalt.
 * @return {draw(overview), hide(), wipe()}: hide verdeckt die Beträge wieder, wipe leert alles (Sperre)
 */
export function mountOverview(el) {
  let overview = null,
    revealed = false,
    timer = null,
    month = ""; // im Haushalt gezeigter Monat, leer = laufender

  /** Große Summe: verdeckt, bis „Beträge zeigen“ gedrückt ist. */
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
    drawReveals();
    if (overview) drawWealth(overview);
  }
  function drawReveals() {
    for (const id of REVEALS) {
      el(id).setAttribute("aria-pressed", String(revealed));
      el(id).textContent = revealed ? "Verbergen" : "Beträge zeigen";
    }
  }
  for (const id of REVEALS) el(id).onclick = () => reveal(!revealed);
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
  /** Übersicht: nur das Gesamtvermögen. Haushalt: die Arten ohne Depot, Krypto und Anlagen. */
  function drawWealth(o) {
    const wealth = wealthOf(o);
    secret(el("wealth-net"), wealth.net);
    el("wealth-note").textContent = wealth.missing
      ? `Für ${wealth.missing} ${wealth.missing === 1 ? "Konto fehlt" : "Konten fehlt"} noch ein Stand.`
      : "";
    el("assets-card").hidden = !wealth.household.length;
    el("assets-rows").replaceChildren(
      ...wealth.household.map((k) => {
        const row = tag("li");
        row.append(tag("span", k.name), secret(tag("b"), k.cents));
        return row;
      })
    );
  }

  /** Eigene Funktionen vom PC: zugeklappt, damit Beträge erst nach dem Antippen zu sehen sind. */
  function drawTools(o) {
    const tools = toolsOf(o),
      open = new Set([...el("tools-rows").querySelectorAll("details[open]")].map((d) => d.dataset.name)),
      // Eine Auswahl bleibt beim Neuzeichnen stehen, solange es sie gibt.
      picked = new Map([...el("tools-rows").querySelectorAll("select")].map((s) => [s.dataset.name, s.value]));
    el("tools-card").hidden = !tools.length;
    el("tools-rows").replaceChildren(
      ...tools.map((t) => {
        const box = tag("details", null, "tool-result"),
          head = tag("summary", t.name);
        box.dataset.name = t.name;
        box.open = open.has(t.name);
        if (t.alarm) head.append(tag("span", "Grenze erreicht", "tool-alarm"));
        const output = tag("div"),
          show = (lines) => output.replaceChildren(...lines.map((text) => tag("p", text)));
        output.setAttribute("role", "status");
        box.append(head);
        if (t.choices.length) {
          const label = tag("label", t.ask),
            select = tag("select");
          select.dataset.name = t.name;
          select.append(
            ...[...(t.lines.length ? ["Vorgabe"] : []), ...t.choices.map((c) => c.label)].map((text) =>
              tag("option", text)
            )
          );
          const pick = () => show(t.choices.find((c) => c.label === select.value)?.lines || t.lines);
          if ([...select.options].some((o) => o.value === picked.get(t.name))) select.value = picked.get(t.name);
          select.onchange = pick;
          label.append(select);
          box.append(label);
          pick();
        } else show(t.lines);
        box.append(output);
        return box;
      })
    );
  }

  /**
   * Ein Balken: Ist gegen Plan auf einen Blick (Philipp, 05.12.2026: Grafik statt Satz, Zahlen dürfen dabeistehen).
   * Der volle Balken ist der Plan. Ist mehr ausgegeben, reicht der Balken bis zum Ist: Ein durchgezogener Strich mit
   * dem Wort „Plan“ zeigt die Grenze, der Teil dahinter ist rot (bei Einnahmen grün), wie am PC.
   * today: Anteil des Monats, der schon vorbei ist, nur im laufenden Monat und nur an den großen Balken, immer mit dem
   * Wort „heute“ (Philipp, 27.12.2026: Der Strich ohne Wort an den kleinen Balken war nicht zu verstehen).
   */
  function meter({ name, actual, plan, income = false, today = null, big = false }) {
    const row = tag("li", null, "bar-row" + (big ? " meter" : "")),
      head = tag("div"),
      track = tag("div", null, "track"),
      fill = tag("i", null, income ? "in" : ""),
      over = plan > 0 && (actual || 0) > plan,
      share = Math.round((100 * (plan || 0)) / Math.max(1, actual || 0)); // Lage der Plan-Marke, wenn überzogen
    head.append(
      tag("span", name),
      tag("b", (actual === null ? "–" : euros(actual)) + (plan ? " / " + euros(plan) : ""))
    );
    fill.style.width = (over ? share : plan ? (100 * (actual || 0)) / plan : actual ? 100 : 0) + "%";
    track.append(fill);
    row.append(head, track);
    if (over) {
      const beyond = tag("i", null, "beyond " + (income ? "in" : "over"));
      beyond.style.left = share + "%";
      track.append(beyond);
    }
    const at = over ? share / 100 : big && plan ? today : null;
    if (at !== null) {
      const mark = tag("span", null, over ? "plan-mark" : "today"),
        scale = tag("div", null, "today-scale"),
        label = tag("span", over ? "Plan" : "heute");
      mark.style.left = Math.round(at * 100) + "%";
      label.style.left = Math.round(Math.min(0.94, Math.max(0.06, at)) * 100) + "%"; // bleibt im Kasten
      scale.setAttribute("aria-hidden", "true"); // nur fürs Auge; Ist und Plan stehen als Zahl darüber
      scale.append(label);
      track.append(mark);
      row.append(scale);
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
        tag("b", (house.net < 0 ? "-" : "+") + euros(Math.abs(house.net)), house.net < 0 ? "minus" : "plus"),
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
    // Ein Satz statt Rätselraten: was der volle Balken und der Strich bedeuten.
    el("house-legend").textContent =
      "Voller Balken = Plan." + (today === null ? "" : " Strich „heute“ = so weit ist der Monat.");
    el("house-rows").replaceChildren(...spend.map((r) => meter(r)));
    el("house-oneoffs-box").hidden = !house.oneOffs.length;
    el("house-oneoffs").replaceChildren(
      ...house.oneOffs.map((b) => {
        const row = tag("li");
        row.append(
          tag("span", dayText(b.date, true) + " · " + b.name),
          tag("b", (b.kind === "Einnahme" ? "+" : "-") + euros(b.cents), b.kind === "Einnahme" ? "plus" : ""),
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
          tag("b", (b.kind === "Einnahme" ? "+" : "-") + euros(b.cents), b.kind === "Einnahme" ? "plus" : ""),
          tag("small", b.group || "ohne Gruppe")
        );
        return row;
      })
    );
  }

  return {
    /** Zeichnet Übersicht und Haushalt (oder leert sie ohne Übersicht vom PC). */
    draw(o) {
      overview = o;
      el("wealth-card").hidden = el("house-card").hidden = el("assets-card").hidden = !o;
      el("reveal").hidden = !o;
      drawTools(o);
      if (!o) return;
      drawWealth(o);
      drawHousehold(o);
    },
    /** Beträge wieder verdecken (beim Verlassen der App). */
    hide() {
      reveal(false);
      for (const box of el("tools-rows").querySelectorAll("details")) box.open = false;
    },
    /** Alles leeren, etwa beim Sperren: nichts bleibt im Dokument stehen. */
    wipe() {
      overview = null;
      month = "";
      revealed = false;
      clearTimeout(timer);
      drawReveals();
      for (const id of ["tools-rows", "assets-rows", "house-meters", "house-rows", "house-bookings", "house-oneoffs"])
        el(id).replaceChildren();
      el("house-stale").textContent = "";
      for (const id of ["wealth-net", "wealth-note", "house-title", "house-rest", "house-net"]) el(id).textContent = "";
    }
  };
}
