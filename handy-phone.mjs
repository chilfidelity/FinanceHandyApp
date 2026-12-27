/** @file handy-phone.mjs
 * @brief Abgleich auf dem Handy: koppeln, Einträge sammeln, senden, Übersicht und Journale lesen. Ohne DOM.
 *
 * Ablage (kv) und Austauschordner (store) werden übergeben: im Browser IndexedDB und Google Drive, in Tests
 * Speicherattrappen. Der Schlüssel liegt nur als nicht exportierbarer CryptoKey in der Ablage. Auch lokal liegen
 * Übersicht, Journale und die Warteschlange nur verschlüsselt. Was nicht gesendet werden konnte, bleibt in der
 * Warteschlange und geht beim nächsten Mal mit.
 */
import {
  OVERVIEW,
  MAX_UPLOAD,
  MAX_ENTRIES,
  checkJournal,
  encode64,
  importHandyKey,
  journalName,
  keyId,
  newDeviceId,
  nextNumber,
  openFile,
  parseName,
  readPairingCode,
  sealFile,
  sealedKeyId,
  uploadName
} from "./handy-sync.mjs";
import { addText, changeItem, checkItem, mergeItems, monotonicClock } from "./shopping.mjs";
import { checkCash } from "./cash.mjs";
import { KINDS } from "./security-names.mjs";
import { checkTaskText } from "./assistant.mjs";
import { checkReason, investViewsOf, planChange } from "./handy-invest-view.mjs";
import { checkPhoneReport } from "./handy-market.mjs";

const QUEUE = "lokal:warteschlange",
  CACHE = "lokal:journale";

/**
 * Große Belegfotos werden vor dem Hochladen verkleinert (03.12.2026): Handyfotos haben oft 4 bis 10 MB; ab 4 MB
 * müsste Drive in Teilen hochladen, und über das Mobilnetz dauert es lange. Ab PHOTO_LIMIT Bytes wird die längere
 * Seite auf PHOTO_EDGE Pixel begrenzt (für Kassenbons und Bescheide gut lesbar). PDFs bleiben unverändert.
 */
export const PHOTO_LIMIT = 3 * 1024 * 1024,
  PHOTO_EDGE = 3000;

/**
 * @brief Zielgröße eines Belegfotos: unverändert unter der Grenze oder wenn es schon klein genug ist, sonst die längere
 * Seite auf edge Pixel, Seitenverhältnis gleich.
 * @return null (nichts tun) oder {width, height}
 */
export function photoTarget({ type, size, width, height }, edge = PHOTO_EDGE) {
  if (!/^image\/(?:jpeg|png|webp)$/.test(type || "") || !(size > PHOTO_LIMIT)) return null;
  const longest = Math.max(width, height);
  if (!(longest > 0)) return null;
  const scale = Math.min(1, edge / longest);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const INVEST_DEPOTS = 8,
  INVEST_POSITIONS = 60,
  BOOKINGS = 15,
  // Budgetgruppe „Sparen & Anlage“ (plan-actual.mjs): kein Verbrauch.
  SAVING = "sparen";
const cents = (v) => (Number.isSafeInteger(v) ? v : null),
  clean = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : ""),
  day = (v) => (typeof v === "string" && /^\d{4}-\d\d-\d\d/.test(v) ? v.slice(0, 10) : "");
function investDepot(d, name = clean(d?.name, 40)) {
  const value = cents(d?.value);
  if (value === null || !name) return null;
  const positions = (Array.isArray(d.positions) ? d.positions : []).slice(0, INVEST_POSITIONS).flatMap((p) => {
    const worth = cents(p?.value),
      label = clean(p?.name, 80);
    return worth === null || !label
      ? []
      : [
          {
            name: label,
            value: worth,
            share: Number.isFinite(p.share) ? Math.min(1, Math.max(0, p.share)) : null,
            gain: cents(p.gain), // erst ab Fassung 3 der Übersicht, sonst null
            // Anlageform und Währung als Tags, nur wenn bekannt; ältere Übersichten haben sie nicht.
            ...(KINDS.includes(p.kind) ? { kind: p.kind } : {}),
            // Stückzahl eines Kryptowerts, ab Fassung 9.
            ...(Number.isFinite(p.amount) && p.amount > 0 ? { amount: p.amount } : {}),
            ...(typeof p.currency === "string" && /^[A-Z]{3}$/.test(p.currency) ? { currency: p.currency } : {})
          }
        ];
  });
  return { name, value, asOf: day(d.asOf), positions };
}

