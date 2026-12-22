/** @file handy-store.mjs
 * @brief Austauschordner „Finanz-Handy“: Google Drive (REST v3) auf dem Handy und eine Speicherattrappe für Tests,
 * dazu die reine Logik der Google-Anmeldung am Handy (Anmeldeadresse, Antwort, wann still erneuert wird, Token
 * verschlüsselt ablegen).
 *
 * Beide kennen nur list, read und create; Drive zusätzlich nichts weiter. Es gibt absichtlich kein Löschen und kein
 * Überschreiben: Ein Handy legt nur neue Dateien an. Die Übersicht schreibt allein der PC (über den Starter).
 * Der Drive-Teil ist gegen die Dokumentation geschrieben und mit Attrappen getestet; am echten Handy zu prüfen
 * (docs/HANDY.md).
 */
import { FOLDER, INBOX, OVERVIEW, parseName } from "./handy-sync.mjs";
import { StoreError } from "./handy-phone.mjs";

/** @brief Austauschordner im Speicher, für Tests und die Vorführung. offline = true simuliert fehlendes Netz. */
export class MemoryStore {
  files = new Map();
  offline = false;
  check() {
    if (this.offline) throw new StoreError("Offline", "Keine Verbindung.");
  }
  async list() {
    this.check();
    return [...this.files].map(([name, text]) => ({ name, size: text.length }));
  }
  async read(name) {
    this.check();
    if (!this.files.has(name)) throw new StoreError("Missing", "Datei fehlt.");
    return this.files.get(name);
  }
  async create(name, text) {
    this.check();
    if (this.files.has(name)) throw new StoreError("Exists", "Datei gibt es schon.");
    this.files.set(name, text);
  }
  async writeOverview(text) {
    this.check();
    this.files.set(OVERVIEW, text);
  }
}

const API = "https://www.googleapis.com/drive/v3/files",
  UPLOAD = "https://www.googleapis.com/upload/drive/v3/files",
  FOLDER_TYPE = "application/vnd.google-apps.folder",
  MULTIPART_LIMIT = 4_000_000;

/**
 * @brief Austauschordner in Google Drive über die REST-Schnittstelle.
 * @param getToken liefert das Zugriffstoken oder "" (dann StoreError "AuthNeeded")
 */
