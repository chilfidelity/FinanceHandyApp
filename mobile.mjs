/** @file mobile.mjs
 * @brief Handy-App: Übersicht (Vermögen, Steuer), Haushalt, Investment, Barzahlungen, Einkaufsliste und Belege,
 * hinter einer App-Sperre (PIN oder Fingerabdruck). Läuft ohne Starter von einer HTTPS-Adresse.
 *
 * Gesperrt ist nichts gezeichnet: Die Übersicht wird erst nach dem Entsperren gelesen und angezeigt, beim Sperren
 * wird alles wieder geleert (mobile-lock.mjs, handy-lock.mjs). Neu laden in derselben Sitzung (etwa nach der
 * Google-Anmeldung) gilt binnen zwei Minuten nicht als Öffnen.
 *
 * Das Handy öffnet nie die Akte. Es liest die verschlüsselte Übersicht vom PC und schreibt eigene Journale und
 * Belege in den Drive-Ordner „Finanz-Handy“ (handy-phone.mjs). Ohne Netz wartet alles in der Warteschlange.
 * Inhalte stehen ausschließlich als Text auf der Seite. Die Anmeldung bei Google läuft als Umleitung ohne fremdes
 * Skript; das Zugriffstoken gilt höchstens eine Stunde und liegt verschlüsselt nur in diesem Browser.
 */
import { tag, action } from "./dom.mjs";
import { tell, workBox } from "./notes.mjs";
import { dueText, euros, MAX_TASK } from "./assistant.mjs";
import { CASH_SCOPES } from "./cash.mjs";
import { shownItems, suggestions } from "./shopping.mjs";
import { noteItems, phoneEngine, photoTarget } from "./handy-phone.mjs";
import { lockDue, lockEngine } from "./handy-lock.mjs";
import {
  DriveStore,
  accountEmail,
  authUrl,
  openToken,
  readAuthAnswer,
  renewDue,
  revokeToken,
  sealToken
} from "./handy-store.mjs";
import { GOOGLE_CLIENT_ID, DRIVE_SCOPE } from "./mobile-config.mjs";
import { mountOverview } from "./mobile-overview.mjs";
import { SEGMENTS, mountInvest } from "./mobile-invest.mjs";
import { mountLock } from "./mobile-lock.mjs";
import { renderMarkdown } from "./markdown.mjs";
import {
  MODELS,
  modelFor,
  addModels,
  fetchModels,
  ask,
  buildRequest,
  checkQuestion,
  cleanKey,
  keyProblem,
  costCents,
  costText,
  problemText,
  loadKey,
  packText,
  rowsOf,
  saveKey,
  newChat,
  addTurn,
  chatTitle,
  chatLine,
  saveChats,
  loadChats
} from "./mobile-assistant.mjs";

const el = (id) => document.getElementById(id);
const STATE = "finanz-handy.anmeldung",
  THEME = "finanz-handy.darstellung",
  PALETTE = "finanz-handy.farben",
  FONT = "finanz-handy.schrift",
  SIZE = "finanz-handy.schriftgroesse",
  AWAY = "finanz-handy.zuletzt-offen",
  MODEL = "finanz-handy.modell",
  MODEL_LIST = "finanz-handy.modelle", // neuere Modelle aus der Liste des Zugangs, mit Zeitpunkt
  // Bereiche und ihre Knöpfe: Haushalt und Investment haben je einen eigenen Eintrag in der Leiste unten (Philipp,
  // 14.12.2026), Bar bezahlt und Beleg teilen sich „Erfassen“, Fragen und Einstellungen stehen oben in der Kopfzeile.
  PANELS = ["overview", "house", "invest", "cash", "docs", "ask", "shop", "settings"],
  NAV = {
    overview: ["overview"],
    add: ["cash", "docs"],
    house: ["house"],
    shop: ["shop"],
    invest: ["invest"],
    ask: ["ask"],
    settings: ["settings"]
  };
let lastAdd = "cash";

