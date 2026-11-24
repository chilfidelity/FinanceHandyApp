/** @file handy-sync.mjs
 * @brief Austausch zwischen PC und Handy: Kopplungscode, verschlüsselte Austauschdateien, Dateinamen. Ohne DOM.
 *
 * Alles liegt im Drive-Ordner „Finanz-Handy“ als kleine, mit dem Handy-Schlüssel (AES-GCM, 256 Bit) verschlüsselte
 * Dateien. Der PC schreibt nur uebersicht.enc. Jedes Handy schreibt nur eigene, neue Dateien (Journale und Belege)
 * und überschreibt nie etwas. Deshalb gibt es keine Schreibkonflikte. Der Dateiname ist an den Inhalt gebunden
 * (Zusatzdaten von AES-GCM): Eine umbenannte oder vertauschte Datei lässt sich nicht öffnen.
 */

export const FORMAT = "finance-handy/1";
export const FOLDER = "Finanz-Handy";
export const INBOX = "eingang";
export const OVERVIEW = "uebersicht.enc";
/** Größte Belegdatei, die das Handy schickt (vor der Verschlüsselung). */
export const MAX_UPLOAD = 10_000_000;
export const MAX_ENTRIES = 500;

// Crockford-Base32: ohne I, L, O und U, damit nichts verwechselt wird.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const GROUP = 4;

/** @brief Bytes als Base64-Text. */
export function encode64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
/** @brief Base64-Text als Bytes. */
export function decode64(text) {
  const binary = atob(text),
    bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Prüfzeichen einer Gruppe: gewichtete Summe modulo 31, die Gruppennummer zählt mit (vertauschte Gruppen fallen auf). */
function checkSymbol(values, group) {
  const sum = values.reduce((s, v, i) => s + v * (i + 1), 0) + (group + 1) * 7;
  return ALPHABET[sum % 31];
}

/** @brief Erzeugt einen neuen Handy-Schlüssel (32 zufällige Bytes). */
export function newHandyKey() {
  return crypto.getRandomValues(new Uint8Array(32));
}

/**
 * @brief Kopplungscode zum Abtippen: 13 Gruppen aus 4 Zeichen plus je einem Prüfzeichen.
 * Ein Tippfehler wird der Gruppe zugeordnet, in der er steckt.
 */
export function pairingCode(raw) {
  if (!(raw instanceof Uint8Array) || raw.length !== 32) throw new Error("Ein Schlüssel aus 32 Bytes wird gebraucht.");
  const values = [];
  let buffer = 0,
    bits = 0;
  for (const byte of raw) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      values.push((buffer >> (bits - 5)) & 31);
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  values.push((buffer << (5 - bits)) & 31); // 256 Bit = 51 volle Zeichen und ein angefangenes
  const groups = [];
  for (let g = 0; g * GROUP < values.length; g++) {
    const part = values.slice(g * GROUP, g * GROUP + GROUP);
    groups.push(part.map((v) => ALPHABET[v]).join("") + checkSymbol(part, g));
  }
  return groups.join("-");
}

/**
 * @brief Liest einen abgetippten Kopplungscode. Leerzeichen, Bindestriche und Kleinschreibung sind egal,
 * O gilt als 0, I und L als 1.
 * @return die 32 Schlüsselbytes; wirft mit der Nummer der falschen Gruppe
 */
export function readPairingCode(text) {
  const clean = String(text ?? "")
    .toUpperCase()
    .replace(/[\s-]+/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (clean.length !== 65)
    throw new Error(`Der Code hat 13 Gruppen mit je 5 Zeichen. Gerade sind es ${clean.length} Zeichen.`);
  const values = [];
  for (let g = 0; g < 13; g++) {
    const chunk = clean.slice(g * 5, g * 5 + 5),
      part = [...chunk.slice(0, 4)].map((c) => ALPHABET.indexOf(c));
    if (part.some((v) => v < 0) || checkSymbol(part, g) !== chunk[4])
      throw new Error(`Gruppe ${g + 1} („${chunk}“) stimmt nicht. Bitte vergleichen.`);
    values.push(...part);
  }
  const raw = new Uint8Array(32);
  let buffer = 0,
    bits = 0,
    at = 0;
  for (const v of values) {
    buffer = (buffer << 5) | v;
    bits += 5;
    if (bits >= 8) {
      if (at < 32) raw[at++] = (buffer >> (bits - 8)) & 255;
      bits -= 8;
      buffer &= (1 << bits) - 1;
    }
  }
  if (buffer !== 0) throw new Error("Gruppe 13 stimmt nicht. Bitte vergleichen.");
  return raw;
}

/** @brief Kurze, nicht geheime Kennung eines Schlüssels (die ersten 8 Hexzeichen einer Prüfsumme). */
export async function keyId(raw) {
  const tag = new TextEncoder().encode("finance-handy-key:");
  const data = new Uint8Array(tag.length + raw.length);
  data.set(tag);
  data.set(raw, tag.length);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(hash.slice(0, 4), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** @brief Macht aus den Schlüsselbytes einen CryptoKey. Auf dem Handy nicht exportierbar. */
export function importHandyKey(raw, extractable = false) {
  return crypto.subtle.importKey("raw", raw, "AES-GCM", extractable, ["encrypt", "decrypt"]);
}

const context = (name) => new TextEncoder().encode(FORMAT + ":" + name);

/** @brief Verschlüsselt einen Wert für die Datei name. */
export async function sealFile(key, id, name, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(value));
  const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: context(name) }, key, plain);
  return JSON.stringify({ format: FORMAT, key: id, iv: encode64(iv), payload: encode64(new Uint8Array(sealed)) });
}

/** @brief Kennung des Schlüssels, mit dem eine Datei verschlüsselt ist, ohne sie zu öffnen. */
export function sealedKeyId(text) {
  try {
    const file = JSON.parse(text);
    return file?.format === FORMAT && typeof file.key === "string" ? file.key : "";
  } catch {
    return "";
  }
}

/** @brief Entschlüsselt und prüft eine Datei. Wirft bei falschem Schlüssel, falschem Namen oder Manipulation. */
export async function openFile(key, name, text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error("Unlesbare Austauschdatei.");
  }
  if (file?.format !== FORMAT || typeof file.iv !== "string" || typeof file.payload !== "string")
    throw new Error("Unbekanntes Format der Austauschdatei.");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: decode64(file.iv), additionalData: context(name) },
    key,
    decode64(file.payload)
  );
  return JSON.parse(new TextDecoder().decode(plain));
}