export class DriveStore {
  constructor({ getToken, fetcher = (...args) => globalThis.fetch(...args) }) {
    this.getToken = getToken;
    this.fetcher = fetcher;
    this.ids = new Map();
    this.root = "";
    this.inbox = "";
  }
  async request(url, options = {}) {
    const token = await this.getToken();
    if (!token) throw new StoreError("AuthNeeded", "Bitte bei Google anmelden.");
    let response;
    try {
      response = await this.fetcher(url, {
        ...options,
        headers: { ...options.headers, Authorization: "Bearer " + token }
      });
    } catch {
      throw new StoreError("Offline", "Keine Verbindung.");
    }
    if (response.status === 401) throw new StoreError("AuthNeeded", "Die Google-Anmeldung ist abgelaufen.");
    if (response.status === 403) throw new StoreError("Forbidden", "Google erlaubt den Zugriff auf den Ordner nicht.");
    if (response.status === 404) throw new StoreError("Missing", "Datei oder Ordner nicht gefunden.");
    if (!response.ok)
      throw new StoreError("Failed", "Google Drive antwortet nicht wie erwartet (" + response.status + ").");
    return response;
  }
  async query(q) {
    const files = [];
    let page = "";
    do {
      const params = new URLSearchParams({
        q,
        fields: "nextPageToken,files(id,name,size,mimeType,modifiedTime)",
        pageSize: "1000",
        orderBy: "createdTime"
      });
      if (page) params.set("pageToken", page);
      const data = await (await this.request(API + "?" + params)).json();
      files.push(...(data.files || []));
      page = data.nextPageToken || "";
    } while (page);
    return files;
  }
  /** Ordner nur aus dem aktuellen Drive-Ergebnis wählen. Keine frei eingegebenen Kennungen. */
  async roots() {
    const roots = await this.query(`name='${FOLDER}' and mimeType='${FOLDER_TYPE}' and trashed=false`);
    if (roots.some((r) => typeof r.id !== "string" || !/^[a-zA-Z0-9_-]+$/.test(r.id)))
      throw new StoreError("DriveConflict", "Ordnerkennung unlesbar.");
    return roots;
  }
  bind({ root = "", inbox = "" }, remember) {
    this.ids.clear();
    this.root = this.pinnedRoot = root;
    this.inbox = inbox;
    this.remember = remember;
  }
  /** Der Ordner „Finanz-Handy“ (legt der PC an) und darin „eingang“ (legt bei Bedarf das Handy an). */
  async folders() {
    const unique = (found, previous) => {
      if (found.length > 1 || (previous && found[0]?.id !== previous))
        throw new StoreError("DriveConflict", "Austauschordner doppelt oder ausgetauscht.");
      return found[0]?.id || "";
    };
    const roots = await this.roots();
    if (!roots.length)
      throw new StoreError("NoFolder", `Der Ordner „${FOLDER}“ ist im Drive nicht zu sehen. Erst am PC abgleichen.`);
    this.root = unique(this.pinnedRoot ? roots.filter((f) => f.id === this.pinnedRoot) : roots, this.root);
    const inboxes = await this.query(
      `name='${INBOX}' and '${this.root}' in parents and mimeType='${FOLDER_TYPE}' and trashed=false`
    );
    this.inbox = unique(inboxes, this.inbox);
    return { root: this.root, inbox: this.inbox };
  }
  async list() {
    this.ids.clear();
    const { root, inbox } = await this.folders(),
      ids = new Map(),
      files = [];
    for (const [parent, prefix] of [
      [root, ""],
      [inbox, INBOX + "/"]
    ]) {
      if (!parent) continue;
      for (const f of await this.query(`'${parent}' in parents and mimeType!='${FOLDER_TYPE}' and trashed=false`)) {
        const name = prefix + f.name;
        if (ids.has(name)) {
          if (parseName(name)) throw new StoreError("DriveConflict", "Austauschdatei doppelt.");
          continue;
        }
        ids.set(name, f.id);
        files.push({ name, size: Number(f.size || 0), modified: f.modifiedTime || "" });
      }
    }
    this.ids = ids;
    return files;
  }
  async read(name) {
    if (!this.ids.has(name)) await this.list();
    const id = this.ids.get(name);
    if (!id) throw new StoreError("Missing", "Datei fehlt.");
    return (await this.request(`${API}/${encodeURIComponent(id)}?alt=media`)).text();
  }
  /** Legt eine neue Datei an. Gibt es den Namen schon, StoreError "Exists": überschrieben wird nie. */
  async create(name, text) {
    await this.list();
    if (this.ids.has(name)) throw new StoreError("Exists", "Datei gibt es schon.");
    const inInbox = name.startsWith(INBOX + "/");
    let parent = this.root;
    if (inInbox) {
      if (!this.inbox) {
        const made = await this.request(API + "?fields=id", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: INBOX, mimeType: FOLDER_TYPE, parents: [this.root] })
        });
        this.inbox = (await made.json()).id;
      }
      if (!this.inbox) throw new StoreError("DriveConflict", "Keine Eingangskennung.");
      await this.remember?.({ root: this.root, inbox: this.inbox });
      parent = this.inbox;
    }
    const meta = JSON.stringify({
      name: inInbox ? name.slice(INBOX.length + 1) : name,
      parents: [parent],
      mimeType: "application/octet-stream"
    });
    let created;
    if (text.length <= MULTIPART_LIMIT) {
      const boundary = "finanz" + Math.random().toString(36).slice(2);
      const body =
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
        `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n${text}\r\n--${boundary}--`;
      created = await this.request(UPLOAD + "?uploadType=multipart&fields=id,name", {
        method: "POST",
        headers: { "Content-Type": "multipart/related; boundary=" + boundary },
        body
      });
    } else {
      // Große Belege: fortsetzbares Hochladen (Sitzung anlegen, dann Inhalt an die genannte Adresse).
      const session = await this.request(UPLOAD + "?uploadType=resumable&fields=id,name", {
        method: "POST",
        headers: {
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": "application/octet-stream"
        },
        body: meta
      });
      const target = session.headers.get("Location");
      if (!target?.startsWith(UPLOAD)) throw new StoreError("Failed", "Google Drive nannte keine Upload-Adresse.");
      created = await this.request(target, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: text
      });
    }
    const data = await created.json();
    if (data.id) this.ids.set(name, data.id);
  }
}