// --- Ablage im Browser: IndexedDB, ein Speicher für Schlüssel (CryptoKey) und verschlüsselte Texte.
function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("finanz-handy", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("kv");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
const dbReady = openDb();
function step(mode, run) {
  return dbReady.then(
    (db) =>
      new Promise((resolve, reject) => {
        const store = db.transaction("kv", mode).objectStore("kv"),
          request = run(store);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      })
  );
}
const kv = {
  get: (key) => step("readonly", (s) => s.get(key)),
  set: (key, value) => step("readwrite", (s) => s.put(value, key)),
  del: (key) => step("readwrite", (s) => s.delete(key))
};

// --- Anmeldung bei Google (OAuth-Umleitung, Antwort im Adressfragment; reine Logik in handy-store.mjs)
// Das Zugriffstoken gilt höchstens eine Stunde. Es liegt verschlüsselt in IndexedDB (eigener, nicht exportierbarer
// Geräteschlüssel, sealToken), damit nicht jedes Öffnen der App einen Umweg über Google braucht; abgelaufen wird es
// gelöscht. Die App-Sperre bleibt davon unberührt: Gesperrt wird nichts gelesen oder gezeichnet.
// Wer schon angemeldet war (SIGNED, nur ein Merker), bekommt still ein neues Token (prompt=none, keine Eingabe), wenn
// keines mehr gilt, es in weniger als fünf Minuten abläuft oder Drive es ablehnt (401). Mit geschickt wird immer das
// gemerkte Konto (ACCOUNT, E-Mail) als login_hint: Ohne lehnt Google prompt=none ab, sobald mehr als ein Google-Konto
// im Handy-Browser angemeldet ist. Lehnt Google den stillen Versuch ab, steht der Grund mit Fehlercode da, und erst nach
// SILENT_PAUSE (2 Minuten) versucht es die App wieder (FAILED); nach Erfolg gilt die Pause nicht mehr.
const SIGNED = "finanz-handy.google-angemeldet",
  ACCOUNT = "finanz-handy.google-konto",
  FAILED = "finanz-handy.google-still-fehlgeschlagen",
  TRIED = "finanz-handy.google-still",
  TAB = "finanz-handy.bereich",
  OLD_TOKEN = "finanz-handy.token";
const area = (key) =>
  [OLD_TOKEN, STATE, AWAY, TRIED, TAB].includes(key) ? globalThis.sessionStorage : globalThis.localStorage;
function stored(key) {
  try {
    return area(key).getItem(key);
  } catch {
    return null;
  }
}
function remember(key, value) {
  try {
    if (value === null) area(key).removeItem(key);
    else area(key).setItem(key, value);
  } catch {}
}
remember(OLD_TOKEN, null); // frühere Fassung: Token im Sitzungsspeicher

/** Token dieser Sitzung { token, until }; beim Start aus IndexedDB, nach der Anmeldung aus der Antwort. */
let current = null,
  authNote = "";
function token() {
  return current && current.until > Date.now() ? current.token : "";
}
async function keepToken(saved) {
  current = saved;
  try {
    await sealToken(kv, saved);
  } catch {}
}
/** Wertet die Rückkehr von Google aus. @return true, wenn diese Seite gerade ein neues Token bekommen hat */
async function readRedirect() {
  const answer = readAuthAnswer(location.hash.slice(1), stored(STATE));
  if (!answer) return false;
  history.replaceState(null, "", location.pathname + location.search);
  remember(STATE, null);
  if (answer.error) {
    authNote = answer.error;
    if (answer.silent) remember(FAILED, String(Date.now()));
    return false;
  }
  await keepToken({ token: answer.token, until: answer.until });
  remember(SIGNED, "1");
  remember(FAILED, null);
  authNote = "";
  await learnAccount(true);
  return true;
}
/** Merkt sich die E-Mail des angemeldeten Kontos für login_hint (nach der Anmeldung oder wenn sie noch fehlt). */
async function learnAccount(fresh = false) {
  if (!token() || (!fresh && stored(ACCOUNT))) return false;
  const email = await accountEmail(token());
  if (email && email !== stored(ACCOUNT)) {
    remember(ACCOUNT, email);
    return true;
  }
  return false;
}
/** Vergisst Token und Konto auf diesem Handy (Anderes Konto, Entkoppeln). */
async function forgetGoogle({ revoke = false } = {}) {
  if (revoke) await revokeToken(token());
  await keepToken(null);
  for (const key of [SIGNED, ACCOUNT, FAILED, TRIED]) remember(key, null);
  authNote = "";
}
/**
 * @brief Holt still ein neues Token, wenn es nötig ist und gerade niemanden stört (renewDue).
 * @return true, wenn die Seite dafür kurz zu Google wechselt
 */
function renewSilently() {
  if (
    !GOOGLE_CLIENT_ID ||
    !renewDue({
      signedIn: stored(SIGNED) === "1",
      online: navigator.onLine,
      visible: document.visibilityState !== "hidden",
      // Nicht mitten im Tippen oder während Claude antwortet wegleiten (Gespräche sind gespeichert).
      busy: Boolean(document.activeElement?.matches?.("input, textarea, select") || asking),
      until: current?.until || 0,
      failedAt: Number(stored(FAILED) || 0),
      triedAt: Number(stored(TRIED) || 0)
    })
  )
    return false;
  remember(TRIED, String(Date.now()));
  // Weggang merken, damit die Rückkehr von Google nicht als Öffnen gilt (App-Sperre wie beim Verlassen), und den Bereich.
  leave();
  if (unlocked) remember(TAB, tab);
  login({ silent: true });
  return true;
}
function login({ silent = false, choose = false } = {}) {
  if (!GOOGLE_CLIENT_ID) {
    banner("Die Anmeldung ist noch nicht eingerichtet (Google-Client-ID fehlt, siehe docs/HANDY.md).");
    return;
  }
  const state =
    (silent ? "still-" : "") +
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  remember(STATE, state);
  location.assign(
    authUrl({
      clientId: GOOGLE_CLIENT_ID,
      redirect: location.origin + location.pathname,
      scope: DRIVE_SCOPE,
      state,
      silent,
      choose,
      hint: stored(ACCOUNT) || ""
    })
  );
}

// --- Darstellung: Helligkeit wie am PC Grau, Hell, Dunkel (ohne Wahl folgt sie dem Handy) und unabhängig davon die
// Farben Klar (Standard, kein Attribut), Ruhig (calm) oder Bunt (vivid), wie data-palette in style.css.
function applyTheme() {
  const chosen = stored(THEME) || "",
    dark = globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const theme = chosen || (dark ? "dark" : "gray");
  if (theme === "gray") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  el("theme").value = chosen;
  for (const [name, key, values] of [
    ["palette", PALETTE, ["calm", "vivid"]],
    ["font", FONT, ["modern", "book"]],
    ["size", SIZE, ["small", "large", "xlarge"]]
  ]) {
    const value = values.includes(stored(key)) ? stored(key) : "";
    if (value) document.documentElement.dataset[name] = value;
    else delete document.documentElement.dataset[name];
    el(name).value = value;
  }
}

const drive = new DriveStore({ getToken: token }),
  engine = phoneEngine({ store: drive, kv }),
  lock = lockEngine({ kv });
let view = null,
  tab = "overview",
  syncing = false,
  problem = "",
  unlocked = false,
  hiddenAt = null,
  refreshLock = async () => {};
// Wer die Seite in derselben Sitzung neu lädt (etwa nach der Google-Anmeldung), war nicht weg: binnen LOCK_AFTER
// (handy-lock.mjs) bleibt sie offen. Gemerkt wird nur der Zeitpunkt des Verlassens, nur für diesen Tab.
{
  const away = Number(stored(AWAY)),
    back = stored(TAB);
  remember(AWAY, null);
  remember(TAB, null);
  unlocked = away > 0 && away <= Date.now() && !lockDue(away, Date.now());
  // Zurück vom stillen Erneuern bei Google: im selben Bereich weiter.
  if (unlocked && PANELS.includes(back)) tab = back;
}
/** Verlassen (oder kurz zu Google): Beträge verdecken, Zeitpunkt merken. Zurück nach LOCK_AFTER: erst entsperren. */
function leave() {
  overview.hide();
  if (!unlocked) return;
  hiddenAt ??= Date.now();
  remember(AWAY, String(hiddenAt));
}

function banner(text) {
  el("banner").textContent = text;
  el("banner").hidden = !text;
}
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const shortDate = (date) => (/^\d{4}-\d\d-\d\d/.test(date) ? `${date.slice(8, 10)}.${date.slice(5, 7)}.` : date);
/** Zeigt einen Bereich und hebt seinen Knopf hervor. */
function showTab(name) {
  tab = name;
  for (const code of PANELS) el("tab-" + code).hidden = code !== name;
  for (const [nav, panels] of Object.entries(NAV))
    el("nav-" + nav).setAttribute("aria-pressed", String(panels.includes(name)));
  const adding = NAV.add.includes(name);
  if (adding) lastAdd = name;
  el("add-switch").hidden = !adding;
  for (const code of NAV.add) el("to-" + code).setAttribute("aria-pressed", String(code === name));
}
/** Bereich angetippt: zeigen und oben beginnen (die Bereiche sind verschieden lang). */
function go(name) {
  showTab(name);
  globalThis.scrollTo?.(0, 0);
}
const invest = mountInvest(el, {
  engine,
  // Zielplan geändert: sofort neu zeichnen, kurz danach senden (wie jede Änderung am Handy).
  changed: () => write(() => ""),
  // Markt-Agent, Score am Handy: derselbe Schlüssel und dasselbe Modell wie beim Assistenten.
  ai: {
    key: () => loadKey(kv),
    model: () => chosenModel(),
    price: () => MODELS[chosenModel()],
    cost: (usage) => costCents(usage, chosenModel()),
    problem: problemText
  }
});
const overview = mountOverview(el);

function syncText() {
  if (!view) return "";
  const waiting = view.waiting + view.uploads.length;
  if (problem === "Offline") return waiting ? `Offline · ${waiting} warten` : "Offline";
  if (syncing) return "Abgleich läuft …";
  if (waiting) return `${waiting} warten`;
  return view.overview
    ? "Stand vom PC: " +
        new Date(view.overview.at).toLocaleString("de-DE", {
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit"
        })
    : "";
}

function drawOverview(o) {
  el("overview-empty").textContent = el("house-empty").textContent = o
    ? ""
    : "Noch keine Übersicht vom PC. Am PC unter Einstellungen › Handy-App einmal „Mit Handys abgleichen“ tippen, dann hier neu laden.";
  el("tax-card").hidden = !o?.tax?.length;
  overview.draw(o);
  invest.draw(view);
  if (!o) return;
  drawTax(o);
}

// Steuer-Merkpunkte: Entwurf je Zeile und letzte Meldung überstehen das Neuzeichnen (Abgleich jede Minute).
const drafts = new Map();
let noteProblem = { key: "", text: "" },
  taxShown = "";

let editingNote = "", // Schlüssel des Punkts, dessen Text gerade geändert wird
  focusEdit = false; // nur beim Öffnen des Änderungsfelds den Fokus setzen, nicht bei jedem Neuzeichnen

/** Ändert einen Merkpunkt und gleicht kurz danach ab; Fehler stehen unter der Zeile des Jahres. @return ok */
async function changeNote(key, change) {
  let ok = false;
  try {
    await engine.changeNote(change);
    noteProblem = { key: "", text: "" };
    ok = true;
  } catch (error) {
    noteProblem = { key, text: error.message };
  }
  if (ok && change.action === "edit") {
    drafts.delete("edit|" + key + "|" + change.text);
    editingNote = "";
  }
  taxShown = "";
  await draw();
  clearTimeout(soon);
  soon = setTimeout(sync, 800);
  return ok;
}

/** Eine Zeile der Steuer-Erinnerungen: Haken, Text, bei eigenen Punkten Ändern und Entfernen. */
function taskLine(year, who, key, item) {
  const line = tag("li", null, "tax-task" + (item.done ? " done" : "")),
    id = key + "|" + item.text;
  if (editingNote === id) {
    const form = tag("form", null, "note-edit"),
      input = tag("input"),
      save = tag("button", "Speichern"),
      cancel = tag("button", "Abbrechen");
    // Getippter Text übersteht das Neuzeichnen (Abgleich) und einen abgelehnten Versuch.
    const draft = "edit|" + id;
    input.value = drafts.get(draft) ?? item.text;
    input.oninput = () => drafts.set(draft, input.value);
    input.dataset.focusKey = draft;
    input.maxLength = MAX_TASK;
    input.setAttribute("aria-label", "Prüfpunkt ändern");
    save.type = "submit";
    cancel.type = "button";
    cancel.className = "secondary";
    cancel.onclick = async () => {
      drafts.delete(draft);
      editingNote = "";
      taxShown = "";
      await draw();
    };
    form.onsubmit = async (event) => {
      event.preventDefault();
      await changeNote(key, { year, who, text: item.text, action: "edit", to: input.value });
    };
    form.append(input, save, cancel);
    line.append(form);
    if (focusEdit) {
      focusEdit = false;
      setTimeout(() => input.focus(), 0);
    }
    return line;
  }
  // PC mit älterer App: nur Text, Änderungen vom Handy könnte er nicht übernehmen.
  if (item.legacy) {
    line.append(tag("span", item.text));
    return line;
  }
  const label = tag("label"),
    box = tag("input");
  box.type = "checkbox";
  box.checked = item.done;
  box.onchange = () => changeNote(key, { year, who, text: item.text, action: box.checked ? "check" : "uncheck" });
  const words = tag("span", item.text);
  // Der Termin kommt vom PC und wird dort geändert.
  if (item.due)
    words.append(
      tag(
        "small",
        item.done ? dueText(item.due) : dueText(item.due, today()),
        !item.done && item.due <= today() ? "late" : ""
      )
    );
  label.append(box, words);
  line.append(label);
  if (item.pending) line.append(tag("small", item.pending, "state-wait"));
  if (item.own) {
    const edit = action("✎", async () => {
        editingNote = id;
        focusEdit = true;
        taxShown = "";
        await draw();
      }),
      remove = action("×", () => {
        if (confirm(`„${item.text}“ entfernen?`)) changeNote(key, { year, who, text: item.text, action: "remove" });
      });
    edit.className = remove.className = "remove";
    edit.setAttribute("aria-label", "„" + item.text + "“ ändern");
    remove.setAttribute("aria-label", "„" + item.text + "“ entfernen");
    line.append(edit, remove);
  }
  return line;
}

/** Steuer-Erinnerungen je Jahr und Ansicht, darunter Merkpunkte vom Handy und ein Feld „Merkpunkt hinzufügen“. */
function drawTax(o) {
  const notes = view?.notes || [];
  // Nur neu zeichnen, wenn sich etwas geändert hat: sonst verlöre ein Feld beim Tippen den Fokus.
  const shown = JSON.stringify([o.tax || [], notes, view?.noteChanges || [], noteProblem, editingNote]);
  if (shown === taxShown) return;
  taxShown = shown;
  // Fokus und Schreibmarke eines Felds, in dem gerade getippt wird, nach dem Neuzeichnen zurückgeben.
  const focused = document.activeElement?.dataset?.focusKey;
  queueMicrotask(() => {
    const again = focused && [...el("tax-rows").querySelectorAll("input")].find((i) => i.dataset.focusKey === focused);
    if (again && document.activeElement !== again) {
      again.focus();
      again.setSelectionRange?.(again.value.length, again.value.length);
    }
  });
  el("tax-rows").replaceChildren(
    ...(o.tax || []).map((r) => {
      const row = tag("li", null, "tax-row"),
        who = typeof r.who === "string" && r.who ? r.who : "Gesamtakte",
        key = r.year + "|" + who;
      row.append(
        tag("b", "Steuer " + r.year + (who !== "Gesamtakte" ? " · " + who : "")),
        tag("span", r.status + (r.deadline ? " · Frist " + shortDate(r.deadline) + r.deadline.slice(0, 4) : ""))
      );
      // Je Punkt ein Haken; eigene Punkte lassen sich ändern (✎) und entfernen (×) (Philipp, 14.12.2026).
      const tasks = tag("ul", null, "tax-tasks");
      tasks.append(...noteItems(r, view?.noteChanges || []).map((item) => taskLine(r.year, who, key, item)));
      if (r.more > 0) tasks.append(tag("li", `+${r.more} weitere am PC`, "tax-more"));
      for (const n of notes.filter((n) => n.year === r.year && n.who === who)) {
        const line = tag("li", null, "note-pending");
        line.append(
          tag("span", n.text),
          tag("small", (n.state === "wartet" ? "wartet" : "gesendet") + (n.by ? " · " + n.by : ""), "state-wait")
        );
        tasks.append(line);
      }
      if (tasks.children.length) row.append(tasks);
      const form = tag("form", null, "note-add"),
        label = tag("label"),
        input = tag("input"),
        button = tag("button", "Merken");
      input.maxLength = MAX_TASK;
      input.autocomplete = "off";
      input.enterKeyHint = "done";
      input.placeholder = "z. B. Spendenquittung suchen";
      input.value = drafts.get(key) || "";
      input.oninput = () => drafts.set(key, input.value);
      input.dataset.focusKey = "add|" + key;
      label.append("Merkpunkt hinzufügen", input);
      button.type = "submit";
      form.append(label, button);
      form.onsubmit = async (event) => {
        event.preventDefault();
        try {
          await engine.addNote({ year: r.year, who, text: input.value });
          drafts.delete(key);
          noteProblem = { key: "", text: "" };
        } catch (error) {
          noteProblem = { key, text: error.message };
        }
        await draw();
        clearTimeout(soon);
        soon = setTimeout(sync, 800);
      };
      row.append(form);
      if (noteProblem.key === key) {
        const problem = tag("p", noteProblem.text, "error");
        problem.setAttribute("role", "alert");
        row.append(problem);
      }
      return row;
    })
  );
}

function fillSelect(select, values, keep) {
  const current = keep ? select.value : "";
  select.replaceChildren(...values.map((v) => new Option(v, v)));
  if (values.includes(current)) select.value = current;
}

function drawCash() {
  const o = view.overview;
  const categories = (o?.categories || ["Lebensmittel", "Weitere Posten"]).filter(
    (c) => !["Arbeitseinkommen", "Familienleistungen"].includes(c)
  );
  fillSelect(el("cash-category"), categories, true);
  fillSelect(el("cash-scope"), o?.scopes || CASH_SCOPES, true);
  if (!el("cash-date").value) el("cash-date").value = today();
  el("cash-list").replaceChildren(
    ...view.cash.slice(0, 20).map((c) => {
      const row = tag("li");
      const text = tag("span", `${shortDate(c.date)} · ${c.name} · ${c.category}`);
      row.append(
        text,
        tag("b", (c.kind === "Einnahme" ? "+" : "") + euros(c.cents), c.kind === "Einnahme" ? "plus" : ""),
        tag(
          "small",
          c.state === "übernommen" ? "am PC" : c.state,
          "state-" + (c.state === "übernommen" ? "done" : "wait")
        )
      );
      return row;
    })
  );
  if (!view.cash.length) el("cash-list").replaceChildren(tag("li", "Noch keine Barzahlungen.", "muted"));
}

function drawShop() {
  const items = shownItems(view.items);
  el("shop-list").replaceChildren(
    ...items.map((item) => {
      const row = tag("li", null, item.checked ? "done" : ""),
        label = tag("label"),
        box = tag("input");
      box.type = "checkbox";
      box.checked = item.checked;
      box.onchange = () => write(() => engine.shop(item.checked ? "uncheck" : "check", item.id));
      label.append(box, tag("span", item.text));
      const remove = action("×", () => write(() => engine.shop("remove", item.id)));
      remove.className = "remove";
      remove.setAttribute("aria-label", "„" + item.text + "“ entfernen");
      row.append(label);
      if (item.by) row.append(tag("small", item.by));
      row.append(remove);
      return row;
    })
  );
  if (!items.length) el("shop-list").replaceChildren(tag("li", "Die Liste ist leer.", "muted"));
  drawSuggestions();
}
function drawSuggestions() {
  el("shop-suggest").replaceChildren(
    ...suggestions(view.items, el("shop-text").value, 8).map((text) => {
      const chip = action("+ " + text, () => {
        el("shop-text").value = "";
        write(() => engine.shop("add", text));
      });
      chip.className = "chip";
      return chip;
    })
  );
}

/**
 * Beleg für die Warteschlange: große Fotos (handy-phone.mjs photoTarget) als JPEG verkleinert, Drehung aus den
 * Kameradaten übernommen. PDFs und kleine Bilder unverändert; geht das Verkleinern schief oder wird es nicht kleiner,
 * bleibt das Original.
 */
async function smaller(file) {
  const original = async () => ({ name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) });
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }),
      target = photoTarget({ type: file.type, size: file.size, width: bitmap.width, height: bitmap.height });
    if (!target) {
      bitmap.close?.();
      return original();
    }
    const canvas = document.createElement("canvas");
    canvas.width = target.width;
    canvas.height = target.height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0, target.width, target.height);
    bitmap.close?.();
    const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.88));
    if (!blob || blob.size >= file.size) return original();
    return {
      name: file.name.replace(/\.(?:jpe?g|png|webp)$/i, "") + ".jpg",
      type: "image/jpeg",
      bytes: new Uint8Array(await blob.arrayBuffer())
    };
  } catch {
    return original(); // z. B. HEIC, das der Browser nicht dekodiert: dann geht das Original
  }
}