/** @brief Neue Gerätekennung: 8 Zeichen aus Kleinbuchstaben und Ziffern. */
export function newDeviceId() {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => alphabet[b % 32]).join("");
}

const JOURNAL = /^geraet-([a-z0-9]{8})-([1-9]\d{0,8})\.enc$/,
  UPLOAD = /^eingang\/beleg-([a-z0-9]{8})-([1-9]\d{0,8})\.enc$/;
/** @brief Dateiname des n-ten Journals eines Geräts. */
export const journalName = (device, n) => `geraet-${device}-${n}.enc`;
/** @brief Dateiname des n-ten Belegs eines Geräts im Eingang. */
export const uploadName = (device, n) => `${INBOX}/beleg-${device}-${n}.enc`;

/** @brief Zerlegt einen Dateinamen: {kind: overview|journal|upload, device, n} oder null. */
export function parseName(name) {
  if (name === OVERVIEW) return { kind: "overview" };
  const journal = JOURNAL.exec(name);
  if (journal) return { kind: "journal", device: journal[1], n: Number(journal[2]) };
  const upload = UPLOAD.exec(name);
  if (upload) return { kind: "upload", device: upload[1], n: Number(upload[2]) };
  return null;
}

/** @brief Nächste freie Nummer eines Geräts nach den vorhandenen Dateien (falls das Handy seinen Zähler verlor). */
export function nextNumber(names, device, kind, counter = 1) {
  const used = names
    .map(parseName)
    .filter((p) => p?.kind === kind && p.device === device)
    .map((p) => p.n);
  return Math.max(counter, ...used.map((n) => n + 1));
}

/** @brief Prüft den Rahmen eines geöffneten Journals. Die Einträge prüft der PC einzeln. */
export function checkJournal(value, name) {
  const parsed = parseName(name);
  if (
    parsed?.kind !== "journal" ||
    value?.kind !== "journal" ||
    value.device !== parsed.device ||
    value.n !== parsed.n ||
    !Array.isArray(value.entries) ||
    value.entries.length > MAX_ENTRIES
  )
    throw new Error("Journal passt nicht zu seinem Dateinamen.");
  return value;
}
