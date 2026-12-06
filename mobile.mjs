/** @file mobile.mjs
 * @brief Handy-App: Übersicht (Vermögen, Investment, Haushalt, Steuer), Barzahlungen, Einkaufsliste und Belege,
 * hinter einer App-Sperre (PIN oder Fingerabdruck). Läuft ohne Starter von einer HTTPS-Adresse.
 *
 * Gesperrt ist nichts gezeichnet: Die Übersicht wird erst nach dem Entsperren gelesen und angezeigt, beim Sperren
 * wird alles wieder geleert (mobile-lock.mjs, handy-lock.mjs). Neu laden in derselben Sitzung (etwa nach der
 * Google-Anmeldung) gilt binnen zwei Minuten nicht als Öffnen.
 *
 * Das Handy öffnet nie die Akte. Es liest die verschlüsselte Übersicht vom PC und schreibt eigene Journale und
 * Belege in den Drive-Ordner „Finanz-Handy“ (handy-phone.mjs). Ohne Netz wartet alles in der Warteschlange.
 * Inhalte stehen ausschließlich als Text auf der Seite. Die Anmeldung bei Google läuft als Umleitung ohne fremdes
 * Skript; das Zugriffstoken gilt eine Stunde und liegt nur in diesem Browser.
 */
import { tag, action } from "./dom.mjs";
import { euros, MAX_TASK } from "./assistant.mjs";
import { CASH_SCOPES } from "./cash.mjs";
import { shownItems, suggestions } from "./shopping.mjs";
import { phoneEngine, photoTarget } from "./handy-phone.mjs";
import { lockDue, lockEngine } from "./handy-lock.mjs";
import { DriveStore } from "./handy-store.mjs";
import { GOOGLE_CLIENT_ID, DRIVE_SCOPE } from "./mobile-config.mjs";
import { mountOverview } from "./mobile-overview.mjs";
import { mountLock } from "./mobile-lock.mjs";
import { renderMarkdown } from "./markdown.mjs";
import {
  MODELS,
  DEFAULT_MODEL,
  ask,
  buildRequest,
  checkQuestion,
  costText,
  loadKey,
  packText,
  rowsOf,
  saveKey
} from "./mobile-assistant.mjs";