function drawDocs() {
  el("doc-list").replaceChildren(
    ...view.uploads.map((u) => {
      const row = tag("li");
      row.append(tag("span", u.name), tag("small", problem === "Offline" ? "wartet" : "wird gesendet", "state-wait"));
      return row;
    }),
    ...view.sentUploads.map((u) => {
      const row = tag("li");
      row.append(tag("span", u.name), tag("small", "gesendet", "state-done"));
      return row;
    })
  );
}

/** Leert alles, was Daten zeigt; danach steht nur noch Sperre oder Koppeln da. */
// --- Assistent (Tab „Fragen“): Gespräche verschlüsselt auf dem Handy (saveChats), beim Sperren aus der Seite
// geleert. Jede Frage mit Antwort ist zuklappbar, frühere Gespräche lassen sich ansehen und fortführen.
let chats = null, // null: noch nicht gelesen (nach dem Entsperren)
  chatId = null, // laufendes Gespräch; null: das nächste ist neu
  asking = null;
const opened = new Map(); // "Gespräch|Nummer" → aufgeklappt? Ohne Eintrag: nur die neueste Antwort offen
const chosenModel = () => modelFor(stored(MODEL));
const currentChat = () => (chats || []).find((c) => c.id === chatId) || null;

/** Eine Frage mit Antwort als zuklappbarer Block wie am PC. */
function turnBlock(chat, turn, index) {
  const key = chat.id + "|" + index,
    block = tag("details", null, "ask-turn"),
    answer = renderMarkdown(turn.answer);
  block.open = opened.get(key) ?? index === chat.turns.length - 1;
  block.ontoggle = () => opened.set(key, block.open);
  answer.classList.add("ask-answer");
  block.append(tag("summary", turn.question), answer, tag("small", turn.cost));
  const item = tag("li");
  item.append(block);
  return item;
}

