/** @file mobile.mjs
 * @brief Handy-App: Übersicht, Barzahlungen, Einkaufsliste und Belege. Läuft ohne Starter von einer HTTPS-Adresse.
 *
 * Das Handy öffnet nie die Akte. Es liest die verschlüsselte Übersicht vom PC und schreibt eigene Journale und
 * Belege in den Drive-Ordner „Finanz-Handy“ (handy-phone.mjs). Ohne Netz wartet alles in der Warteschlange.
 * Inhalte stehen ausschließlich als Text auf der Seite. Die Anmeldung bei Google läuft als Umleitung ohne fremdes
 * Skript; das Zugriffstoken gilt eine Stunde und liegt nur in diesem Browser.
 */
import { tag, action } from "./dom.mjs";
import { euros } from "./assistant.mjs";
import { CASH_SCOPES } from "./cash.mjs";
import { shownItems, suggestions } from "./shopping.mjs";
import { phoneEngine, photoTarget } from "./handy-phone.mjs";
import { DriveStore } from "./handy-store.mjs";
import { GOOGLE_CLIENT_ID, DRIVE_SCOPE } from "./mobile-config.mjs";

const el = (id) => document.getElementById(id);
const TOKEN = "finanz-handy.token",
  STATE = "finanz-handy.anmeldung",
  THEME = "finanz-handy.darstellung",
  TABS = ["overview", "cash", "shop", "docs"];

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
const area = (key) => (key === TOKEN || key === STATE ? globalThis.sessionStorage : globalThis.localStorage);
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
  if (params.get("error")) return "Die Anmeldung bei Google wurde abgebrochen.";
  if (!expected || params.get("state") !== expected)
    return "Die Anmeldung ließ sich nicht bestätigen. Bitte noch einmal.";
  const seconds = Number(params.get("expires_in")) || 3600;
  remember(TOKEN, JSON.stringify({ token: params.get("access_token"), until: Date.now() + (seconds - 60) * 1000 }));
  return "";
}
function token() {
  try {
    const saved = JSON.parse(stored(TOKEN) || "null");
    return saved && saved.until > Date.now() ? saved.token : "";
  } catch {
    return "";
  }
}
function login() {
  if (!GOOGLE_CLIENT_ID) {
    banner("Die Anmeldung ist noch nicht eingerichtet (Google-Client-ID fehlt, siehe docs/HANDY.md).");
    return;
  }
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  remember(STATE, state);
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: location.origin + location.pathname,
    response_type: "token",
    scope: DRIVE_SCOPE,
    include_granted_scopes: "true",
    state
  });
  location.assign("https://accounts.google.com/o/oauth2/v2/auth?" + params);
}

// --- Darstellung: wie am PC Grau, Hell, Dunkel; ohne Wahl folgt sie dem Handy.
function applyTheme() {
  const chosen = stored(THEME) || "",
    dark = globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches;
  const theme = chosen || (dark ? "dark" : "gray");
  if (theme === "gray") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  el("theme").value = chosen;
}

const engine = phoneEngine({ store: new DriveStore({ getToken: token }), kv });
let view = null,
  tab = "overview",
  syncing = false,
  problem = "";

function banner(text) {
  el("banner").textContent = text;
  el("banner").hidden = !text;
}
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const shortDate = (date) => (/^\d{4}-\d\d-\d\d/.test(date) ? `${date.slice(8, 10)}.${date.slice(5, 7)}.` : date);
const month = (value) => {
  const [y, m] = String(value).split("-").map(Number);
  return y ? new Date(y, m - 1, 1).toLocaleDateString("de-DE", { month: "long", year: "numeric" }) : "";
};

