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
        for (const name of [QUEUE, CACHE, OVERVIEW, "uploads"]) await kv.del(name);
        return id;
      } finally {
        raw.fill(0);
      }
    },
    /** Entkoppelt: Schlüssel und alle lokalen Daten weg. Auf dem Drive bleibt alles liegen. */
    async unpair() {
      for (const name of ["key", "keyId", "device", QUEUE, CACHE, OVERVIEW, "uploads", "uploads-sent"])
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
    async pull() {
      const { id } = await secrets(),
        files = await store.list(),
        names = files.map((f) => f.name);
      if (names.includes(OVERVIEW)) {
        const text = await store.read(OVERVIEW);
        if (sealedKeyId(text) === id) await kv.set(OVERVIEW, text);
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
        return await openFile(key, OVERVIEW, text);
      } catch {
        return null;
      }
    },
    /**
     * Was das Handy zeigt: Übersicht, zusammengeführte Einkaufsliste, Barzahlungen mit Zustand.
     * @return {overview, items, cash: [{…, state: wartet|gesendet|übernommen}], waiting, uploads}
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
      return {
        overview,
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