/**
 * @brief Haushalt aus der Übersicht vom PC, geprüft für die Anzeige: je Gruppe Plan, Ist und Rest (Plan − Ist,
 * negativ = überzogen), Summen für Ausgaben und Einnahmen und die letzten Buchungen (null bei einer Übersicht vor
 * Fassung 3). Unlesbare Zeilen fallen einzeln weg. month wählt einen früheren Monat aus overview.months (ab Fassung 5);
 * unbekannt oder leer = aktueller Monat. Buchungen gibt es nur für den aktuellen Monat.
 * Die Gruppe „Sparen & Anlage“ (group "sparen") ist wie am PC kein Verbrauch: Sie fehlt in spend und income und steht
 * in saved (Philipp, 08.12.2026: Haushalt am Handy „komplett falsch“, weil Sparrate und Tagesgeld mitzählten).
 * @return {month, current, rows: [{kind, group, name, plan, actual, rest}], spend: {plan, actual, rest},
 *   income: {plan, actual}, net: Cent oder null, saved: {plan, actual}, oneOffs: [{date, name, cents, kind, group}],
 *   bookings: [{date, name, cents, kind, group}] oder null}
 */
export function householdOf(overview, month = "") {
  // Ab Fassung 5 liegen die letzten Monate bei; ohne Wahl oder bei älterem PC der laufende Monat.
  const picked = month && (Array.isArray(overview?.months) ? overview.months : []).find((m) => m?.month === month);
  const source = picked ? picked.household : overview?.household;
  const rows = (Array.isArray(source) ? source : []).flatMap((r) => {
    const plan = cents(r?.plan) ?? 0,
      actual = cents(r?.actual),
      name = clean(r?.name, 60);
    if (!name || !["Ausgabe", "Einnahme"].includes(r.kind)) return [];
    return [{ kind: r.kind, group: clean(r.group, 30), name, plan, actual, rest: plan ? plan - (actual || 0) : null }];
  });
  const sum = (kind, key, saving = false) =>
    rows.filter((r) => r.kind === kind && (r.group === SAVING) === saving).reduce((s, r) => s + (r[key] || 0), 0);
  const spend = { plan: sum("Ausgabe", "plan"), actual: sum("Ausgabe", "actual") };
  const shown = picked ? month : typeof overview?.month === "string" ? overview.month : "";
  // Ab Fassung 7: große Einzelposten, die im Ist fehlen; hier nur die des gezeigten Monats.
  const oneOffs = (Array.isArray(overview?.oneOffs) ? overview.oneOffs : []).flatMap((b) => {
    const amount = cents(b?.cents),
      date = day(b?.date);
    return amount === null || !date || date.slice(0, 7) !== shown
      ? []
      : [
          {
            date,
            name: clean(b.name, 40) || "Buchung",
            cents: amount,
            kind: b.kind === "Einnahme" ? "Einnahme" : "Ausgabe",
            group: clean(b.group, 60)
          }
        ];
  });
  const bookings = Array.isArray(overview?.bookings)
    ? overview.bookings.slice(0, BOOKINGS).flatMap((b) => {
        const amount = cents(b?.cents),
          date = day(b?.date);
        return amount === null || !date
          ? []
          : [
              {
                date,
                name: clean(b.name, 40) || "Buchung",
                cents: amount,
                kind: b.kind === "Einnahme" ? "Einnahme" : "Ausgabe",
                group: clean(b.group, 60)
              }
            ];
      })
    : null;
  const income = { plan: sum("Einnahme", "plan"), actual: sum("Einnahme", "actual") };
  return {
    month: shown,
    current: !picked || month === overview?.month,
    rows,
    spend: { ...spend, rest: spend.plan - spend.actual },
    income,
    // Monatsergebnis (ab Fassung 8 abschaltbar): Einnahmen minus Ausgaben, ohne Sparen & Anlage; null ohne Buchung.
    net:
      overview?.householdOptions?.monthResult === false || !rows.some((r) => r.actual !== null)
        ? null
        : income.actual - spend.actual,
    // Gespart = Einzahlungen in Sparen & Anlage minus Entnahmen daraus.
    saved: {
      plan: sum("Ausgabe", "plan", true),
      actual: sum("Ausgabe", "actual", true) - sum("Einnahme", "actual", true)
    },
    oneOffs,
    bookings
  };
}