function showTab(name) {
  tab = name;
  for (const code of TABS) {
    el("tab-" + code).hidden = code !== name;
    el("nav-" + code).setAttribute("aria-pressed", String(code === name));
  }
}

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
    : "Noch keine Übersicht vom PC. Am PC einmal „Mit Handys abgleichen“ tippen, dann hier neu laden.";
  el("wealth-card").hidden = el("house-card").hidden = !o;
  el("tax-card").hidden = !o?.tax?.length;
  if (!o) return;
  el("wealth-net").textContent = euros(o.wealth.net);
  el("wealth-kinds").replaceChildren(
    ...o.wealth.kinds.map((k) => {
      const row = tag("li");
      row.append(tag("span", k.name), tag("b", euros(k.cents)));
      return row;
    })
  );
  el("wealth-note").textContent = o.wealth.missing
    ? `Für ${o.wealth.missing} ${o.wealth.missing === 1 ? "Konto fehlt" : "Konten fehlt"} noch ein Stand.`
    : "";
  el("house-title").textContent = "Haushalt im " + month(o.month);
  const spend = o.household.filter((r) => r.kind === "Ausgabe");
  const actual = spend.reduce((s, r) => s + (r.actual || 0), 0),
    plan = spend.reduce((s, r) => s + r.plan, 0);
  el("house-total").textContent = `Ausgaben bisher ${euros(actual)} von geplant ${euros(plan)}`;
  el("house-rows").replaceChildren(
    ...spend.map((r) => {
      const row = tag("li", null, "bar-row"),
        head = tag("div"),
        track = tag("div", null, "track"),
        fill = tag("i");
      const over = r.plan && (r.actual || 0) > r.plan;
      head.append(
        tag("span", r.name),
        tag("b", (r.actual === null ? "–" : euros(r.actual)) + (r.plan ? " / " + euros(r.plan) : ""))
      );
      fill.style.width = Math.min(100, r.plan ? (100 * (r.actual || 0)) / r.plan : r.actual ? 100 : 0) + "%";
      if (over) fill.className = "over";
      track.append(fill);
      row.append(head, track);
      if (over) row.append(tag("small", "über Plan", "warn"));
      return row;
    })
  );
  el("tax-rows").replaceChildren(
    ...(o.tax || []).map((r) => {
      const row = tag("li", null, "tax-row");
      const who = r.who && r.who !== "Gesamtakte" ? " · " + r.who : "";
      row.append(
        tag("b", "Steuer " + r.year + who),
        tag("span", r.status + (r.deadline ? " · Frist " + shortDate(r.deadline) + r.deadline.slice(0, 4) : ""))
      );
      if (r.tasks.length) {
        const tasks = tag("ul");
        tasks.append(...r.tasks.map((t) => tag("li", t)));
        row.append(tasks);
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
        tag("b", (c.kind === "Einnahme" ? "+" : "") + euros(c.cents)),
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

async function draw() {
  const status = await engine.status();
  el("setup").hidden = status.paired;
  el("tabs").hidden = !status.paired;
  if (!status.paired) {
    for (const code of TABS) el("tab-" + code).hidden = true;
    fillSelect(
      el("pair-person"),
      CASH_SCOPES.filter((s) => s !== "Gemeinsam"),
      true
    );
    el("sync-state").textContent = "";
    return;
  }
  showTab(tab);
  view = await engine.view();
  drawOverview(view.overview);
  drawCash();
  drawShop();
  drawDocs();
  el("device-info").textContent = `Gekoppelt für ${status.by}. Gerät ${status.device}.`;
  el("sync-state").textContent = syncText();
  const messages = {
    Offline: "Kein Netz. Deine Einträge bleiben hier und werden gesendet, sobald du wieder online bist.",
    AuthNeeded: "Für den Abgleich mit Drive bitte bei Google anmelden (Einstellungen in der Übersicht).",
    Forbidden: "Google erlaubt den Zugriff auf den Ordner „Finanz-Handy“ nicht. Ist er für dieses Konto freigegeben?",
    NoFolder:
      "Der Ordner „Finanz-Handy“ ist in deinem Drive nicht zu sehen. Am PC einmal abgleichen bzw. den Ordner freigeben.",
    Failed: "Google Drive antwortet gerade nicht wie erwartet. Später noch einmal."
  };
  banner(messages[problem] || "");
  el("login").hidden = problem !== "AuthNeeded" && Boolean(token());
  // Anmeldung nötig: die Einstellungen mit dem Knopf „Bei Google anmelden“ gleich aufgeklappt zeigen.
  if (problem === "AuthNeeded") el("login").closest("details").open = true;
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
  for (const code of TABS) el("nav-" + code).onclick = () => showTab(code);
  el("pair-form").onsubmit = async (event) => {
    event.preventDefault();
    el("pair-error").textContent = "";
    try {
      await engine.pair(el("pair-code").value, el("pair-person").value);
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
  el("login").onclick = login;
  el("unpair").onclick = async () => {
    if (
      !confirm(
        "Dieses Handy entkoppeln? Was noch nicht gesendet ist, geht verloren. Auf dem Drive bleibt alles liegen."
      )
    )
      return;
    await engine.unpair();
    remember(TOKEN, null);
    view = null;
    await draw();
  };
  addEventListener("online", sync);
  addEventListener("offline", () => {
    problem = "Offline";
    draw();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") sync();
  });
  setInterval(() => document.visibilityState === "visible" && sync(), 60000);
}

async function start() {
  const message = readRedirect();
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