/** Die gestellte Frage mit Sanduhr und Uhr, solange die Antwort aussteht. */
function waitingTurn({ question, since }) {
  const item = tag("li");
  item.append(tag("b", question), workBox({ title: "Die KI denkt nach", since }));
  return item;
}

async function drawAsk() {
  const pack = Boolean(view?.overview?.knowledge?.akte),
    key = await loadKey(kv);
  if (chats === null) chats = await loadChats(kv);
  const chat = currentChat();
  tell(
    el("ask-state"),
    !pack
      ? "Der PC hat noch keinen Auskunftsstand geschickt. Am PC einmal „Mit Handys abgleichen“, dann hier neu laden."
      : !key
        ? "Für Antworten unter Einstellungen › Assistent eine KI verbinden (mit Anleitung)."
        : `Daten vom ${shortDate(String(view.overview.at || "").slice(0, 10))} · Antworten von deiner KI`,
    pack && key ? "info" : "warn"
  );
  el("ask-send").disabled = Boolean(asking) || !pack || !key;
  el("ask-key-forget").hidden = !key;
  el("ask-clear").hidden = !chat;
  el("ask-log").replaceChildren(
    ...(chat ? chat.turns.map((turn, i) => turnBlock(chat, turn, i)) : []),
    ...(asking ? [waitingTurn(asking)] : [])
  );
  // Frühere Gespräche: zugeklappt, mit „Fortführen“ und „Löschen“.
  const past = chats.filter((c) => c.id !== chatId);
  el("ask-past").hidden = !past.length;
  el("ask-past-list").replaceChildren(
    ...past.map((c) => {
      const box = tag("details", null, "ask-chat"),
        head = tag("summary"),
        turns = tag("ol", null, "ask-log"),
        buttons = tag("div", null, "row-actions");
      head.append(tag("b", chatTitle(c)), tag("small", chatLine(c)));
      turns.append(...c.turns.map((turn, i) => turnBlock(c, turn, i)));
      const go = action("Fortführen", async () => {
        chatId = c.id;
        await drawAsk();
        el("ask-text").focus();
      });
      go.className = "primary";
      buttons.append(
        go,
        action("Löschen", async () => {
          if (!confirm(`Gespräch „${chatTitle(c)}“ von diesem Handy löschen?`)) return;
          chats = chats.filter((x) => x.id !== c.id);
          await saveChats(kv, chats);
          await drawAsk();
        })
      );
      box.append(head, turns, buttons);
      const item = tag("li");
      item.append(box);
      return item;
    })
  );
}