/** @brief Monate, die das Handy im Haushalt zeigen kann (JJJJ-MM, älteste zuerst); mindestens der laufende. */
export function monthsOf(overview) {
  const list = (Array.isArray(overview?.months) ? overview.months : [])
    .map((m) => m?.month)
    .filter((m) => typeof m === "string" && /^\d{4}-\d\d$/.test(m));
  const current = typeof overview?.month === "string" ? overview.month : "";
  return list.length ? [...new Set(list)].sort() : current ? [current] : [];
}

/** Art im Vermögen, die zum Investment gehört (Name wie WEALTH_KINDS.anlage in wealth.mjs, der PC schickt nur Namen). */
const INVEST_KIND = "Depot, Krypto und Anlagen";
/**
 * @brief Vermögen aus der Übersicht vom PC, getrennt nach Haushalt und Investment.
 * @return {net, missing, household: [{name, cents}], invest: Cent oder null}
 */
export function wealthOf(overview) {
  const kinds = (Array.isArray(overview?.wealth?.kinds) ? overview.wealth.kinds : []).flatMap((k) => {
    const name = clean(k?.name, 60),
      amount = cents(k?.cents);
    return name && amount !== null ? [{ name, cents: amount }] : [];
  });
  return {
    net: cents(overview?.wealth?.net) ?? 0,
    missing: cents(overview?.wealth?.missing) ?? 0,
    household: kinds.filter((k) => k.name !== INVEST_KIND),
    invest: kinds.find((k) => k.name === INVEST_KIND)?.cents ?? null
  };
}

/**
 * @brief Ergebnisse der eigenen Funktionen aus der Übersicht vom PC, geprüft für die Anzeige.
 * @return [{name, lines, alarm, ask, choices: [{label, lines}]}], leer bei einem älteren Stand vom PC
 */
export function toolsOf(overview) {
  return (Array.isArray(overview?.tools) ? overview.tools : [])
    .filter((t) => typeof t?.name === "string" && Array.isArray(t.lines))
    .slice(0, 20)
    .map((t) => ({
      name: t.name,
      lines: t.lines.slice(0, 30).map(String),
      alarm: t.alarm === true,
      ask: typeof t.ask === "string" ? t.ask : "",
      choices: (Array.isArray(t.choices) ? t.choices : [])
        .filter((c) => typeof c?.label === "string" && Array.isArray(c.lines))
        .slice(0, 12)
        .map((c) => ({ label: c.label, lines: c.lines.slice(0, 12).map(String) }))
    }));
}

/**
 * @brief Investment aus der Übersicht vom PC, geprüft für die Anzeige auf dem Handy.
 * Eine ältere Übersicht ohne Investment ergibt null (das Handy zeigt dann einen Hinweis); unlesbare Teile fallen
 * einzeln weg, statt die Ansicht abstürzen zu lassen. Unbekannte neue Felder werden übergangen.
 * @return null oder {total (Cent oder null), depots, crypto (oder null), children: [{…, counted}], otherCurrency}
 */
export function investmentOf(overview) {
  const raw = overview?.investment;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const list = (v) => (Array.isArray(v) ? v : []).slice(0, INVEST_DEPOTS);
  return {
    total: cents(raw.total),
    depots: list(raw.depots)
      .map((d) => investDepot(d))
      .filter(Boolean),
    crypto: raw.crypto && typeof raw.crypto === "object" ? investDepot(raw.crypto, "Krypto") : null,
    children: list(raw.children).flatMap((c) => {
      const d = investDepot(c);
      return d ? [{ ...d, counted: c.counted === true }] : [];
    }),
    otherCurrency: clean(raw.otherCurrency, 8)
  };
}

/**
 * @brief Prüfpunkte einer Steuerzeile vom PC, mit den Änderungen vom Handy, die der PC noch nicht kennt.
 * Ein PC mit älterer App liefert nur offene Texte (tasks): dann ohne Haken und ohne „eigen“.
 * @param row Zeile aus overview.tax; changes view().noteChanges (älteste zuerst)
 * @return [{text, done, own, pending: ""|"wartet"|"gesendet"}]
 */