const el = (id) => document.getElementById(id);
const TOKEN = "finanz-handy.token",
  STATE = "finanz-handy.anmeldung",
  THEME = "finanz-handy.darstellung",
  PALETTE = "finanz-handy.farben",
  AWAY = "finanz-handy.zuletzt-offen",
  MODEL = "finanz-handy.modell",
  // Bereiche und die Leiste unten (seit 04.12.2026): Bar bezahlt und Beleg teilen sich „Erfassen“, die Depotansicht
  // gehört zur Übersicht, Einstellungen sind ein eigener Tab statt eines Kastens auf der Übersicht.
  PANELS = ["overview", "depot", "cash", "docs", "ask", "shop", "settings"],
  NAV = {
    overview: ["overview", "depot"],
    add: ["cash", "docs"],
    ask: ["ask"],
    shop: ["shop"],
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

// --- Anmeldung bei Google (OAuth-Umleitung, Antwort im Adressfragment)
// Zugangstoken und Anmeldestatus nur im Sitzungsspeicher: Er übersteht die Umleitung zu Google im selben Tab,
// ist aber weg, sobald die App geschlossen wird. Ein Drive-Token bleibt so nicht dauerhaft auf dem Handy liegen.
// Damit das Handy nicht bei jedem Öffnen und nach jeder Stunde neu fragt: Wer schon angemeldet war (SIGNED, dauerhaft,
// nur ein Merker ohne Token), bekommt beim Öffnen still ein neues Token (Google prompt=none, keine Eingabe). Klappt das
// nicht, bleibt der Knopf „Bei Google anmelden“. RENEWED verhindert Schleifen: höchstens ein stiller Versuch je 10 Minuten.
const SIGNED = "finanz-handy.google-angemeldet",
  RENEWED = "finanz-handy.google-still",
  SILENT_PAUSE = 10 * 60 * 1000;
const area = (key) =>
  [TOKEN, STATE, AWAY, RENEWED].includes(key) ? globalThis.sessionStorage : globalThis.localStorage;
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
function readRedirect() {
  const hash = location.hash.slice(1);
  if (!/(?:^|&)(?:access_token|error)=/.test(hash)) return "";
  const params = new URLSearchParams(hash),
    expected = stored(STATE);
  history.replaceState(null, "", location.pathname + location.search);
  remember(STATE, null);
  // Stiller Versuch abgelehnt (etwa bei Google abgemeldet): kein Fehler, nur der Knopf zum Anmelden.
  const silent = expected?.startsWith("still-");
  if (params.get("error")) return silent ? "" : "Die Anmeldung bei Google wurde abgebrochen.";
  if (!expected || params.get("state") !== expected)
    return "Die Anmeldung ließ sich nicht bestätigen. Bitte noch einmal.";
  const seconds = Number(params.get("expires_in")) || 3600;
  remember(TOKEN, JSON.stringify({ token: params.get("access_token"), until: Date.now() + (seconds - 60) * 1000 }));
  remember(SIGNED, "1");
  return "";
}
/**
 * @brief Holt still ein neues Token, wenn das Handy schon angemeldet war und keines mehr gilt.
 * @return true, wenn die Seite dafür kurz zu Google wechselt
 */
function renewSilently() {
  if (!GOOGLE_CLIENT_ID || token() || stored(SIGNED) !== "1" || !navigator.onLine) return false;
  // Nicht mitten im Tippen wegleiten.
  if (document.activeElement?.matches?.("input, textarea, select")) return false;
  if (Date.now() - Number(stored(RENEWED) || 0) < SILENT_PAUSE) return false;
  remember(RENEWED, String(Date.now()));
  login({ silent: true });
  return true;
}
function token() {
  try {
    const saved = JSON.parse(stored(TOKEN) || "null");
    return saved && saved.until > Date.now() ? saved.token : "";
  } catch {
    return "";
  }
}
function login({ silent = false } = {}) {
  if (!GOOGLE_CLIENT_ID) {
    banner("Die Anmeldung ist noch nicht eingerichtet (Google-Client-ID fehlt, siehe docs/HANDY.md).");
    return;
  }
  const state =
    (silent ? "still-" : "") +
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  remember(STATE, state);
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: location.origin + location.pathname,
    response_type: "token",
    scope: DRIVE_SCOPE,
    include_granted_scopes: "true",
    ...(silent ? { prompt: "none" } : {}),
    state
  });
  location.assign("https://accounts.google.com/o/oauth2/v2/auth?" + params);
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
  const palette = ["calm", "vivid"].includes(stored(PALETTE)) ? stored(PALETTE) : "";
  if (palette) document.documentElement.dataset.palette = palette;
  else delete document.documentElement.dataset.palette;
  el("palette").value = palette;
}

const engine = phoneEngine({ store: new DriveStore({ getToken: token }), kv }),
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
  const away = Number(stored(AWAY));
  remember(AWAY, null);
  unlocked = away > 0 && away <= Date.now() && !lockDue(away, Date.now());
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
/** Zeigt einen Bereich; die Depotansicht gehört zur Übersicht (die Leiste unten bleibt dort). */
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
const overview = mountOverview(el, { show: showTab });

function syncText() {
  if (!view) return "";
  const waiting = view.waiting + view.uploads.length;
  if (problem === "Offline") return waiting ? `Offline · ${waiting} warten` : "Offline";
  if (syncing) return "wird gesendet …";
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
  el("overview-empty").textContent = o
    ? ""
    : "Noch keine Übersicht vom PC. Am PC unter Einstellungen › Handy-App einmal „Mit Handys abgleichen“ tippen, dann hier neu laden.";
  el("tax-card").hidden = !o?.tax?.length;
  overview.draw(o);
  if (!o) return;
  drawTax(o);
}

// Steuer-Merkpunkte: Entwurf je Zeile und letzte Meldung überstehen das Neuzeichnen (Abgleich jede Minute).
const drafts = new Map();
let noteProblem = { key: "", text: "" },
  taxShown = "";