/** Neue Modelle einmal am Tag beim Zugang erfragen und merken; die Auswahl bleibt, bis Philipp sie ändert. */
async function drawModels() {
  const draw = () => {
    el("ask-model").replaceChildren(...Object.entries(MODELS).map(([id, m]) => new Option(m.name, id)));
    el("ask-model").value = chosenModel();
  };
  let known = {};
  try {
    known = JSON.parse(stored(MODEL_LIST) || "{}") || {};
  } catch {
    // unlesbar: neu erfragen
  }
  addModels(known.models);
  draw();
  const key = await loadKey(kv).catch(() => "");
  if (!key || Date.now() - (known.at || 0) < 86400000) return;
  const models = await fetchModels(key);
  if (models.length) addModels(models);
  remember(MODEL_LIST, JSON.stringify({ at: Date.now(), models: [...(known.models || []), ...models] }));
  if (models.length && document.activeElement !== el("ask-model")) draw();
}

function mountAsk() {
  void drawModels();
  el("ask-form").onsubmit = async (event) => {
    event.preventDefault();
    const question = el("ask-text").value,
      problemText = checkQuestion(question);
    el("ask-error").textContent = problemText;
    if (problemText || asking) return;
    asking = { question: question.trim(), since: Date.now() };
    el("ask-error").textContent = "";
    await drawAsk();
    el("ask-log").lastElementChild?.scrollIntoView?.({ block: "nearest" });
    try {
      const model = chosenModel(),
        chat = currentChat() || newChat(),
        result = await ask({
          key: await loadKey(kv),
          request: buildRequest({
            pack: packText(view?.overview, question, chat.turns),
            history: chat.turns,
            question,
            model
          }),
          rows: rowsOf(view?.overview)
        });
      chats = addTurn(chats || [], chat, {
        question: question.trim(),
        answer: result.text,
        cost:
          costText(result.cents) +
          (result.lookups ? ` · ${result.lookups} ${result.lookups === 1 ? "Abfrage" : "Abfragen"} der Umsätze` : "")
      });
      chatId = chat.id;
      // Ältere Antworten zuklappen, die neue bleibt offen.
      for (let i = 0; i < chats[0].turns.length - 1; i++) opened.set(chat.id + "|" + i, false);
      opened.delete(chat.id + "|" + (chats[0].turns.length - 1));
      el("ask-text").value = "";
      await saveChats(kv, chats);
    } catch (error) {
      el("ask-error").textContent = error.message;
    } finally {
      asking = null;
      await drawAsk();
    }
  };
  // Das laufende Gespräch bleibt gespeichert und steht danach unter „Frühere Gespräche“.
  el("ask-clear").onclick = async () => {
    chatId = null;
    await drawAsk();
  };
  const keyNote = (text, ok) => {
    el("ask-key-note").className = ok ? "ok" : "error";
    el("ask-key-note").textContent = text;
  };
  // Eingefügt wird oft mit Leerzeichen oder Zeilenumbruch: gleich entfernen und das Format sofort prüfen.
  el("ask-key").oninput = () => {
    const key = el("ask-key"),
      clean = cleanKey(key.value);
    if (clean !== key.value) key.value = clean;
    const problemText = clean.length >= 7 ? keyProblem(clean) : "";
    keyNote(problemText || (clean ? "Sieht gut aus. Jetzt „Speichern“ tippen." : ""), !problemText);
  };
  el("ask-key-form").onsubmit = async (event) => {
    event.preventDefault();
    try {
      if (cleanKey(el("ask-key").value)) await saveKey(kv, el("ask-key").value);
      remember(MODEL, el("ask-model").value);
      el("ask-key").value = "";
      keyNote("Gespeichert.", true);
    } catch (error) {
      keyNote(error.message, false);
    }
    await drawAsk();
    await invest.draw(view);
  };
  el("ask-key-forget").onclick = async () => {
    if (!confirm("API-Schlüssel von diesem Handy löschen?")) return;
    await saveKey(kv, "");
    keyNote("Gelöscht.", true);
    await drawAsk();
    await invest.draw(view);
  };
}