export function noteItems(row, changes = []) {
  const who = row.who || "Gesamtakte";
  let items = Array.isArray(row.items)
    ? row.items
        .filter((i) => typeof i?.text === "string")
        .map((i) => ({
          text: i.text,
          done: Boolean(i.done),
          own: Boolean(i.own),
          ...(/^\d{4}-\d\d-\d\d$/.test(i.due || "") ? { due: i.due } : {}),
          pending: ""
        }))
    : (Array.isArray(row.tasks) ? row.tasks : [])
        .filter((t) => typeof t === "string")
        .map((text) => ({ text, done: false, own: false, pending: "", legacy: true }));
  for (const c of changes.filter((c) => c.year === row.year && c.who === who)) {
    const item = items.find((i) => i.text === c.text);
    if (!item) continue;
    if (c.action === "remove") items = items.filter((i) => i !== item);
    else if (c.action === "edit") Object.assign(item, { text: c.to || item.text, pending: c.state });
    else Object.assign(item, { done: c.action === "check", pending: c.state });
  }
  return items;
}

/** Auch eine korrekt entschlüsselte Datei kann eine unvollständige Übersicht enthalten. */
function usableOverview(value) {
  return (
    value?.kind === "overview" &&
    Number.isFinite(Date.parse(value.at)) &&
    Number.isSafeInteger(value.wealth?.net) &&
    Array.isArray(value.wealth.kinds) &&
    value.wealth.kinds.every((row) => typeof row?.name === "string" && Number.isSafeInteger(row.cents)) &&
    ["tax", "applied", "cash", "shopping", "categories"].every((key) => value[key] == null || Array.isArray(value[key]))
  );
}

/** Fehler, den die Oberfläche als eigenen Zustand zeigt (offline, Anmeldung nötig, schon vorhanden). */
export class StoreError extends Error {
  constructor(name, message) {
    super(message);
    this.name = name;
  }
}

/**
 * @brief Abgleich-Logik des Handys.
 * @param store {list(), read(name), create(name, text)}; create wirft StoreError("Exists"), wenn es die Datei gibt
 * @param kv {get(key), set(key, value), del(key)} asynchron
 */