/** Steuer-Erinnerungen je Jahr und Ansicht, darunter Merkpunkte vom Handy und ein Feld „Merkpunkt hinzufügen“. */
function drawTax(o) {
  const notes = view?.notes || [];
  // Nur neu zeichnen, wenn sich etwas geändert hat: sonst verlöre ein Feld beim Tippen den Fokus.
  const shown = JSON.stringify([o.tax || [], notes, noteProblem]);
  if (shown === taxShown) return;
  taxShown = shown;
  el("tax-rows").replaceChildren(
    ...(o.tax || []).map((r) => {
      const row = tag("li", null, "tax-row"),
        who = typeof r.who === "string" && r.who ? r.who : "Gesamtakte",
        key = r.year + "|" + who;
      row.append(
        tag("b", "Steuer " + r.year + (who !== "Gesamtakte" ? " · " + who : "")),
        tag("span", r.status + (r.deadline ? " · Frist " + shortDate(r.deadline) + r.deadline.slice(0, 4) : ""))
      );
      const tasks = tag("ul");
      tasks.append(...(Array.isArray(r.tasks) ? r.tasks : []).map((t) => tag("li", t)));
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
// --- Assistent (Tab „Fragen“): Gespräch nur in dieser Sitzung, beim Sperren geleert.
let askHistory = [],
  asking = false;
const chosenModel = () => (Object.hasOwn(MODELS, stored(MODEL) || "") ? stored(MODEL) : DEFAULT_MODEL);

async function drawAsk() {
  const pack = packText(view?.overview),
    key = await loadKey(kv);
  el("ask-state").textContent = !pack
    ? "Der PC hat noch keinen Auskunftsstand geschickt. Am PC einmal „Mit Handys abgleichen“, dann hier neu laden."
    : !key
      ? "Für Antworten unter Einstellungen › Assistent deinen Claude-API-Schlüssel eintragen."
      : `Daten vom ${shortDate(String(view.overview.at || "").slice(0, 10))} · ${MODELS[chosenModel()].name}`;
  el("ask-send").disabled = asking || !pack || !key;
  el("ask-key-forget").hidden = !key;
  el("ask-clear").hidden = !askHistory.length;
  el("ask-log").replaceChildren(
    ...askHistory.map((turn) => {
      const item = tag("li");
      const answer = renderMarkdown(turn.answer);
      answer.classList.add("ask-answer");
      item.append(tag("b", turn.question), answer, tag("small", turn.cost));
      return item;
    })
  );
}

function mountAsk() {
  el("ask-model").replaceChildren(...Object.entries(MODELS).map(([id, m]) => new Option(m.name, id)));
  el("ask-model").value = chosenModel();
  el("ask-form").onsubmit = async (event) => {
    event.preventDefault();
    const question = el("ask-text").value,
      problemText = checkQuestion(question);
    el("ask-error").textContent = problemText;
    if (problemText || asking) return;
    asking = true;
    el("ask-error").textContent = "";
    el("ask-send").textContent = "Claude denkt nach …";
    await drawAsk();
    try {
      const model = chosenModel(),
        result = await ask({
          key: await loadKey(kv),
          request: buildRequest({ pack: packText(view?.overview), history: askHistory, question, model }),
          rows: rowsOf(view?.overview)
        });
      askHistory.push({
        question: question.trim(),
        answer: result.text,
        cost:
          costText(result.cents) +
          (result.lookups ? ` · ${result.lookups} ${result.lookups === 1 ? "Abfrage" : "Abfragen"} der Umsätze` : "")
      });
      el("ask-text").value = "";
    } catch (error) {
      el("ask-error").textContent = error.message;
    } finally {
      asking = false;
      el("ask-send").textContent = "Fragen";
      await drawAsk();
    }
  };
  el("ask-clear").onclick = async () => {
    askHistory = [];
    await drawAsk();
  };
  el("ask-key-form").onsubmit = async (event) => {
    event.preventDefault();
    try {
      if (el("ask-key").value.trim()) await saveKey(kv, el("ask-key").value);
      remember(MODEL, el("ask-model").value);
      el("ask-key").value = "";
      el("ask-key-note").textContent = "Gespeichert.";
    } catch (error) {
      el("ask-key-note").textContent = error.message;
    }
    await drawAsk();
  };
  el("ask-key-forget").onclick = async () => {
    if (!confirm("API-Schlüssel von diesem Handy löschen?")) return;
    await saveKey(kv, "");
    el("ask-key-note").textContent = "Gelöscht.";
    await drawAsk();
  };
}

function wipe() {
  view = null;
  askHistory = [];
  el("ask-log").replaceChildren();
  taxShown = "";
  overview.wipe();
  for (const id of ["tax-rows", "cash-list", "shop-list", "shop-suggest", "doc-list"]) el(id).replaceChildren();
  for (const id of ["device-info", "sync-state", "shop-note", "overview-empty"]) el(id).textContent = "";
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
  el("tabs").hidden = !open;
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
  view = await engine.view();
  drawOverview(view.overview);
  drawCash();
  drawShop();
  drawDocs();
  await drawAsk();
  el("device-info").textContent = `Gekoppelt für ${status.by}. Gerät ${status.device}.`;
  await refreshLock();
  el("sync-state").textContent = syncText();
  const messages = {
    Offline: "Kein Netz. Deine Einträge bleiben hier und werden gesendet, sobald du wieder online bist.",
    AuthNeeded: "Für den Abgleich mit Drive bitte bei Google anmelden: unten auf „Einstellungen“ tippen.",
    Forbidden: "Google erlaubt den Zugriff auf den Ordner „Finanz-Handy“ nicht. Ist er für dieses Konto freigegeben?",
    NoFolder:
      "Der Ordner „Finanz-Handy“ ist in deinem Drive nicht zu sehen. Am PC einmal abgleichen bzw. den Ordner freigeben.",
    Failed: "Google Drive antwortet gerade nicht wie erwartet. Später noch einmal."
  };
  banner(messages[problem] || "");
  el("login").hidden = problem !== "AuthNeeded" && Boolean(token());
}

/** Senden und holen. Fehler werden zum sichtbaren Zustand, nichts geht verloren. */
async function sync() {
  if (syncing || !(await engine.status()).paired) return;
  syncing = true;
  el("sync-state").textContent = syncText();
  try {
    await engine.flush();
    await engine.pull();
    problem = "";
  } catch (error) {
    problem =
      error.name in { Offline: 1, AuthNeeded: 1, Forbidden: 1, NoFolder: 1, Missing: 1 } ? error.name : "Failed";
    if (problem === "Missing") problem = "NoFolder";
  } finally {
    syncing = false;
    await draw();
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
  el("nav-overview").onclick = () => showTab("overview");
  el("nav-add").onclick = () => showTab(lastAdd);
  el("nav-ask").onclick = () => showTab("ask");
  el("nav-shop").onclick = () => showTab("shop");
  el("nav-settings").onclick = () => showTab("settings");
  for (const code of NAV.add) el("to-" + code).onclick = () => showTab(code);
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
  el("palette").onchange = () => {
    remember(PALETTE, el("palette").value || null);
    applyTheme();
  };
  el("login").onclick = () => login();
  mountAsk();
  /** Entkoppeln löscht Schlüssel, Daten und die Sperre des Handys; auf dem Drive bleibt alles liegen. */
  async function unpair(question) {
    if (!confirm(question)) return;
    await engine.unpair();
    await saveKey(kv, "");
    await lock.reset();
    remember(TOKEN, null);
    remember(SIGNED, null);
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
  addEventListener("online", sync);
  addEventListener("offline", () => {
    problem = "Offline";
    draw();
  });
  // Verlassen: Beträge verdecken, Zeitpunkt merken. Zurück nach LOCK_AFTER: erst wieder entsperren.
  const leave = () => {
    overview.hide();
    if (!unlocked) return;
    hiddenAt ??= Date.now();
    remember(AWAY, String(hiddenAt));
  };
  addEventListener("pagehide", leave);
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState === "hidden") return leave();
    if (unlocked && lockDue(hiddenAt, Date.now())) await lockNow();
    hiddenAt = null;
    remember(AWAY, null);
    // Token nach einer Stunde abgelaufen: still erneuern statt „bitte anmelden“ (merkt sich den Weggang wie beim Verlassen).
    if (renewSilently()) return leave();
    sync();
  });
  setInterval(() => document.visibilityState === "visible" && sync(), 60000);
}

async function start() {
  const message = readRedirect();
  // Geöffnet ohne gültiges Token, aber schon einmal angemeldet: erst still bei Google holen.
  if (!message && renewSilently()) return;
  applyTheme();
  mount();
  await draw();
  if (message) banner(message);
  if (!navigator.onLine) problem = "Offline";
  await sync();
  // Nur die Programmdateien werden für offline zwischengespeichert, nie Daten (mobile-sw.js).
  try {
    await navigator.serviceWorker?.register("mobile-sw.js");
  } catch {}
}
start().catch((error) => banner("Die Handy-App konnte nicht starten: " + error.message));