// Formulare, in denen beim Neuzeichnen der Sperre gerade getippt werden kann.
const UNLOCK_FORMS = ["unlock-form", "pin-setup-form", "pair-form"];
function wipe() {
  el("drive-options").replaceChildren();
  el("drive-note").textContent = "";
  el("drive-choice").open = false;
  view = null;
  chats = null; // liegt verschlüsselt im Handy, nach dem Entsperren neu gelesen
  opened.clear();
  drafts.clear();
  for (const form of document.querySelectorAll("main form")) if (!UNLOCK_FORMS.includes(form.id)) form.reset();
  el("ask-log").replaceChildren();
  el("ask-past-list").replaceChildren();
  taxShown = "";
  overview.wipe();
  invest.wipe();
  for (const id of ["tax-rows", "cash-list", "shop-list", "shop-suggest", "doc-list"]) el(id).replaceChildren();
  for (const id of [
    "device-info",
    "sync-state",
    "shop-note",
    "overview-empty",
    "house-empty",
    "google-email",
    "google-note"
  ])
    el(id).textContent = "";
  banner("");
}
/** Sperrt sofort: Daten aus dem Dokument, Sperrbildschirm zeigen. */
async function lockNow() {
  unlocked = false;
  hiddenAt = null;
  remember(AWAY, null);
  wipe();
  await draw();
}