// --- Google-Anmeldung am Handy (OAuth „Token im Fragment“ als Umleitung, ohne fremdes Skript). Ohne DOM.

export const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth",
  ABOUT_URL = "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)",
  /** Nach einem fehlgeschlagenen stillen Versuch so lange keinen neuen (sonst Umleitungsschleife). */
  SILENT_PAUSE = 2 * 60 * 1000,
  /** Zwischen zwei stillen Versuchen mindestens so lange, auch nach Erfolg (Schutz vor Schleifen). */
  SILENT_GAP = 30 * 1000,
  /** Mit weniger Restzeit erneuert die App das Token schon vorab (beim Öffnen und beim Zurückholen). */
  RENEW_BEFORE = 5 * 60 * 1000;

/**
 * @brief Adresse der Google-Anmeldung.
 * @param silent prompt=none: keine Eingabe, Google antwortet sofort mit Token oder Fehler
 * @param choose prompt=select_account: Kontoauswahl zeigen („Anderes Konto“), ohne login_hint
 * @param hint E-Mail des gemerkten Kontos als login_hint (bei mehreren Konten im Handy sonst Ablehnung)
 */
export function authUrl({ clientId, redirect, scope, state, silent = false, choose = false, hint = "" }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirect,
    response_type: "token",
    scope,
    state
  });
  if (silent) params.set("prompt", "none");
  else if (choose) params.set("prompt", "select_account");
  if (hint && !choose) params.set("login_hint", hint);
  return AUTH_URL + "?" + params;
}

/**
 * @brief Widerruft das Token bei Google (Entkoppeln), sonst gälte es noch bis zu einer Stunde. Google erlaubt hier
 * keine lesbare Antwort; ohne Netz bleibt es beim Vergessen auf dem Gerät.
 */
export async function revokeToken(token, fetcher = (...args) => globalThis.fetch(...args)) {
  if (!token) return;
  try {
    await fetcher("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      mode: "no-cors",
      body: new URLSearchParams({ token })
    });
  } catch {}
}

/**
 * @brief Verständlicher Hinweis zu einem Fehler aus der Google-Antwort. Bekannte Codes nur als deutscher Satz;
 * nur ein unbekannter Code steht zum Nachfragen klein dahinter (Review 14.12.2026: keine Rohcodes).
 */
export function authErrorText(code, silent) {
  const shown = /^[a-z_]{1,40}$/.test(code || "") ? code : "",
    tap = "Einmal auf „Bei Google anmelden“ tippen";
  if (!silent && shown === "access_denied") return "Die Anmeldung bei Google wurde abgebrochen.";
  const texts = {
    interaction_required: `Google wollte eine Bestätigung. ${tap}.`,
    consent_required: `Google wollte die Freigabe für Drive noch einmal bestätigt haben. ${tap} und „Zulassen“ wählen.`,
    login_required: `Auf diesem Handy ist das Google-Konto gerade nicht angemeldet. ${tap}.`,
    account_selection_required: `Auf diesem Handy sind mehrere Google-Konten angemeldet. ${tap} und das richtige wählen.`,
    access_denied: `Google hat die Freigabe nicht erteilt. ${tap} und „Zulassen“ wählen.`,
    server_error: "Google hatte gerade eine Störung. Später noch einmal auf „Bei Google anmelden“ tippen.",
    temporarily_unavailable: "Google ist gerade nicht erreichbar. Später noch einmal auf „Bei Google anmelden“ tippen.",
    invalid_scope: "Google kennt die angefragte Drive-Freigabe nicht. Die Handy-App bitte neu laden.",
    unauthorized_client: "Google lässt diese Handy-App gerade nicht zu. Am PC die Einrichtung prüfen.",
    invalid_client: "Google lässt diese Handy-App gerade nicht zu. Am PC die Einrichtung prüfen.",
    invalid_request: `Die Anmeldung war unvollständig. ${tap}.`
  };
  if (texts[shown]) return texts[shown];
  return `Google hat die Anmeldung abgelehnt. ${tap}.` + (shown ? ` (Code von Google: ${shown})` : "");
}

/**
 * @brief Liest die Antwort von Google aus dem Adressfragment.
 * @param hash Fragment ohne „#“
 * @param expected gemerkter state (beginnt mit „still-“ beim stillen Versuch) oder null
 * @return null, wenn das Fragment keine Anmeldeantwort ist; sonst { silent, token, until } oder { silent, error }
 */