export function phoneEngine({ store, kv, now = monotonicClock() }) {
  async function secrets() {
    const [key, id, device] = await Promise.all([kv.get("key"), kv.get("keyId"), kv.get("device")]);
    if (!key || !id || !device) throw new StoreError("NotPaired", "Dieses Handy ist noch nicht gekoppelt.");
    return { key, id, device };
  }
  const newId = (device) =>
    device.id +
    "-" +
    Date.now().toString(36) +
    "-" +
    encode64(crypto.getRandomValues(new Uint8Array(6))).replace(/[+/=]/g, "x");

  async function loadSealed(name, fallback) {
    const text = await kv.get(name);
    if (!text) return fallback;
    const { key } = await secrets();
    try {
      return await openFile(key, name, text);
    } catch {
      return fallback; // mit altem Schlüssel verschlüsselt
    }
  }
  async function saveSealed(name, value) {
    const { key, id } = await secrets();
    await kv.set(name, await sealFile(key, id, name, value));
  }
  const queue = () => loadSealed(QUEUE, []);
  // Lesen-Ändern-Schreiben der Warteschlange und des Gerätezählers nacheinander: Zwei schnelle Tipps oder ein Eintrag
  // während des Sendens dürfen sich nicht gegenseitig überschreiben (Review 03.12.2026).
  let lock = Promise.resolve();
  function serial(run) {
    const next = lock.then(run, run);
    lock = next.catch(() => {});
    return next;
  }
  function push(entry) {
    return serial(async () => {
      const list = await queue();
      if (list.length >= MAX_ENTRIES) throw new Error("Es warten schon sehr viele Einträge. Bitte erst senden.");
      list.push(entry);
      await saveSealed(QUEUE, list);
    });
  }

  const bindingName = "drive-binding";
  let syncingDrive = false;
  const engine = {
    /** Koppelt mit dem Code vom PC. by ist der Name der Person, die das Handy nutzt. */
    async pair(code, by) {
      const raw = readPairingCode(code);
      try {
        const id = await keyId(raw),
          key = await importHandyKey(raw, false);
        await kv.set("key", key);
        await kv.set("keyId", id);
        await kv.set("device", { id: newDeviceId(), by: String(by || "").slice(0, 40), n: 1, u: 1 });
        for (const name of [QUEUE, CACHE, OVERVIEW, "uploads", bindingName]) await kv.del(name);
        return id;
      } finally {
        raw.fill(0);
      }
    },
    /** Entkoppelt: Schlüssel und alle lokalen Daten weg. Auf dem Drive bleibt alles liegen. */
    async unpair() {
      for (const name of ["key", "keyId", "device", QUEUE, CACHE, OVERVIEW, "uploads", "uploads-sent", bindingName])
        await kv.del(name);
    },
    /** Gekoppelt? Mit Name und Gerätekennung. */
    async status() {
      const [key, device] = await Promise.all([kv.get("key"), kv.get("device")]);
      return { paired: Boolean(key && device), by: device?.by || "", device: device?.id || "" };
    },
    /** Merkt eine Barzahlung vor. Geprüft wird wie am PC; der PC prüft beim Übernehmen noch einmal. */
    async addCash(input) {
      const { device } = await secrets();
      const entry = checkCash({ ...input, id: newId(device), by: device.by });
      await push({
        type: "cash",
        id: entry.id,
        date: entry.date,
        cents: entry.cents,
        kind: entry.kind,
        category: entry.category,
        scope: entry.scope,
        note: input.note || ""
      });
      return entry;
    },
    /**
     * Merkt einen Steuer-Merkpunkt für ein Jahr und eine Steueransicht vor (who: "Gesamtakte" oder Person). Geprüft wie
     * ein Prüfpunkt am PC (checkTaskText); der PC prüft beim Übernehmen noch einmal, auch auf Doppelte.
     */
    async addNote({ year, who, text }) {
      const { device } = await secrets();
      const task = checkTaskText(year, text),
        scope = clean(who, 40) || "Gesamtakte",
        view = await engine.view(),
        same = (y, w, t) => y === task.year && w === scope && t === task.text;
      if (
        view.notes.some((n) => same(n.year, n.who, n.text)) ||
        (view.overview?.tax || []).some((r) =>
          noteItems(r, view.noteChanges).some((i) => same(r.year, r.who || "Gesamtakte", i.text))
        )
      )
        throw new Error("Diesen Prüfpunkt gibt es schon.");
      await push({ type: "task", id: newId(device), year: task.year, who: scope, text: task.text });
      return task;
    },
    /**
     * Ändert einen Steuer-Merkpunkt vom PC (Philipp, 14.12.2026): action "check", "uncheck", "remove" oder "edit"
     * (to: neuer Text, geprüft wie ein neuer Merkpunkt). Der PC prüft beim Übernehmen noch einmal (handy-exchange.mjs);
     * feste Punkte der App lassen sich nur abhaken.
     */
    async changeNote({ year, who, text, action, to }) {
      const { device } = await secrets(),
        scope = clean(who, 40) || "Gesamtakte",
        y = String(year ?? ""),
        view = await engine.view(),
        row = (view.overview?.tax || []).find((r) => r.year === y && (r.who || "Gesamtakte") === scope),
        items = row ? noteItems(row, view.noteChanges) : [],
        item = items.find((i) => i.text === text);
      if (!item) throw new Error("Diesen Prüfpunkt gibt es nicht mehr.");
      if (!["check", "uncheck", "remove", "edit"].includes(action)) throw new Error("Unbekannte Änderung.");
      if ((action === "remove" || action === "edit") && !item.own)
        throw new Error("Diesen Punkt setzt die App selbst. Er lässt sich nur abhaken.");
      // at: der PC übernimmt Änderungen mehrerer Handys in zeitlicher Folge.
      const entry = { type: "taskchange", id: newId(device), year: y, who: scope, text, action, at: now() };
      if (action === "edit") {
        const task = checkTaskText(y, to);
        if (task.text === text) return;
        // Auch gegen Merkpunkte, die noch zum PC unterwegs sind: dort käme sonst „gibt es schon“.
        if (
          items.some((i) => i.text === task.text) ||
          view.notes.some((n) => n.year === y && n.who === scope && n.text === task.text)
        )
          throw new Error("Diesen Prüfpunkt gibt es schon.");
        entry.to = task.text;
      }
      await push(entry);
    },
    /**
     * Merkt eine Zielplan-Änderung vor: neue Ziele je Baustein (Eingaben wie „12,5“) und ein optionaler Grund.
     * Geprüft wie am PC (handy-invest-view.mjs planChange); der PC prüft beim Übernehmen noch einmal und lehnt ab,
     * wenn sich der Plan dort inzwischen geändert hat (Fingerabdruck sig). Solange eine Änderung unterwegs ist, geht
     * keine zweite: sie würde auf einem Stand aufbauen, den der PC noch nicht kennt.
     */
    async changePlan({ inputs, reason }) {
      const { device } = await secrets(),
        view = await engine.view(),
        plan = investViewsOf(view.overview)?.plan;
      if (!plan) throw new Error("Vom PC ist noch kein Zielplan da.");
      if (view.plans.length)
        throw new Error("Deine letzte Änderung ist noch unterwegs zum PC. Danach kannst du wieder ändern.");
      const why = checkReason(reason),
        change = planChange(plan, inputs);
      if (!change.ok) throw new Error(change.problems[0] || change.sumProblem || "Daran ändert sich nichts.");
      await push({
        type: "plan",
        id: newId(device),
        sig: plan.sig,
        targets: change.targets,
        reason: why,
        changes: change.changes.slice(0, 30)
      });
      return change;
    },
    /** Bericht des Markt-Agenten vom Handy: geprüft wie am PC, geht mit dem nächsten Abgleich dorthin. */
    async addMarket(report) {
      const { device } = await secrets();
      await push({ type: "market", id: newId(device), report: checkPhoneReport(report, now()) });
    },
    /** Einkaufsliste ändern: add (text), check, uncheck, remove (id). Gibt eine Meldung zurück. */
    async shop(action, value) {
      const { device } = await secrets(),
        items = (await engine.view()).items,
        context = { device: device.id, at: now(), by: device.by, id: newId(device) };
      if (action === "add") {
        const found = addText(items, value, context);
        if (!found) return "Steht schon auf der Liste.";
        await push({ type: "item", item: found.item });
        return found.reopened ? "Wieder auf der Liste." : "";
      }
      const item = items.find((i) => i.id === value);
      if (!item) throw new Error("Diesen Eintrag gibt es nicht mehr.");
      const change = { check: { checked: true }, uncheck: { checked: false }, remove: { removed: true } }[action];
      if (!change) throw new Error("Unbekannte Aktion.");
      await push({ type: "item", item: changeItem(item, change, context) });
      return "";
    },
    /** Verschlüsselt einen Beleg sofort und legt ihn zum Senden bereit. */
    async addUpload({ name, type, bytes }) {
      if (!bytes?.length) throw new Error("Die Datei ist leer.");
      if (bytes.length > MAX_UPLOAD) throw new Error("Die Datei ist größer als 10 MB. Bitte am PC hinzufügen.");
      const { key, id, device } = await secrets();
      // Nummer des Belegs unter der Sperre vergeben: zwei Belege zugleich bekommen nie denselben Dateinamen.
      const file = await serial(async () => {
        const current = await kv.get("device");
        await kv.set("device", { ...current, u: current.u + 1 });
        return uploadName(current.id, current.u);
      });
      const value = {
        kind: "upload",
        name: String(name || "Beleg").slice(0, 120),
        type: String(type || ""),
        size: bytes.length,
        at: now(),
        by: device.by,
        data: encode64(bytes)
      };
      await kv.set("upload:" + file, await sealFile(key, id, file, value));
      await serial(async () =>
        kv.set("uploads", [...((await kv.get("uploads")) || []), { file, name: value.name, at: value.at }])
      );
      return file;
    },
    /** Erst die Übersicht des gekoppelten PCs prüfen, dann das Ziel sichern und senden. */
    async syncDrive(selectedRoot = "") {
      if (syncingDrive) throw new StoreError("DriveConflict", "Abgleich läuft bereits.");
      syncingDrive = true;
      try {
        const { device } = await secrets();
        const checkDevice = async () => {
          if ((await secrets()).device.id !== device.id) throw new StoreError("NotPaired", "Kopplung geändert.");
        };
        const remember = async (binding) => {
          await checkDevice();
          await saveSealed(bindingName, binding);
        };
        let binding = {};
        if (selectedRoot) binding = { root: selectedRoot };
        else {
          const saved = await kv.get(bindingName);
          if (saved !== undefined && saved !== null) {
            binding = await loadSealed(bindingName, null);
            if (!binding?.root || typeof binding.root !== "string" || typeof binding.inbox !== "string")
              throw new StoreError("DriveConflict", "Ordnerbindung unlesbar.");
          }
        }
        store.bind(binding, remember);
        await engine.pull(true);
        await checkDevice();
        const target = { root: store.root, inbox: store.inbox };
        if (binding.root !== target.root || binding.inbox !== target.inbox) await remember(target);
        return await engine.flush();
      } finally {
        syncingDrive = false;
      }
    },
    /** Sendet Warteschlange und Belege. Wirft StoreError bei offline oder fehlender Anmeldung; nichts geht verloren. */
    async flush() {
      let sent = 0;
      const list = await queue();
      if (list.length) {
        const { key, id, device } = await secrets();
        let n = device.n;
        for (let attempt = 0; ; attempt++) {
          const name = journalName(device.id, n);
          const text = await sealFile(key, id, name, {
            kind: "journal",
            device: device.id,
            n,
            by: device.by,
            at: now(),
            entries: list
          });
          try {
            await store.create(name, text);
            const cache = (await loadSealed(CACHE, {})) || {};
            cache[name] = text;
            await saveSealed(CACHE, cache);
            break;
          } catch (error) {
            if (error.name !== "Exists" || attempt) throw error;
            n = nextNumber(
              (await store.list()).map((f) => f.name),
              device.id,
              "journal",
              n + 1
            );
          }
        }
        // Erst den Zähler, dann die Warteschlange: doppelt gesendet ist harmlos (gleiche Kennungen), verloren nicht.
        // Nur die gesendeten Einträge fallen weg; was während des Sendens dazukam, bleibt für das nächste Mal.
        await serial(async () => {
          await kv.set("device", { ...(await kv.get("device")), n: n + 1 });
          await saveSealed(QUEUE, (await queue()).slice(list.length));
        });
        sent += list.length;
      }
      const pending = (await kv.get("uploads")) || [];
      for (const upload of pending) {
        const text = await kv.get("upload:" + upload.file);
        if (text) {
          try {
            await store.create(upload.file, text);
          } catch (error) {
            if (error.name !== "Exists") throw error;
            if ((await store.read(upload.file)) !== text)
              throw new StoreError("DriveConflict", "Anderer Beleg unter demselben Namen.");
          }
        }
        await kv.del("upload:" + upload.file);
        await serial(async () => {
          await kv.set(
            "uploads-sent",
            [{ ...upload, sent: now() }, ...((await kv.get("uploads-sent")) || [])].slice(0, 20)
          );
          await kv.set(
            "uploads",
            ((await kv.get("uploads")) || []).filter((u) => u.file !== upload.file)
          );
        });
        sent++;
      }
      return sent;
    },
    /** Holt Übersicht und noch nicht übernommene Journale aller Handys. */
    async pull(requireOverview = false) {
      const { id } = await secrets(),
        files = await store.list(),
        names = files.map((f) => f.name);
      if (requireOverview && !names.includes(OVERVIEW))
        throw new StoreError("InvalidOverview", "Zuerst am PC abgleichen.");
      if (names.includes(OVERVIEW)) {
        const text = await store.read(OVERVIEW);
        const current = await engine.overview();
        if (sealedKeyId(text) !== id) throw new StoreError("InvalidOverview", "Kopplung prüfen.");
        const { key } = await secrets();
        const incoming = await openFile(key, OVERVIEW, text).catch(() => null);
        const stamp = Date.parse(incoming?.at);
        if (!usableOverview(incoming)) throw new StoreError("InvalidOverview", "Übersicht nicht lesbar.");
        if (stamp < Date.parse(current?.at)) throw new StoreError("OldOverview", "Älterer Stand auf Drive.");
        await kv.set(OVERVIEW, text);
      }
      const overview = await engine.overview(),
        applied = new Set(overview?.applied || []),
        cache = (await loadSealed(CACHE, {})) || {};
      for (const name of Object.keys(cache)) if (applied.has(name)) delete cache[name];
      for (const name of names)
        if (parseName(name)?.kind === "journal" && !applied.has(name) && !cache[name]) {
          const text = await store.read(name);
          if (sealedKeyId(text) === id) cache[name] = text;
        }
      await saveSealed(CACHE, cache);
      return { overview: Boolean(overview) };
    },
    /** Die zuletzt geholte Übersicht vom PC oder null. */
    async overview() {
      const text = await kv.get(OVERVIEW);
      if (!text) return null;
      const { key } = await secrets();
      try {
        const saved = await openFile(key, OVERVIEW, text);
        return usableOverview(saved) ? saved : null;
      } catch {
        return null;
      }
    },
    /**
     * Was das Handy zeigt: Übersicht, zusammengeführte Einkaufsliste, Barzahlungen mit Zustand.
     * @return {overview, notes: [{year, who, text, state}], plans: [{changes, reason, by, state}], items,
     *   cash: [{…, state: wartet|gesendet|übernommen}], waiting, uploads}
     */
    async view() {
      const overview = await engine.overview(),
        cache = (await loadSealed(CACHE, {})) || {},
        { key } = await secrets(),
        list = await queue(),
        applied = new Set(overview?.applied || []);
      const journals = [];
      for (const [name, text] of Object.entries(cache))
        if (!applied.has(name))
          try {
            // Derselbe Rahmen wie am PC (checkJournal): ein kaputtes Journal eines anderen Handys legt die Ansicht
            // nicht lahm, es wird nur übergangen.
            journals.push(checkJournal(await openFile(key, name, text), name));
          } catch {
            // fremder oder alter Schlüssel, oder Journal passt nicht zu seinem Namen
          }
      const sentEntries = journals.flatMap((j) => j.entries.map((e) => ({ ...e, by: j.by })));
      // Dieselbe Prüfung wie am PC (checkItem); ein fehlerhafter Eintrag eines anderen Handys fällt nur heraus.
      const itemsOf = (entries) =>
        entries
          .filter((e) => e?.type === "item")
          .flatMap((e) => {
            try {
              return [checkItem(e.item)];
            } catch {
              return [];
            }
          });
      const known = new Set((overview?.cash || []).map((c) => c.id));
      const cashOf = (entries, state) =>
        entries
          .filter((e) => e?.type === "cash" && typeof e.date === "string" && !known.has(e.id))
          .map((e) => ({
            id: e.id,
            date: e.date,
            cents: e.cents,
            kind: e.kind,
            category: e.category,
            scope: e.scope,
            name: e.note || "Barzahlung",
            by: e.by,
            state
          }));
      // Steuer-Merkpunkte, die der PC noch nicht übernommen hat (danach stehen sie in der Übersicht).
      const notesOf = (entries, state) =>
        entries
          .filter((e) => e?.type === "task" && typeof e.year === "string" && typeof e.text === "string")
          .map((e) => ({
            id: e.id,
            year: e.year,
            who: typeof e.who === "string" && e.who ? e.who : "Gesamtakte",
            text: e.text,
            by: e.by,
            state
          }));
      // Abhaken, Ändern, Entfernen, die der PC noch nicht übernommen hat; die Anzeige zeigt sie schon so an.
      const changesOf = (entries, state) =>
        entries
          .filter(
            (e) =>
              e?.type === "taskchange" &&
              typeof e.year === "string" &&
              typeof e.text === "string" &&
              ["check", "uncheck", "remove", "edit"].includes(e.action)
          )
          .map((e) => ({
            year: e.year,
            who: typeof e.who === "string" && e.who ? e.who : "Gesamtakte",
            text: e.text,
            action: e.action,
            to: typeof e.to === "string" ? e.to : "",
            state
          }));
      // Zielplan-Änderungen, die der PC noch nicht übernommen (oder abgelehnt) hat.
      const plansOf = (entries, state) =>
        entries
          .filter((e) => e?.type === "plan" && Array.isArray(e.targets))
          .map((e) => ({
            id: e.id,
            changes: (Array.isArray(e.changes) ? e.changes : []).filter((c) => typeof c === "string").slice(0, 30),
            reason: typeof e.reason === "string" ? e.reason : "",
            by: e.by,
            state
          }));
      // Marktberichte vom Handy, die der PC noch nicht übernommen hat, ältester zuerst.
      const reportsOf = (entries, state) =>
        entries
          .filter((e) => e?.type === "market")
          .flatMap((e) => {
            try {
              return [{ ...checkPhoneReport(e.report, now()), state }];
            } catch {
              return [];
            }
          });
      return {
        overview,
        reports: [...reportsOf(sentEntries, "gesendet"), ...reportsOf(list, "wartet")].sort((a, b) =>
          a.stand.localeCompare(b.stand)
        ),
        notes: [...notesOf(list, "wartet"), ...notesOf(sentEntries, "gesendet")],
        // Älteste zuerst, damit beim Anwenden die jüngste Änderung gilt.
        noteChanges: [...changesOf(sentEntries, "gesendet"), ...changesOf(list, "wartet")],
        plans: [...plansOf(list, "wartet"), ...plansOf(sentEntries, "gesendet")],
        items: mergeItems(overview?.shopping || [], itemsOf(sentEntries), itemsOf(list)),
        cash: [
          ...cashOf(list, "wartet"),
          ...cashOf(sentEntries, "gesendet"),
          ...(overview?.cash || []).map((c) => ({ ...c, state: "übernommen" }))
        ].sort((a, b) => b.date.localeCompare(a.date)),
        waiting: list.length,
        uploads: (await kv.get("uploads")) || [],
        sentUploads: (await kv.get("uploads-sent")) || []
      };
    }
  };
  return engine;
}