async function draw() {
  const status = await engine.status(),
    hasPin = status.paired && (await lock.hasPin()),
    open = status.paired && hasPin && unlocked;
  // Erst die Sperre: Ohne PIN oder gesperrt wird nichts gelesen oder gezeichnet.
  el("setup").hidden = status.paired;
  el("pin-setup").hidden = !status.paired || hasPin;
  el("lock").hidden = !status.paired || !hasPin || unlocked;
  el("tabs").hidden = el("top-nav").hidden = !open;
  if (!open) {
    for (const code of PANELS) el("tab-" + code).hidden = true;
    el("add-switch").hidden = true;
    wipe();
    if (!status.paired)
      fillSelect(
        el("pair-person"),
        CASH_SCOPES.filter((s) => s !== "Gemeinsam"),
        true
      );
    else await refreshLock();
    return;
  }
  showTab(tab);
  const fresh = await engine.view();
  if (!unlocked) return; // inzwischen gesperrt: nichts mehr in die Seite schreiben
  view = fresh;
  drawOverview(view.overview);
  drawCash();
  drawShop();
  drawDocs();
  await drawAsk();
  if (!unlocked) return wipe();
  el("device-info").textContent = `Gekoppelt für ${status.by}. Gerät ${status.device}.`;
  await refreshLock();
  el("sync-state").textContent = syncText();
  const messages = {
    Offline: "Kein Netz. Deine Einträge bleiben hier und werden gesendet, sobald du wieder online bist.",
    AuthNeeded: "Für den Abgleich mit Drive bitte bei Google anmelden: oben rechts auf ⚙ (Einstellungen) tippen.",
    Forbidden: "Google erlaubt den Zugriff auf den Ordner „Finanz-Handy“ nicht. Ist er für dieses Konto freigegeben?",
    DriveConflict:
      "Abgleich gestoppt. Prüfe unter Einstellungen den Austauschordner und in Drive den Eingang sowie gleichnamige Dateien.",
    OldOverview:
      "Drive enthält eine ältere Übersicht. Der neuere Stand bleibt auf dem Handy. Bitte am PC erneut abgleichen.",
    InvalidOverview:
      "Übersicht nicht lesbar. Bitte Kopplung und Abgleich am PC prüfen. Der letzte lesbare Stand bleibt erhalten.",
    NoFolder:
      "Der Ordner „Finanz-Handy“ ist in deinem Drive nicht zu sehen. Am PC einmal abgleichen bzw. den Ordner freigeben.",
    Failed: "Google Drive antwortet gerade nicht wie erwartet. Später noch einmal."
  };
  // Lehnte Google zuletzt ab, steht der Grund (mit Fehlercode) statt des allgemeinen Hinweises da.
  banner(problem === "AuthNeeded" && authNote ? authNote : messages[problem] || "");
  drawGoogle();
}
/** Einstellungen › Gerät und Abgleich: angemeldetes Konto, Hinweis von Google, Knöpfe. */
function drawGoogle() {
  const account = stored(ACCOUNT) || "";
  el("google-account").hidden = !account;
  el("google-email").textContent = account;
  el("google-note").textContent = authNote;
  el("login").hidden = problem !== "AuthNeeded" && Boolean(token());
  el("drive-choice").hidden = !token();
  el("google-switch").hidden = !account && stored(SIGNED) !== "1";
}

/** Die Auswahl bleibt lokal. Erst nach Bestätigung darf der geprüfte Ordner Schreibziel werden. */
async function findFolders() {
  if (!unlocked || syncing) return;
  const note = el("drive-note"),
    options = el("drive-options");
  options.replaceChildren();
  note.textContent = "Suche in Google Drive …";
  el("drive-search").disabled = true;
  try {
    const roots = await drive.roots();
    if (!unlocked) return;
    note.textContent = roots.length
      ? "Abgleich am PC und Ordner vor der Auswahl prüfen."
      : "Kein Ordner gefunden. Bitte Google-Konto prüfen.";
    for (const root of roots) {
      const row = document.createElement("p"),
        link = document.createElement("a"),
        button = document.createElement("button");
      const date = new Date(root.modifiedTime);
      const label = "Finanz-Handy · …" + root.id.slice(-8);
      link.href = "https://drive.google.com/drive/folders/" + encodeURIComponent(root.id);
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = label + " in Drive öffnen";
      button.type = "button";
      button.textContent = "Diesen Ordner prüfen und verwenden";
      button.onclick = async () => {
        if (syncing || !unlocked) return;
        if (
          !confirm(
            label +
              " als Ziel festlegen? Nach erfolgreicher Prüfung werden wartende Einträge und Belege dorthin gesendet. Bereits gesendete Dateien bleiben im bisherigen Ordner."
          )
        )
          return;
        note.textContent = "Prüfe die verschlüsselte Übersicht …";
        await sync(root.id);
        if (!unlocked) return;
        note.textContent = problem
          ? "Abgleich nicht abgeschlossen. Beachte den Hinweis oben."
          : "Ordner bestätigt und abgeglichen.";
        if (!problem) options.replaceChildren();
      };
      row.append(link, document.createElement("br"));
      if (Number.isFinite(date.getTime()))
        row.append("Ordner geändert am " + date.toLocaleString("de-DE"), document.createElement("br"));
      row.append(button);
      options.append(row);
    }
  } catch (error) {
    if (unlocked) note.textContent = error.message;
  } finally {
    el("drive-search").disabled = false;
  }
}
async function sync(selectedRoot = "") {
  if (syncing || !unlocked) return;
  syncing = true;
  el("sync-state").textContent = syncText();
  let renewing = false;
  try {
    await engine.syncDrive(selectedRoot);
    problem = "";
  } catch (error) {
    problem =
      error.name in
      {
        Offline: 1,
        AuthNeeded: 1,
        Forbidden: 1,
        NoFolder: 1,
        Missing: 1,
        DriveConflict: 1,
        OldOverview: 1,
        InvalidOverview: 1
      }
        ? error.name
        : "Failed";
    if (problem === "Missing") problem = "NoFolder";
    if (problem === "AuthNeeded") {
      // Abgelaufen oder von Google abgelehnt (401): Token weg und, wenn es niemanden stört, still ein neues holen.
      if (current) await keepToken(null);
      renewing = renewSilently();
    }
  } finally {
    syncing = false;
    if (!renewing) await draw();
  }
}
let soon = null;
/** Eine Änderung: sofort lokal sichtbar, kurz danach gesendet. */
async function write(run) {
  try {
    const message = await run();
    el("shop-note").textContent = typeof message === "string" ? message : "";
  } catch (error) {
    el("shop-note").textContent = error.message;
  }
  await draw();
  clearTimeout(soon);
  soon = setTimeout(sync, 800);
}