export function readAuthAnswer(hash, expected, now = Date.now()) {
  if (!/(?:^|&)(?:access_token|error)=/.test(hash || "")) return null;
  const params = new URLSearchParams(hash),
    silent = Boolean(expected?.startsWith("still-"));
  if (params.get("error")) return { silent, error: authErrorText(params.get("error"), silent) };
  if (!expected || params.get("state") !== expected || !params.get("access_token"))
    return { silent, error: "Die Anmeldung ließ sich nicht bestätigen. Bitte noch einmal." };
  const seconds = Number(params.get("expires_in")) || 3600;
  // Eine Minute Puffer: Das Token soll nicht mitten in einem Abgleich ablaufen.
  return { silent, token: params.get("access_token"), until: now + Math.max(0, seconds - 60) * 1000 };
}

/**
 * @brief Soll die App jetzt still (prompt=none) ein neues Token holen?
 * Nur wenn schon einmal angemeldet, online, sichtbar und niemand tippt oder ein Gespräch führt; nicht binnen
 * SILENT_PAUSE nach einem fehlgeschlagenen Versuch, nicht binnen SILENT_GAP nach irgendeinem Versuch; und nur, wenn
 * kein Token mehr gilt oder es in weniger als RENEW_BEFORE abläuft.
 */
export function renewDue({ signedIn, online, visible, busy, until = 0, failedAt = 0, triedAt = 0, now = Date.now() }) {
  if (!signedIn || !online || !visible || busy) return false;
  const within = (at, span) => at > 0 && now >= at && now - at < span;
  if (within(failedAt, SILENT_PAUSE) || within(triedAt, SILENT_GAP)) return false;
  return !(until - now > RENEW_BEFORE);
}

/** @brief E-Mail des angemeldeten Kontos (Drive „about“, braucht keine weitere Berechtigung) oder "". */
export async function accountEmail(token, fetcher = (...args) => globalThis.fetch(...args)) {
  if (!token) return "";
  try {
    const response = await fetcher(ABOUT_URL, { headers: { Authorization: "Bearer " + token } });
    if (!response.ok) return "";
    const email = String((await response.json())?.user?.emailAddress || "");
    return email.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(email) ? email : "";
  } catch {
    return "";
  }
}

// Zugriffstoken über Neustarts der App: AES-GCM mit einem eigenen, nicht exportierbaren Geräteschlüssel in IndexedDB
// (kv wie in mobile.mjs). Es gilt ohnehin höchstens eine Stunde; abgelaufene Tokens werden beim Lesen gelöscht.
const TOKEN_DEVICE = "google.geraeteschluessel",
  TOKEN_SEALED = "google.zugangstoken";

/** @brief Legt { token, until } verschlüsselt ab; ohne Token wird gelöscht. */
export async function sealToken(kv, saved, subtle = globalThis.crypto.subtle) {
  if (!saved?.token) return kv.del(TOKEN_SEALED);
  let device = await kv.get(TOKEN_DEVICE);
  if (!device) {
    device = await subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await kv.set(TOKEN_DEVICE, device);
  }
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12)),
    plain = new TextEncoder().encode(JSON.stringify({ token: String(saved.token), until: Number(saved.until) || 0 })),
    data = await subtle.encrypt({ name: "AES-GCM", iv }, device, plain);
  await kv.set(TOKEN_SEALED, { iv, data: new Uint8Array(data) });
}

/** @brief Liest das abgelegte Token, wenn es noch gilt; sonst null (und ein abgelaufenes oder kaputtes wird gelöscht). */
export async function openToken(kv, now = Date.now(), subtle = globalThis.crypto.subtle) {
  const sealed = await kv.get(TOKEN_SEALED),
    device = await kv.get(TOKEN_DEVICE);
  if (!sealed) return null;
  try {
    const saved = JSON.parse(
      new TextDecoder().decode(await subtle.decrypt({ name: "AES-GCM", iv: sealed.iv }, device, sealed.data))
    );
    if (typeof saved?.token === "string" && saved.token && saved.until > now)
      return { token: saved.token, until: saved.until };
  } catch {}
  await kv.del(TOKEN_SEALED);
  return null;
}
