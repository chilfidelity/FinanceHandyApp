/** @file handy-store.mjs
 * @brief Austauschordner „Finanz-Handy“: Google Drive (REST v3) auf dem Handy und eine Speicherattrappe für Tests.
 *
 * Beide kennen nur list, read und create; Drive zusätzlich nichts weiter. Es gibt absichtlich kein Löschen und kein
 * Überschreiben: Ein Handy legt nur neue Dateien an. Die Übersicht schreibt allein der PC (über den Starter).
 * Der Drive-Teil ist gegen die Dokumentation geschrieben und mit Attrappen getestet; am echten Handy zu prüfen
 * (docs/HANDY.md).
 */
import { FOLDER, INBOX, OVERVIEW } from "./handy-sync.mjs";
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
  /** Der Ordner „Finanz-Handy“ (legt der PC an) und darin „eingang“ (legt bei Bedarf das Handy an). */
  async folders() {
    if (!this.root) {
      const found = await this.query(`name='${FOLDER}' and mimeType='${FOLDER_TYPE}' and trashed=false`);
      if (!found.length)
        throw new StoreError("NoFolder", `Der Ordner „${FOLDER}“ ist im Drive nicht zu sehen. Erst am PC abgleichen.`);
      this.root = found[0].id; // der älteste, falls es mehrere gibt
    }
    if (!this.inbox) {
      const found = await this.query(
        `name='${INBOX}' and '${this.root}' in parents and mimeType='${FOLDER_TYPE}' and trashed=false`
      );
      this.inbox = found[0]?.id || "";
    }
    return { root: this.root, inbox: this.inbox };
  }
  async list() {
    const { root, inbox } = await this.folders(),
      files = [];
    this.ids.clear();
    for (const [parent, prefix] of [
      [root, ""],
      [inbox, INBOX + "/"]
    ]) {
      if (!parent) continue;
      for (const f of await this.query(`'${parent}' in parents and mimeType!='${FOLDER_TYPE}' and trashed=false`)) {
        const name = prefix + f.name;
        if (this.ids.has(name)) continue; // gleichnamige Kopie: die älteste zählt
        this.ids.set(name, f.id);
        files.push({ name, size: Number(f.size || 0), modified: f.modifiedTime || "" });
      }
    }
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