function mount() {
  for (const code of ["overview", "house", "invest", "ask", "shop", "settings"])
    el("nav-" + code).onclick = () => go(code);
  el("nav-add").onclick = () => go(lastAdd);
  for (const code of NAV.add) el("to-" + code).onclick = () => showTab(code);
  for (const code of Object.keys(SEGMENTS))
    el("open-" + code).onclick = () => {
      go("invest");
      el("seg-" + code).onclick();
    };
  el("pair-form").onsubmit = async (event) => {
    event.preventDefault();
    el("pair-error").textContent = "";
    try {
      await engine.pair(el("pair-code").value, el("pair-person").value);
      // Neu gekoppelt: eine neue PIN festlegen (draw zeigt „PIN festlegen“), nichts von früher gilt.
      await lock.reset();
      unlocked = false;
      el("pair-code").value = "";
      tab = "overview";
      await draw();
      await sync();
    } catch (error) {
      el("pair-error").textContent = error.message;
    }
  };
  el("cash-form").onsubmit = async (event) => {
    event.preventDefault();
    el("cash-error").textContent = "";
    try {
      await engine.addCash({
        amount: el("cash-amount").value.trim().replace(/\s|€/g, ""),
        date: el("cash-date").value,
        category: el("cash-category").value,
        scope: el("cash-scope").value,
        kind: document.querySelector('input[name="cash-kind"]:checked')?.value || "Ausgabe",
        note: el("cash-note").value
      });
      el("cash-amount").value = "";
      el("cash-note").value = "";
      await write(() => "");
      el("cash-error").className = "ok";
      el("cash-error").textContent = "Eingetragen.";
    } catch (error) {
      el("cash-error").className = "error";
      el("cash-error").textContent = error.message;
    }
  };
  el("shop-form").onsubmit = (event) => {
    event.preventDefault();
    const text = el("shop-text").value;
    el("shop-text").value = "";
    write(() => engine.shop("add", text));
  };
  el("shop-text").oninput = () => view && drawSuggestions();
  el("doc-file").onchange = async (event) => {
    el("doc-error").textContent = "";
    for (const file of [...event.target.files])
      try {
        await engine.addUpload(await smaller(file));
      } catch (error) {
        el("doc-error").textContent = file.name + ": " + error.message;
      }
    event.target.value = "";
    await write(() => "");
  };
  el("theme").onchange = () => {
    remember(THEME, el("theme").value || null);
    applyTheme();
  };
  for (const [name, key] of [
    ["palette", PALETTE],
    ["font", FONT],
    ["size", SIZE]
  ])
    el(name).onchange = () => {
      remember(key, el(name).value || null);
      applyTheme();
    };
  // Den Weggang zu Google merkt pagehide (leave); binnen zwei Minuten zurück heißt keine neue PIN.
  el("drive-search").onclick = findFolders;
  el("login").onclick = () => login();
  // Anderes Konto: Token und gemerktes Konto vergessen, bei Google die Kontoauswahl zeigen.
  el("google-switch").onclick = async () => {
    await forgetGoogle();
    login({ choose: true });
  };
  mountAsk();
  /** Entkoppeln löscht Schlüssel, Daten und die Sperre des Handys; auf dem Drive bleibt alles liegen. */
  async function unpair(question) {
    if (syncing) return banner("Bitte den laufenden Abgleich abwarten.");
    if (!confirm(question)) return;
    await engine.unpair();
    await saveKey(kv, "");
    await saveChats(kv, []);
    chatId = null;
    await lock.reset();
    await forgetGoogle({ revoke: true });
    unlocked = false;
    wipe();
    await draw();
  }
  el("unpair").onclick = () =>
    unpair("Dieses Handy entkoppeln? Was noch nicht gesendet ist, geht verloren. Auf dem Drive bleibt alles liegen.");
  refreshLock = mountLock(el, {
    lock,
    async unlocked() {
      unlocked = true;
      tab = "overview";
      await draw();
      sync();
    },
    // Die PIN lässt sich nicht umgehen: Wer sie vergessen hat, koppelt neu (die Daten liegen am PC und im Drive).
    forget: () =>
      unpair(
        "PIN vergessen: Dieses Handy wird entkoppelt. Was noch nicht gesendet ist, geht verloren; alles Übrige liegt am PC und im Drive. Danach mit einem neuen Code vom PC neu koppeln und eine neue PIN festlegen."
      )
  });
  el("lock-now").onclick = lockNow;
  addEventListener("online", () => sync());
  addEventListener("offline", () => {
    problem = "Offline";
    draw();
  });
  // Auch in der App-Übersicht des Handys nichts zeigen, solange die App im Hintergrund ist.
  const cover = (on) => document.body.classList.toggle("covered", on);
  addEventListener("pagehide", leave);
  addEventListener("pageshow", () => cover(false));
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState === "hidden") {
      cover(true);
      return leave();
    }
    if (unlocked && lockDue(hiddenAt, Date.now())) await lockNow();
    cover(false);
    hiddenAt = null;
    remember(AWAY, null);
    // Token abgelaufen oder bald fällig: still erneuern statt „bitte anmelden“ (merkt sich den Weggang wie beim Verlassen).
    if (renewSilently()) return;
    sync();
  });
  setInterval(() => document.visibilityState === "visible" && sync(), 60000);
}

async function start() {
  // Token vom letzten Mal (verschlüsselt in IndexedDB), falls es noch gilt; eine Antwort von Google ersetzt es.
  try {
    current = await openToken(kv);
  } catch {}
  const fresh = await readRedirect();
  // Ohne gültiges Token (oder bald fällig), aber schon einmal angemeldet: erst still bei Google holen.
  if (!fresh && renewSilently()) return;
  applyTheme();
  mount();
  await draw();
  if (authNote) banner(authNote);
  if (!navigator.onLine) problem = "Offline";
  await sync();
  // Frühere Fassung ohne gemerktes Konto: E-Mail einmal nachholen (für login_hint).
  if ((await learnAccount()) && view) drawGoogle();
  // Nur die Programmdateien werden für offline zwischengespeichert, nie Daten (mobile-sw.js).
  try {
    await navigator.serviceWorker?.register("mobile-sw.js");
  } catch {}
}
start().catch((error) => banner("Die Handy-App konnte nicht starten: " + error.message));
